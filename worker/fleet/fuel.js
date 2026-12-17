// Frota: combustível. Os cartões de combustível (fleet_cards), as faturas carregadas (fleet_fuel_invoices) e os movimentos
// de combustível e carregamentos (fleet_fuel). As faturas em PDF são lidas no browser (public/js/fleet/radius.js) e chegam
// aqui já conferidas; o servidor volta a validar tudo, junta os cartões novos (com o carro da matrícula gravada no cartão,
// se houver) e não repete faturas já carregadas.
import * as R from '../../public/js/rules.js';
import { cardParts, vehicleForCard } from '../../public/js/fleet/radius.js';
import { json, body, bad, notFound } from '../http.js';
import { id, str, date } from './validate.js';

const KINDS = ['combustivel', 'adblue', 'eletricidade'];
const MAX_INVOICES = 80, MAX_MOVES = 600;

// Valores das faturas: podem ser negativos (acertos) e o preço tem até 4 casas decimais.
function amount(v, label, { min = -1e6, max = 1e6, dec = 2 } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`Valor inválido em ${label}.`);
  const f = 10 ** dec;
  return Math.round(n * f) / f;
}

function moveInput(m, number) {
  const label = what => `${what} (fatura ${number})`;
  const kind = KINDS.includes(m?.kind) ? m.kind : null;
  if (!kind) throw bad(`Tipo de movimento inválido (fatura ${number}).`);
  const card = str(m.card, 80);
  if (!card) throw bad(`Movimento sem cartão (fatura ${number}).`);
  const day = date(m.date, label('data do movimento'));
  if (!day) throw bad(`Movimento sem data (fatura ${number}).`);
  const total = amount(m.total, label('total'));
  if (total === null) throw bad(`Movimento sem valor (fatura ${number}).`);
  const km = amount(m.km, label('quilómetros'), { min: 0, max: 5e6, dec: 0 });
  return {
    card, kind, date: day, time: /^\d{2}:\d{2}$/.test(m.time || '') ? m.time : null,
    place: str(m.place, 120), product: str(m.product, 80),
    qty: amount(m.qty, label('quantidade'), { dec: 2 }), price: amount(m.price, label('preço'), { min: 0, max: 1000, dec: 4 }),
    net: amount(m.net, label('valor sem IVA')), vat: amount(m.vat, label('IVA')), total, km: km || null,
  };
}

function invoiceInput(b) {
  const number = str(b?.number, 40);
  if (!number || !/^[\w/.-]+$/.test(number)) throw bad('Fatura sem número.');
  const day = date(b.date, `data da fatura ${number}`);
  if (!day) throw bad(`A fatura ${number} não tem data.`);
  if (!Array.isArray(b.moves) || b.moves.length > MAX_MOVES) throw bad(`Movimentos inválidos na fatura ${number}.`);
  const moves = b.moves.map(m => moveInput(m, number));
  const fuel = moves.reduce((a, m) => a + Math.round(m.total * 100), 0) / 100;
  return { number, date: day, total: amount(b.total, `total da fatura ${number}`), fuel_total: fuel, file_name: str(b.file_name, 160), moves };
}

