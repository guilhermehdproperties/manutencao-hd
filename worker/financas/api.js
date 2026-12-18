// Finanças (só com acesso a esta área): casas com renda (contratos de renda, cada um com uma ou mais casas) e casas à
// comissão, com os valores de cada mês (as páginas mostram um mês ou o ano todo), o painel (os gastos de todos os tipos,
// também os da frota e os prémios dos seguros das casas) e os lembretes do pagamento das rendas (página Avisos, como nas
// outras áreas). As contas fazem-se com public/js/financas/regras.js (no browser e nos testes); a manutenção de cada mês
// são os orçamentos pagos nesse mês das casas (não se escreve aqui).
// Uma casa está num só contrato de renda e nunca está, no mesmo mês, num contrato de renda e à comissão.
import { json, body, bad, notFound } from '../http.js';
import { mustArea } from '../roles.js';
import { str, required, num, id } from '../validate.js';
import { todayLisbon, MONTHS, addMonths } from '../../public/js/dates.js';
import {
  isYm, isYear, overlaps, monthLabel, rentPeriod, contractRent, sameRent, financeMonths, rentRows, commissionRows, rentTotals, payDate,
  COST_TYPES,
} from '../../public/js/financas/regras.js';
import { allHouses, contractsWithHouses, contractRents } from './data.js';
import { financeSettings, publicFinanceSettings, settingsStmts, recentLog, sendTestEmail } from './avisos.js';

const MAX_HOUSES = 60;
const MAX_EXTRAS = 20;
const MAX_BATCH = 90; // a D1 aceita no máximo 100 valores por consulta
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const marks = n => Array(n).fill('?').join(', ');

function ymInput(v, label, needed = true) {
  if (v === undefined || v === null || v === '') {
    if (needed) throw bad(`Indique o ${label}.`);
    return null;
  }
  if (!isYm(v)) throw bad(`Mês inválido em ${label}.`);
  return v;
}

// Ano pedido no endereço (?ano=AAAA); sem ele, o ano atual.
function yearParam(url) {
  const year = url.searchParams.get('ano') || todayLisbon().slice(0, 4);
  if (!isYear(year)) throw bad('Ano inválido.');
  return year;
}

// Período pedido no endereço: um mês (?mes=AAAA-MM; sem ele, o mês atual) ou o ano todo (?ano=AAAA), do primeiro ao
// último mês. A resposta leva o mês (ym) ou o ano (year).
function periodParam(url) {
  if (url.searchParams.has('ano')) {
    const year = yearParam(url);
    return { from: `${year}-01`, to: `${year}-12`, out: { year } };
  }
  const ym = url.searchParams.get('mes') || todayLisbon().slice(0, 7);
  if (!isYm(ym)) throw bad('Mês inválido.');
  return { from: ym, to: ym, out: { ym } };
}

function periodInput(b) {
  const from_ym = ymInput(b.from_ym, 'primeiro mês');
  const to_ym = ymInput(b.to_ym, 'último mês', false);
  if (to_ym && to_ym < from_ym) throw bad('O último mês não pode ser antes do primeiro.');
  return { from_ym, to_ym };
}

const money = (v, label) => num(v, { max: 10_000_000, label });

function percentInput(v, needed = true) {
  const p = num(v, { max: 100, label: 'percentagem' });
  if (p === null) { if (needed) throw bad('Indique a percentagem da HD Properties.'); return null; }
  if (p <= 0) throw bad('A percentagem tem de ser maior do que zero.');
  return p;
}

// Orçamentos pagos entre dois meses (com o valor final, se houver) das casas de uma lista (os contratos ou as casas à comissão).
const paidQuotes = (db, from, to, join) => db.all(`SELECT q.id, q.house_id, q.description, COALESCE(s.name, q.supplier) AS supplier_name,
    q.amount, q.final_amount, q.paid_at
  FROM quotes q ${join} LEFT JOIN suppliers s ON s.id = q.supplier_id
  WHERE q.status = 'pago' AND q.paid_at BETWEEN ? AND ? ORDER BY q.paid_at, q.id`, `${from}-01`, `${to}-31`);
const RENT_JOIN = 'JOIN fin_contract_houses ch ON ch.house_id = q.house_id';
const COMMISSION_JOIN = 'JOIN fin_commission_houses ch ON ch.house_id = q.house_id';

// Tudo o que as contas das casas com renda e das casas à comissão precisam, entre dois meses.
const rentData = (db, from, to) => Promise.all([
  contractsWithHouses(db),
  db.all('SELECT * FROM fin_rent_months WHERE ym BETWEEN ? AND ?', from, to),
  paidQuotes(db, from, to, RENT_JOIN),
]).then(([contracts, months, quotes]) => ({ contracts, months, quotes }));

const commissionData = (db, from, to) => Promise.all([
  db.all('SELECT * FROM fin_commission_houses'),
  db.all('SELECT * FROM fin_commission_months WHERE ym BETWEEN ? AND ?', from, to),
  db.all('SELECT id, house_id, ym, description, amount FROM fin_extras WHERE ym BETWEEN ? AND ? ORDER BY ym, id', from, to),
  paidQuotes(db, from, to, COMMISSION_JOIN),
]).then(([list, months, extras, quotes]) => ({ list, months, extras, quotes }));

// Gastos da frota em cada mês de um ano, como no painel da frota: o combustível (os movimentos dos cartões e as operações
// do Histórico com a categoria combustível) e as outras operações do Histórico com custo.
const fleetMonths = (db, year) => db.all(`SELECT substr(date, 1, 7) AS ym, CASE WHEN category = 'combustivel' THEN 'fuel' ELSE 'fleet' END AS type, SUM(cost) AS total
    FROM vehicle_history WHERE date BETWEEN ?1 AND ?2 AND cost > 0 GROUP BY 1, 2
  UNION ALL SELECT substr(date, 1, 7), 'fuel', SUM(total) FROM fleet_fuel WHERE date BETWEEN ?1 AND ?2 GROUP BY 1`, `${year}-01-01`, `${year}-12-31`);

// Prémios dos seguros das casas pagos pela HD Properties, no mês em que começa cada período (o atual de cada apólice e os
// das renovações registadas), como nos custos dos seguros.
const insuranceMonths = (db, year) => db.all(`SELECT substr(start_date, 1, 7) AS ym, SUM(premium) AS total FROM (
    SELECT start_date, premium, payer FROM insurance_policies UNION ALL SELECT start_date, premium, payer FROM insurance_renewals
  ) WHERE premium IS NOT NULL AND payer <> 'proprietario' AND start_date BETWEEN ? AND ? GROUP BY 1`, `${year}-01-01`, `${year}-12-31`);

// Resumo para a página inicial: os gastos do mês atual (todos os tipos, como no painel), a faturação do mês anterior por
// preencher e o próximo pagamento das rendas (o dia e o total das rendas desse mês).
export async function financeHome(db, env, today) {
  const ym = today.slice(0, 7), prev = addMonths(ym, -1), year = today.slice(0, 4);
  const s = await financeSettings(db, env);
  const due = payDate(ym, s.pay_day) >= today ? ym : addMonths(ym, 1);
  const [houses, rent, commission, fleet, insurance] = await Promise.all([
    allHouses(db), rentData(db, prev, due), commissionData(db, prev, ym), fleetMonths(db, year), insuranceMonths(db, year),
  ]);
  const [month] = financeMonths({ houses, rent, commission, fleet, insurance }, [ym]);
  const before = { rent: rentRows({ ...rent, houses }, prev), com: commissionRows({ ...commission, houses }, prev) };
  const pay = rentRows({ ...rent, houses }, due);
  // Os 3 maiores gastos do mês (dos tipos com algum gasto).
  const types = COST_TYPES.map(([key, label]) => ({ key, label, total: month.types[key] })).filter(t => t.total > 0)
    .sort((a, b) => b.total - a.total).slice(0, 3);
  return {
    ym, total: month.total, types,
    prev: { ym: prev, rentMissing: before.rent.filter(r => !r.filled).length, rentCount: before.rent.length, comMissing: before.com.filter(r => !r.filled).length, comCount: before.com.length },
    pay: { ym: due, date: payDate(due, s.pay_day), total: rentTotals(pay).rent, count: pay.filter(r => r.rent).length, missing: pay.filter(r => r.rent === null).length },
  };
}

const houseName = async (db, hid) => (await db.first('SELECT name FROM houses WHERE id = ?', hid))?.name || 'Uma das casas';

async function contractOr404(db, cid) {
  const c = await db.getRow('fin_contracts', id(cid));
  if (!c) throw notFound('Este contrato já não existe. Atualize a página.');
  return c;
}