export function registerFuel(api) {
  /* ---------- página Combustível ---------- */

  api.get('/api/fuel', async ({ db, url }) => {
    const today = R.todayLisbon();
    const y = Number(url.searchParams.get('year')) || Number(today.slice(0, 4));
    if (y < 2000 || y > 2100) throw bad('Ano inválido.');
    const year = String(y);
    const [cards, moves, history, invoices, years, last] = await Promise.all([
      db.all(`SELECT c.*, (SELECT COUNT(*) FROM fleet_fuel f WHERE f.card_id = c.id) AS uses, (SELECT MAX(date) FROM fleet_fuel f WHERE f.card_id = c.id) AS last_date
        FROM fleet_cards c ORDER BY c.code`),
      db.all(`SELECT id, invoice_id, card_id, vehicle_id, kind, date, time, place, product, qty, price, net, vat, total, km
        FROM fleet_fuel WHERE date LIKE ? ORDER BY date, time, id`, year + '%'),
      db.all(`SELECT id, vehicle_id, date, description, cost, km, supplier FROM vehicle_history WHERE category = 'combustivel' AND date LIKE ? ORDER BY date, id`, year + '%'),
      db.all(`SELECT id, provider, number, date, total, fuel_total, moves, file_name, created_at FROM fleet_fuel_invoices WHERE date LIKE ? ORDER BY date DESC, id DESC`, year + '%'),
      db.all(`SELECT DISTINCT substr(date, 1, 4) AS y FROM fleet_fuel UNION SELECT DISTINCT substr(date, 1, 4) FROM vehicle_history WHERE category = 'combustivel'`),
      db.first('SELECT MAX(date) AS date, COUNT(*) AS n FROM fleet_fuel_invoices'),
    ]);
    if (url.searchParams.get('format') === 'csv') return fuelCsv(db, year, moves, cards);
    return json({
      today, year, cards, moves, history, invoices,
      years: [...new Set([today.slice(0, 4), year, ...years.map(r => r.y)])].filter(Boolean).sort().reverse(),
      last_invoice: last?.date || null, invoices_count: last?.n || 0,
    });
  });

  async function fuelCsv(db, year, moves, cards) {
    const vehicles = new Map((await db.all('SELECT id, plate, make, model FROM vehicles')).map(v => [v.id, v]));
    const byId = new Map(cards.map(c => [c.id, c]));
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const dec = n => n == null ? '' : String(n).replace('.', ',');
    const lines = [['Data', 'Hora', 'Matrícula', 'Veículo', 'Cartão', 'Posto', 'Produto', 'Quantidade', 'Unidade', 'Preço sem IVA', 'Valor sem IVA', 'IVA', 'Total (€)', 'Quilómetros'].map(cell).join(';')];
    for (const m of moves) {
      const card = byId.get(m.card_id);
      const v = vehicles.get(m.vehicle_id ?? card?.vehicle_id);
      lines.push([R.fmtDate(m.date), m.time, v?.plate, v ? `${v.make} ${v.model}` : '', card?.name || card?.code, m.place, m.product,
        dec(m.qty), m.kind === 'eletricidade' ? 'kWh' : 'L', dec(m.price), dec(m.net), dec(m.vat), dec(m.total), m.km ?? ''].map(cell).join(';'));
    }
    return new Response('\uFEFF' + lines.join('\r\n'), { headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="combustivel-${year}.csv"`,
    } });
  }

  /* ---------- carregar faturas ---------- */

  // Com dry_run, só diz o que ia acontecer (faturas novas e já carregadas, cartões novos e o carro de cada um).
  api.post('/api/fuel/invoices', async ({ db, req, user }) => {
    const b = await body(req);
    if (!Array.isArray(b.invoices) || !b.invoices.length) throw bad('Não há faturas para carregar.');
    if (b.invoices.length > MAX_INVOICES) throw bad(`Carregue no máximo ${MAX_INVOICES} faturas de cada vez.`);
    const list = b.invoices.map(invoiceInput);
    const numbers = list.map(i => i.number);
    if (new Set(numbers).size !== numbers.length) throw bad('A mesma fatura foi escolhida duas vezes.');
    const [existing, cards, vehicles] = await Promise.all([
      db.all(`SELECT number FROM fleet_fuel_invoices WHERE provider = 'radius' AND number IN (SELECT value FROM json_each(?))`, JSON.stringify(numbers)),
      db.all('SELECT id, code, vehicle_id FROM fleet_cards'),
      db.all('SELECT id, plate, make, model, status FROM vehicles'),
    ]);
    const have = new Set(existing.map(r => r.number));
    const fresh = list.filter(i => !have.has(i.number));
    const known = new Set(cards.map(c => c.code));
    const codes = [...new Set(fresh.flatMap(i => i.moves.map(m => m.card)))].filter(c => !known.has(c)).sort();
    const cardsNew = codes.map(code => {
      const v = vehicleForCard(code, vehicles);
      return { code, name: cardParts(code).name, vehicle: v ? { id: v.id, plate: v.plate, make: v.make, model: v.model } : null };
    });
    const summary = {
      invoices: list.map(i => ({ number: i.number, date: i.date, exists: have.has(i.number), fuel_total: i.fuel_total, moves: i.moves.length })),
      cards_new: cardsNew,
    };
    if (b.dry_run) return json(summary);
    if (!fresh.length) return json({ ...summary, added: 0, moves: 0 });

    const importId = crypto.randomUUID();
    await db.batch([
      ...cardsNew.map(c => db.stmt(`INSERT INTO fleet_cards (code, name, provider, vehicle_id) VALUES (?, ?, 'radius', ?) ON CONFLICT(code) DO NOTHING`,
        [c.code, c.name, c.vehicle?.id ?? null])),
      db.stmt(`INSERT INTO fleet_fuel_invoices (provider, number, date, total, fuel_total, moves, file_name, import_id, created_by)
        SELECT 'radius', json_extract(value, '$.number'), json_extract(value, '$.date'), json_extract(value, '$.total'), json_extract(value, '$.fuel_total'),
          json_extract(value, '$.n'), json_extract(value, '$.file_name'), ?, ?
        FROM json_each(?) WHERE true ON CONFLICT(provider, number) DO NOTHING`,
      [importId, user.id, JSON.stringify(fresh.map(i => ({ number: i.number, date: i.date, total: i.total, fuel_total: i.fuel_total, n: i.moves.length, file_name: i.file_name })))]),
      // Só os movimentos das faturas criadas agora (se outra pessoa carregou a mesma fatura ao mesmo tempo, não se repetem).
      db.stmt(`INSERT INTO fleet_fuel (invoice_id, card_id, kind, date, time, place, product, qty, price, net, vat, total, km)
        SELECT i.id, c.id, json_extract(j.value, '$.kind'), json_extract(j.value, '$.date'), json_extract(j.value, '$.time'), json_extract(j.value, '$.place'),
          json_extract(j.value, '$.product'), json_extract(j.value, '$.qty'), json_extract(j.value, '$.price'), json_extract(j.value, '$.net'),
          json_extract(j.value, '$.vat'), json_extract(j.value, '$.total'), json_extract(j.value, '$.km')
        FROM json_each(?) j
        JOIN fleet_fuel_invoices i ON i.provider = 'radius' AND i.number = json_extract(j.value, '$.invoice') AND i.import_id = ?
        JOIN fleet_cards c ON c.code = json_extract(j.value, '$.card')
        ORDER BY j.key`,
      [JSON.stringify(fresh.flatMap(i => i.moves.map(m => ({ ...m, invoice: i.number })))), importId]),
    ]);
    const done = await db.first('SELECT COUNT(*) AS n, COALESCE(SUM(moves), 0) AS m FROM fleet_fuel_invoices WHERE import_id = ?', importId);
    return json({ ...summary, added: done.n, moves: done.m });
  });

  // Apagar uma fatura carregada (por exemplo, a errada): vão com ela os movimentos dela.
  api.delete('/api/fuel/invoices/:id', async ({ db, params }) => {
    const inv = await db.getRow('fleet_fuel_invoices', id(params.id));
    if (!inv) throw notFound('Fatura não encontrada.');
    await db.batch([
      db.stmt('DELETE FROM fleet_fuel WHERE invoice_id = ?', [inv.id]),
      db.stmt('DELETE FROM fleet_fuel_invoices WHERE id = ?', [inv.id]),
    ]);
    return json({ ok: true });
  });

  /* ---------- cartões ---------- */

  // O carro de cada cartão, um nome mais claro e notas.
  api.put('/api/fuel/cards/:id', async ({ db, req, params }) => {
    const c = await db.getRow('fleet_cards', id(params.id));
    if (!c) throw notFound('Cartão não encontrado.');
    const b = await body(req);
    let vehicleId = null;
    if (b.vehicle_id !== null && b.vehicle_id !== undefined && b.vehicle_id !== '') {
      const v = await db.getRow('vehicles', id(b.vehicle_id));
      if (!v) throw notFound('Veículo não encontrado.');
      vehicleId = v.id;
    }
    await db.update('fleet_cards', c.id, { name: str(b.name, 60), vehicle_id: vehicleId, notes: str(b.notes, 500), updated_at: new Date().toISOString() });
    return json({ ok: true });
  });
}

// Movimentos de combustível de um veículo desde o início do ano passado (ficha do veículo).
export function vehicleFuel(db, vid, today) {
  const from = `${Number(today.slice(0, 4)) - 1}-01-01`;
  return Promise.all([
    db.all(`SELECT f.id, f.invoice_id, f.card_id, f.vehicle_id, f.kind, f.date, f.time, f.place, f.product, f.qty, f.price, f.net, f.vat, f.total, f.km
      FROM fleet_fuel f LEFT JOIN fleet_cards c ON c.id = f.card_id
      WHERE COALESCE(f.vehicle_id, c.vehicle_id) = ? AND f.date >= ? ORDER BY f.date, f.time, f.id`, vid, from),
    db.all('SELECT * FROM fleet_cards WHERE vehicle_id = ? ORDER BY code', vid),
  ]).then(([moves, cards]) => ({ moves, cards }));
}

// Custos do ano no painel: as operações do Histórico e o combustível dos cartões (por categoria e por veículo).
export function yearCosts(db, year) {
  return Promise.all([
    db.all(`SELECT category, SUM(total) AS total FROM (
        SELECT category, cost AS total FROM vehicle_history WHERE date LIKE ? AND cost > 0
        UNION ALL SELECT 'combustivel', total FROM fleet_fuel WHERE date LIKE ?
      ) GROUP BY category HAVING SUM(total) > 0 ORDER BY SUM(total) DESC`, year + '%', year + '%'),
    db.all(`SELECT vehicle_id, SUM(total) AS total FROM (
        SELECT vehicle_id, cost AS total FROM vehicle_history WHERE date LIKE ? AND cost > 0
        UNION ALL SELECT COALESCE(f.vehicle_id, c.vehicle_id), f.total FROM fleet_fuel f LEFT JOIN fleet_cards c ON c.id = f.card_id WHERE f.date LIKE ?
      ) GROUP BY vehicle_id`, year + '%', year + '%'),
  ]);
}