async function commissionOr404(db, hid) {
  const h = await db.first('SELECT * FROM fin_commission_houses WHERE house_id = ?', id(hid));
  if (!h) throw notFound('Esta casa já não está nas casas à comissão. Atualize a página.');
  return h;
}

/* ---------- regras que envolvem as duas listas ---------- */

// Casas de um contrato: pelo menos uma, sem repetições, que existam e que não estejam noutro contrato nem à comissão
// nos mesmos meses.
async function contractHouses(db, raw, period, exceptContract = 0) {
  if (!Array.isArray(raw) || !raw.length) throw bad('Escolha pelo menos uma casa.');
  const ids = [...new Set(raw.map(id))];
  if (ids.length > MAX_HOUSES) throw bad(`No máximo ${MAX_HOUSES} casas por contrato.`);
  const found = await db.all(`SELECT id FROM houses WHERE id IN (${marks(ids.length)})`, ...ids);
  if (found.length !== ids.length) throw bad('Uma das casas já não existe. Atualize a página.');
  const other = await db.first(`SELECT h.name, c.name AS contract FROM fin_contract_houses ch JOIN fin_contracts c ON c.id = ch.contract_id
    JOIN houses h ON h.id = ch.house_id WHERE ch.contract_id <> ? AND ch.house_id IN (${marks(ids.length)}) ORDER BY h.name COLLATE NOCASE`, exceptContract, ...ids);
  if (other) throw bad(`«${other.name}» já está no contrato «${other.contract}».`);
  const commission = await db.all(`SELECT ch.*, h.name FROM fin_commission_houses ch JOIN houses h ON h.id = ch.house_id
    WHERE ch.house_id IN (${marks(ids.length)}) ORDER BY h.name COLLATE NOCASE`, ...ids);
  const clash = commission.find(x => overlaps(x, period));
  if (clash) throw bad(`«${clash.name}» está nas casas à comissão nesses meses. Uma casa não pode estar à comissão e com renda no mesmo mês.`);
  return ids;
}

// Casa à comissão: não pode estar num contrato de renda nos mesmos meses.
async function notRented(db, hid, period) {
  const c = await db.first(`SELECT c.* FROM fin_contract_houses ch JOIN fin_contracts c ON c.id = ch.contract_id WHERE ch.house_id = ?`, hid);
  if (c && overlaps(c, period)) throw bad(`Esta casa está no contrato de renda «${c.name}» nesses meses. Uma casa não pode estar à comissão e com renda no mesmo mês.`);
}

async function uniqueContract(db, name, exceptId = 0) {
  const other = await db.first('SELECT id FROM fin_contracts WHERE name = ? COLLATE NOCASE AND id <> ?', name, exceptId);
  if (other) throw bad('Já existe um contrato com este nome.');
}

function contractInput(b) {
  return {
    name: required(b.name, 'o nome do contrato', 80).replace(/\s+/g, ' '),
    ...periodInput(b),
    notes: str(b.notes, 1000),
  };
}

// A renda do contrato: a de cada mês e, para as rendas que mudam conforme a época, os meses com outra renda (todos os anos).
function rentInput(b) {
  const src = b.season && typeof b.season === 'object' && !Array.isArray(b.season) ? b.season : {};
  const season = {};
  MONTHS.forEach((name, i) => {
    const v = money(src[i + 1], `renda de ${name}`);
    if (v !== null) season[i + 1] = v;
  });
  return { rent: money(b.rent, 'renda mensal'), season: Object.keys(season).length ? season : null };
}

const rentStmt = (db, cid, fromYm, r, userId) => db.stmt('INSERT INTO fin_contract_rents (contract_id, from_ym, rent, season, created_by) VALUES (?, ?, ?, ?, ?)',
  [cid, fromYm, r.rent, r.season ? JSON.stringify(r.season) : null, userId]);

const linkStmts = (db, cid, ids) => {
  const out = [];
  for (let i = 0; i < ids.length; i += MAX_BATCH / 2) {
    const part = ids.slice(i, i + MAX_BATCH / 2);
    out.push(db.stmt(`INSERT INTO fin_contract_houses (contract_id, house_id) VALUES ${part.map(() => '(?, ?)').join(', ')}`, part.flatMap(h => [cid, h])));
  }
  return out;
};

// Um mês só se preenche se estiver nos meses do contrato (ou da casa à comissão), ou se já tiver valores guardados.
function monthAllowed(x, ym, savedRow, what) {
  if (savedRow || (x.from_ym <= ym && (!x.to_ym || ym <= x.to_ym))) return;
  throw bad(`${what} não tem ${monthLabel(ym)} nos seus meses. Altere primeiro o primeiro ou o último mês.`);
}

const RENT_MONEY = { revenue: 'faturação', rent: 'renda', electricity: 'luz', water: 'água', telecom: 'telecomunicações', gas: 'gás', cleaning: 'limpeza' };

export function registerFinance(api) {
  const full = fn => ctx => { mustArea(ctx.user, 'financas'); return fn(ctx); };
  const [get, post, put, del] = ['get', 'post', 'put', 'delete'].map(m => (path, fn) => api[m](path, full(fn)));

  /* ---------- painel ---------- */

  // O ano todo (o painel mostra um mês ou o ano, e os gastos de cada mês do ano): as casas com renda e as casas à comissão
  // (os mesmos dados das páginas de cada uma), os gastos da frota e os prémios dos seguros das casas.
  get('/api/financas/painel', async ({ db, url }) => {
    const year = yearParam(url);
    const [houses, rent, commission, fleet, insurance] = await Promise.all([
      allHouses(db), rentData(db, `${year}-01`, `${year}-12`), commissionData(db, `${year}-01`, `${year}-12`),
      fleetMonths(db, year), insuranceMonths(db, year),
    ]);
    return json({ today: todayLisbon(), year, houses, rent, commission, fleet, insurance });
  });

  /* ---------- casas com renda ---------- */

  // Tudo o que a página de um mês (ou do ano) precisa: os contratos (com as casas), as casas (para escolher e para os nomes),
  // os valores desses meses, os orçamentos pagos nesses meses das casas com renda e os meses das casas à comissão (para não
  // as repetir).
  get('/api/financas/rendas', async ({ db, url }) => {
    const p = periodParam(url);
    const [houses, rent, commission] = await Promise.all([
      allHouses(db), rentData(db, p.from, p.to), db.all('SELECT house_id, from_ym, to_ym FROM fin_commission_houses'),
    ]);
    return json({ today: todayLisbon(), ...p.out, houses, ...rent, commission });
  });

  post('/api/financas/contratos', async ({ db, req, user }) => {
    const b = await body(req);
    const row = contractInput(b);
    const rent = rentInput(b);
    await uniqueContract(db, row.name);
    const ids = await contractHouses(db, b.house_ids, row);
    const cid = await db.insert('fin_contracts', { ...row, created_by: user.id });
    const stmts = linkStmts(db, cid, ids);
    if (rent.rent !== null || rent.season) stmts.push(rentStmt(db, cid, row.from_ym, rent, user.id));
    try { await db.batch(stmts); } catch (e) { await db.run('DELETE FROM fin_contracts WHERE id = ?', cid); throw e; }
    return json({ ok: true, id: cid });
  });

  // Se a renda mudar, a nova conta a partir do mês escolhido (rent_from; por omissão, o mês atual) e substitui as que contavam
  // a partir desse mês; os meses anteriores ficam com a renda que tinham.
  put('/api/financas/contratos/:id', async ({ db, req, params, user }) => {
    const c = await contractOr404(db, params.id);
    const b = await body(req);
    const row = contractInput(b);
    const rent = rentInput(b);
    await uniqueContract(db, row.name, c.id);
    const ids = await contractHouses(db, b.house_ids, row, c.id);
    const rents = await contractRents(db, c.id);
    const from = ymInput(b.rent_from, 'mês a partir do qual conta a renda', false) || (rents.length ? todayLisbon().slice(0, 7) : row.from_ym);
    const changed = !sameRent(rentPeriod({ rents }, from), rent);
    await db.batch([
      db.updateStmt('fin_contracts', c.id, { ...row, updated_at: stamp() }),
      db.stmt('DELETE FROM fin_contract_houses WHERE contract_id = ?', [c.id]),
      ...linkStmts(db, c.id, ids),
      ...(changed ? [db.stmt('DELETE FROM fin_contract_rents WHERE contract_id = ? AND from_ym >= ?', [c.id, from]), rentStmt(db, c.id, from, rent, user.id)] : []),
    ]);
    return json({ ok: true, rent_changed: changed });
  });

  // Só para um contrato criado por engano: com valores guardados, termina-se indicando o último mês.
  del('/api/financas/contratos/:id', async ({ db, params }) => {
    const c = await contractOr404(db, params.id);
    const saved = await db.first('SELECT COUNT(*) AS n FROM fin_rent_months WHERE contract_id = ?', c.id);
    if (saved.n) throw bad(`Este contrato já tem valores guardados (${saved.n === 1 ? '1 mês' : `${saved.n} meses`}). Para o terminar, indique o último mês.`);
    await db.batch([db.stmt('DELETE FROM fin_contract_rents WHERE contract_id = ?', [c.id]), db.stmt('DELETE FROM fin_contracts WHERE id = ?', [c.id])]);
    return json({ ok: true });
  });

  // Valores de um contrato num mês. Tudo vazio: o mês volta a não ter nada guardado.
  put('/api/financas/rendas/:id/:ym', async ({ db, req, user, params }) => {
    const c = await contractOr404(db, params.id);
    const ym = ymInput(params.ym, 'mês');
    const b = await body(req);
    const row = Object.fromEntries(Object.entries(RENT_MONEY).map(([k, label]) => [k, money(b[k], label)]));
    row.notes = str(b.notes, 1000);
    // Uma renda igual à do contrato nesse mês não fica guardada como diferente.
    const base = row.rent === null ? null : contractRent({ rents: await contractRents(db, c.id) }, ym).rent;
    if (base !== null && Math.round(base * 100) === Math.round(row.rent * 100)) row.rent = null;
    const saved = await db.first('SELECT 1 AS ok FROM fin_rent_months WHERE contract_id = ? AND ym = ?', c.id, ym);
    monthAllowed(c, ym, saved, 'Este contrato');
    if (Object.values(row).every(v => v === null)) {
      await db.run('DELETE FROM fin_rent_months WHERE contract_id = ? AND ym = ?', c.id, ym);
      return json({ ok: true, cleared: true });
    }
    const keys = Object.keys(row);
    await db.run(`INSERT INTO fin_rent_months (contract_id, ym, ${keys.join(', ')}, updated_by, updated_at) VALUES (?, ?, ${marks(keys.length)}, ?, ?)
      ON CONFLICT (contract_id, ym) DO UPDATE SET ${keys.map(k => `${k} = excluded.${k}`).join(', ')}, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    c.id, ym, ...keys.map(k => row[k]), user.id, stamp());
    return json({ ok: true });
  });

  /* ---------- casas à comissão ---------- */

  // Tudo o que a página de um mês (ou do ano) precisa: as casas à comissão, as casas (para escolher e para os nomes), os
  // valores e as despesas diversas desses meses, os orçamentos pagos nesses meses dessas casas e os meses das casas com renda.
  get('/api/financas/comissao', async ({ db, url }) => {
    const p = periodParam(url);
    const [houses, com, rented] = await Promise.all([
      allHouses(db), commissionData(db, p.from, p.to),
      db.all(`SELECT ch.house_id, c.name, c.from_ym, c.to_ym FROM fin_contract_houses ch JOIN fin_contracts c ON c.id = ch.contract_id`),
    ]);
    return json({ today: todayLisbon(), ...p.out, houses, ...com, rented });
  });

  post('/api/financas/comissao', async ({ db, req, user }) => {
    const b = await body(req);
    const hid = id(b.house_id);
    if (!await db.first('SELECT id FROM houses WHERE id = ?', hid)) throw bad('Esta casa já não existe. Atualize a página.');
    if (await db.first('SELECT 1 AS ok FROM fin_commission_houses WHERE house_id = ?', hid)) throw bad(`«${await houseName(db, hid)}» já está nas casas à comissão.`);
    const row = { percent: percentInput(b.percent), ...periodInput(b), notes: str(b.notes, 1000) };
    await notRented(db, hid, row);
    await db.run(`INSERT INTO fin_commission_houses (house_id, percent, from_ym, to_ym, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
      hid, row.percent, row.from_ym, row.to_ym, row.notes, user.id);
    return json({ ok: true });
  });

  put('/api/financas/comissao/:house', async ({ db, req, params }) => {
    const h = await commissionOr404(db, params.house);
    const b = await body(req);
    const row = { percent: percentInput(b.percent), ...periodInput(b), notes: str(b.notes, 1000) };
    await notRented(db, h.house_id, row);
    await db.run(`UPDATE fin_commission_houses SET percent = ?, from_ym = ?, to_ym = ?, notes = ?, updated_at = ? WHERE house_id = ?`,
      row.percent, row.from_ym, row.to_ym, row.notes, stamp(), h.house_id);
    return json({ ok: true });
  });

  // Só para uma casa acrescentada por engano: com valores guardados, indica-se o último mês.
  del('/api/financas/comissao/:house', async ({ db, params }) => {
    const h = await commissionOr404(db, params.house);
    const saved = await db.first(`SELECT (SELECT COUNT(DISTINCT ym) FROM (SELECT ym FROM fin_commission_months WHERE house_id = ?1
      UNION SELECT ym FROM fin_extras WHERE house_id = ?1)) AS n`, h.house_id);
    if (saved.n) throw bad(`Esta casa já tem valores guardados (${saved.n === 1 ? '1 mês' : `${saved.n} meses`}). Se deixou de estar à comissão, indique o último mês.`);
    await db.run('DELETE FROM fin_commission_houses WHERE house_id = ?', h.house_id);
    return json({ ok: true });
  });

  // Valores de uma casa à comissão num mês, com as despesas diversas (a lista enviada substitui a que havia).
  put('/api/financas/comissao/:house/:ym', async ({ db, req, user, params }) => {
    const h = await commissionOr404(db, params.house);
    const ym = ymInput(params.ym, 'mês');
    const b = await body(req);
    const row = { revenue: money(b.revenue, 'faturação'), percent: percentInput(b.percent, false), cleaning: money(b.cleaning, 'limpeza'), notes: str(b.notes, 1000) };
    const list = b.extras ?? [];
    if (!Array.isArray(list)) throw bad('Pedido inválido.');
    if (list.length > MAX_EXTRAS) throw bad(`No máximo ${MAX_EXTRAS} despesas diversas por mês.`);
    const extras = list.map((e, i) => {
      const n = i + 1;
      const amount = money(e?.amount, `valor da despesa ${n}`);
      if (amount === null) throw bad(`Indique o valor da despesa ${n}.`);
      return { description: required(e?.description, `a descrição da despesa ${n}`, 120), amount };
    });
    const saved = await db.first(`SELECT 1 AS ok FROM fin_commission_months WHERE house_id = ?1 AND ym = ?2
      UNION SELECT 1 FROM fin_extras WHERE house_id = ?1 AND ym = ?2`, h.house_id, ym);
    monthAllowed(h, ym, saved, 'Esta casa');
    const empty = row.revenue === null && row.cleaning === null && row.notes === null && !extras.length;
    // A percentagem do mês fica guardada com os valores (sem ela, a da casa nesse momento).
    const percent = row.percent ?? h.percent;
    const stmts = [
      db.stmt('DELETE FROM fin_extras WHERE house_id = ? AND ym = ?', [h.house_id, ym]),
      empty
        ? db.stmt('DELETE FROM fin_commission_months WHERE house_id = ? AND ym = ?', [h.house_id, ym])
        : db.stmt(`INSERT INTO fin_commission_months (house_id, ym, revenue, percent, cleaning, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (house_id, ym) DO UPDATE SET revenue = excluded.revenue, percent = excluded.percent, cleaning = excluded.cleaning,
            notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [h.house_id, ym, row.revenue, percent, row.cleaning, row.notes, user.id, stamp()]),
      ...extras.map(e => db.stmt('INSERT INTO fin_extras (house_id, ym, description, amount, created_by) VALUES (?, ?, ?, ?, ?)',
        [h.house_id, ym, e.description, e.amount, user.id])),
    ];
    await db.batch(stmts);
    return json({ ok: true, cleared: empty });
  });

  /* ---------- avisos: lembrete do pagamento das rendas ---------- */

  get('/api/financas/definicoes', async ({ db, env }) =>
    json({ settings: publicFinanceSettings(await financeSettings(db, env)), log: await recentLog(db) }));

  // Só muda o que vier: destinatários, dias de aviso, hora e dia de pagamento das rendas.
  put('/api/financas/definicoes', async ({ db, env, req }) => {
    const stmts = settingsStmts(db, await body(req));
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true, settings: publicFinanceSettings(await financeSettings(db, env)) });
  });

  // Email de teste: o lembrete do próximo pagamento, com os contratos registados (ou exemplos), com «[Teste]» no assunto.
  post('/api/financas/definicoes/teste', async ({ db, env, url }) => {
    await sendTestEmail(db, env, url.origin);
    return json({ ok: true });
  });
}
