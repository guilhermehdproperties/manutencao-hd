// Finanças: as reservas da Avantio (página Reservas). Os ficheiros lêem-se no browser (public/js/financas/folhas.js e
// reservas.js) e chegam aqui já em linhas, aos bocados (no máximo MAX_ITEMS de cada vez, para cada pedido ser curto); o
// servidor volta a validar tudo, calcula o valor de cada reserva (bookingGross) e guarda-as pela referência: um ficheiro
// carregado outra vez atualiza as que já lá estão e uma reserva cancelada fica cancelada. A casa de cada alojamento da
// Avantio fica lembrada em fin_booking_names (escolhida uma vez). As contas (o IVA, a taxa da plataforma, a parte da HD
// Properties) fazem-se com public/js/financas/reservas.js e regras.js.
import { json, body, bad } from '../http.js';
import { str, date, id, optId, oneOf } from '../validate.js';
import { todayLisbon } from '../../public/js/dates.js';
import { bookingGross, KINDS } from '../../public/js/financas/reservas.js';
import { allHouses, periodParam } from './data.js';

export const MAX_ITEMS = 500; // reservas por pedido
const MAX_REFS = 6000, MAX_NAMES = 500, MAX_FILES = 20, MAX_LIST = 1000;
const REF_OK = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,39}$/;
const IMPORT_OK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Como se fez a correspondência de um alojamento: automática ('igual', 'comeca', 'base'), sugerida e aceite ('parecido')
// ou escolhida por alguém ('escolha'). Um alojamento que não é uma casa da HD Properties fica 'ignorar'.
const HOWS = ['igual', 'comeca', 'base', 'parecido', 'escolha'];
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// Valores do ficheiro: podem ser negativos (o que se devolveu ao hóspede).
function amount(v, label) {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > 10_000_000) throw bad(`Valor inválido em ${label}.`);
  return Math.round(n * 100) / 100;
}

const MONEY = ['rent', 'rent_vat', 'commission', 'pending', 'amount', 'paid', 'penalty', 'refunded', 'kept'];
const MONEY_LABEL = {
  rent: 'aluguer', rent_vat: 'aluguer com IVA', commission: 'comissão', pending: 'pendente', amount: 'montante',
  paid: 'valor pago', penalty: 'penalização', refunded: 'valor reembolsado', kept: 'balanço',
};

function itemInput(x, i) {
  const ref = typeof x?.ref === 'string' ? x.ref.trim() : '';
  if (!REF_OK.test(ref)) throw bad(`A reserva ${i + 1} não tem uma referência válida.`);
  const where = what => `${what} (reserva ${ref})`;
  const name = str(x.name, 120);
  if (!name) throw bad(`A reserva ${ref} não tem o alojamento.`);
  const checkin = date(x.checkin, where('data de entrada'));
  if (!checkin) throw bad(`A reserva ${ref} não tem a data de entrada.`);
  const row = {
    ref, name, checkin, checkout: date(x.checkout, where('data de saída')), platform: str(x.platform, 60) || '',
    cancelled: date(x.cancelled, where('data de cancelamento')), booked: date(x.booked, where('data de registo')),
  };
  for (const k of MONEY) row[k] = amount(x[k], where(MONEY_LABEL[k]));
  // Só as linhas do ficheiro das reservas trazem os valores da reserva.
  row.gross = [row.rent, row.rent_vat, row.pending].some(v => v !== null) ? bookingGross(row) : null;
  return row;
}

function filesInput(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_FILES) throw bad('Pedido inválido.');
  const count = v => (Number.isInteger(v) && v >= 0 && v <= 100_000 ? v : 0);
  return raw.map(f => ({ name: str(f?.name, 160) || 'Ficheiro', kind: oneOf(f?.kind, KINDS, null, 'tipo do ficheiro'), rows: count(f?.rows), skipped: count(f?.skipped) }));
}

const refsJson = list => JSON.stringify(list.filter(r => typeof r === 'string' && REF_OK.test(r)));

// Guardar (ou atualizar) as reservas de um pedido. Num ficheiro carregado outra vez, um valor vazio não apaga o que havia
// e uma reserva cancelada continua cancelada. Uma reserva já paga deixa de trazer a limpeza no «Pendente»: com o mesmo
// aluguer, fica o valor que já tinha (com a limpeza).
// NEXT: o valor novo de cada coluna de uma reserva que já está na app (excluded: o que vem no ficheiro).
const NEXT = {
  name: 'excluded.name',
  checkin: 'excluded.checkin',
  checkout: 'COALESCE(excluded.checkout, checkout)',
  platform: "CASE WHEN excluded.platform <> '' THEN excluded.platform ELSE platform END",
  gross: `CASE WHEN excluded.gross IS NULL THEN gross
      WHEN COALESCE(excluded.pending, 0) < COALESCE(excluded.rent_vat, excluded.rent, 0) AND excluded.rent IS rent AND gross > excluded.gross THEN gross
      ELSE excluded.gross END`,
  ...Object.fromEntries(['rent', 'rent_vat', 'commission', 'pending', 'cancelled', 'booked', 'amount', 'paid', 'penalty', 'refunded', 'kept']
    .map(k => [k, `COALESCE(excluded.${k}, ${k})`])),
};
// Uma reserva que já está na app só se reescreve se alguma coisa mudar: o plano gratuito da Cloudflare só deixa escrever
// 100 000 linhas por dia (contando os índices), e o ficheiro do ano carrega-se muitas vezes, quase sempre igual.
const UPSERT = `INSERT INTO fin_bookings (ref, name, checkin, checkout, platform, rent, rent_vat, commission, pending, gross, cancelled, booked,
    amount, paid, penalty, refunded, kept, import_id, updated_by, updated_at)
  SELECT json_extract(value, '$.ref'), json_extract(value, '$.name'), json_extract(value, '$.checkin'), json_extract(value, '$.checkout'),
    json_extract(value, '$.platform'), json_extract(value, '$.rent'), json_extract(value, '$.rent_vat'), json_extract(value, '$.commission'),
    json_extract(value, '$.pending'), json_extract(value, '$.gross'), json_extract(value, '$.cancelled'), json_extract(value, '$.booked'),
    json_extract(value, '$.amount'), json_extract(value, '$.paid'), json_extract(value, '$.penalty'), json_extract(value, '$.refunded'),
    json_extract(value, '$.kept'), ?1, ?2, ?3
  FROM json_each(?4) WHERE true
  ON CONFLICT (ref) DO UPDATE SET ${Object.entries(NEXT).map(([k, v]) => `${k} = ${v}`).join(',\n    ')},
    import_id = excluded.import_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  WHERE ${Object.entries(NEXT).map(([k, v]) => `(${v}) IS NOT ${k}`).join('\n    OR ')}`;

// O que conta de uma reserva cancelada: o que tem prova no ficheiro (o que o hóspede pagou menos o que se lhe devolveu,
// ou a penalização prevista), nunca mais do que o «Balanço». A mesma regra de cancelledKept (public/js/financas/reservas.js).
const KEPT = 'MAX(0, MIN(COALESCE(b.kept, 0), MAX(COALESCE(b.paid, 0) - ABS(COALESCE(b.refunded, 0)), COALESCE(b.penalty, 0))))';

// Somas de um grupo de reservas: quantas (as canceladas à parte), o valor com IVA (as canceladas: o que ficou), as taxas
// das plataformas, as noites, o que ficou das canceladas e o «Balanço» delas na Avantio (balance: pode ser mais, sem prova).
const SUMS = `SUM(b.cancelled IS NULL) AS n, SUM(b.cancelled IS NOT NULL) AS cancelled,
  SUM(CASE WHEN b.cancelled IS NULL THEN COALESCE(b.gross, 0) ELSE ${KEPT} END) AS gross,
  SUM(CASE WHEN b.cancelled IS NULL THEN COALESCE(b.commission, 0) ELSE 0 END) AS fees,
  SUM(CASE WHEN b.cancelled IS NULL THEN MAX(julianday(b.checkout) - julianday(b.checkin), 0) END) AS nights,
  SUM(CASE WHEN b.cancelled IS NOT NULL THEN ${KEPT} ELSE 0 END) AS kept,
  SUM(CASE WHEN b.cancelled IS NOT NULL THEN MAX(COALESCE(b.kept, 0), 0) ELSE 0 END) AS balance`;
const NAMES_JOIN = 'LEFT JOIN fin_booking_names n ON n.name = b.name';
const BETWEEN = 'b.checkin BETWEEN ? AND ?';
const days = p => [`${p.from}-01`, `${p.to}-31`];

// Meses com o ficheiro das reservas carregado: os que têm alguma reserva por cancelar (de qualquer alojamento).
const COVERED = `SELECT DISTINCT substr(checkin, 1, 7) FROM fin_bookings WHERE cancelled IS NULL AND checkin BETWEEN ? AND ?`;

// Reservas de cada casa em cada mês, para as contas das casas com renda e das casas à comissão: o valor com IVA (as
// canceladas: o que ficou), as taxas das plataformas e quantas são. Só os alojamentos com a casa escolhida e só os meses
// com o ficheiro das reservas carregado: num mês só com cancelamentos, a faturação das casas não pode vir só deles.
export const bookingMonths = (db, from, to) => db.all(`SELECT n.house_id, substr(b.checkin, 1, 7) AS ym, ${SUMS}
  FROM fin_bookings b JOIN fin_booking_names n ON n.name = b.name
  WHERE n.house_id IS NOT NULL AND n.ignored = 0 AND ${BETWEEN} AND substr(b.checkin, 1, 7) IN (${COVERED})
  GROUP BY n.house_id, ym`, `${from}-01`, `${to}-31`, `${from}-01`, `${to}-31`);

export function registerBookings({ get, post, put }) {
  // A página de um mês (ou do ano): as somas por plataforma e por casa, os alojamentos ainda sem casa, os alojamentos da
  // Avantio (com a casa de cada um), os meses com reservas carregadas, os últimos carregamentos e, para saber onde conta
  // cada casa, as casas dos contratos de renda e as casas à comissão.
  get('/api/financas/reservas', async ({ db, url }) => {
    const p = periodParam(url);
    const [houses, names, platforms, byHouse, unassigned, months, imports, rented, commission] = await Promise.all([
      allHouses(db),
      // Os alojamentos da Avantio: os guardados (com a casa, "não é uma casa" ou por escolher) e os que só estão nas reservas.
      db.all(`SELECT n.name, n.house_id, n.ignored, n.how, (SELECT COUNT(*) FROM fin_bookings b WHERE b.name = n.name) AS bookings
        FROM fin_booking_names n
        UNION ALL SELECT b.name, NULL, 0, NULL, COUNT(*) FROM fin_bookings b
          WHERE NOT EXISTS (SELECT 1 FROM fin_booking_names n WHERE n.name = b.name) GROUP BY b.name
        ORDER BY 1`),
      db.all(`SELECT b.platform, ${SUMS} FROM fin_bookings b ${NAMES_JOIN} WHERE COALESCE(n.ignored, 0) = 0 AND ${BETWEEN} GROUP BY b.platform`, ...days(p)),
      db.all(`SELECT n.house_id, ${SUMS} FROM fin_bookings b JOIN fin_booking_names n ON n.name = b.name
        WHERE n.house_id IS NOT NULL AND n.ignored = 0 AND ${BETWEEN} GROUP BY n.house_id`, ...days(p)),
      db.all(`SELECT b.name, ${SUMS} FROM fin_bookings b ${NAMES_JOIN}
        WHERE (n.name IS NULL OR (n.house_id IS NULL AND n.ignored = 0)) AND ${BETWEEN} GROUP BY b.name`, ...days(p)),
      // Cada mês com reservas: quantas por cancelar e quantas canceladas (sem as dos alojamentos que não são casas da HD) e
      // se tem o ficheiro das reservas carregado (covered: alguma reserva por cancelar, de qualquer alojamento).
      db.all(`SELECT substr(b.checkin, 1, 7) AS ym, SUM(b.cancelled IS NULL AND COALESCE(n.ignored, 0) = 0) AS n,
          SUM(b.cancelled IS NOT NULL AND COALESCE(n.ignored, 0) = 0) AS cancelled, MAX(b.cancelled IS NULL) AS covered
        FROM fin_bookings b ${NAMES_JOIN} GROUP BY 1 ORDER BY 1`),
      db.all(`SELECT i.id, i.files, i.added, i.changed, i.cancelled, i.first_day, i.last_day, i.created_at, u.name AS user_name
        FROM fin_booking_imports i LEFT JOIN users u ON u.id = i.created_by ORDER BY i.created_at DESC, i.rowid DESC LIMIT 5`),
      db.all(`SELECT ch.house_id, c.name, c.from_ym, c.to_ym FROM fin_contract_houses ch JOIN fin_contracts c ON c.id = ch.contract_id`),
      db.all('SELECT house_id, from_ym, to_ym FROM fin_commission_houses'),
    ]);
    const parse = t => { try { return JSON.parse(t); } catch { return []; } };
    return json({
      today: todayLisbon(), ...p.out, houses, names, platforms, by_house: byHouse, unassigned,
      months: months.filter(m => m.n || m.cancelled).map(m => ({ ...m, covered: m.covered === 1 })),
      imports: imports.map(i => ({ ...i, files: parse(i.files) })), rented, commission,
    });
  });

  // As reservas de uma casa (casa=ID), de um alojamento da Avantio (nome=…) ou de uma plataforma (plataforma=…; vazia:
  // as diretas) num mês ou no ano.
  get('/api/financas/reservas/lista', async ({ db, url }) => {
    const p = periodParam(url);
    const q = url.searchParams;
    let where, arg;
    if (q.has('casa')) { where = 'n.house_id = ? AND n.ignored = 0'; arg = id(q.get('casa')); }
    else if (q.has('nome')) { where = 'b.name = ?'; arg = q.get('nome'); }
    else if (q.has('plataforma')) { where = 'b.platform = ? AND COALESCE(n.ignored, 0) = 0'; arg = q.get('plataforma'); }
    else throw bad('Pedido inválido.');
    const rows = await db.all(`SELECT b.ref, b.name, b.checkin, b.checkout, b.platform, b.rent, b.pending, b.gross, b.commission, b.cancelled,
        ${KEPT} AS kept, b.kept AS balance
      FROM fin_bookings b ${NAMES_JOIN} WHERE ${where} AND ${BETWEEN} ORDER BY b.checkin, b.ref LIMIT ${MAX_LIST + 1}`, arg, ...days(p));
    return json({ rows: rows.slice(0, MAX_LIST), more: rows.length > MAX_LIST });
  });

  // Antes de guardar: quantas das reservas escolhidas já estão na app (ficam atualizadas), quantas das canceladas
  // estavam na app por cancelar e quantas das já pagas (sem a limpeza no ficheiro) já estavam na app com a limpeza.
  post('/api/financas/reservas/ver', async ({ db, req }) => {
    const b = await body(req);
    const lists = ['refs', 'cancelled_refs', 'paid_refs'].map(k => b[k] ?? []);
    if (lists.some(l => !Array.isArray(l) || l.length > MAX_REFS)) throw bad('Pedido inválido.');
    const [all, cancelled, paid] = lists.map(refsJson);
    const r = await db.first(`SELECT (SELECT COUNT(*) FROM fin_bookings WHERE ref IN (SELECT value FROM json_each(?1))) AS existing,
      (SELECT COUNT(*) FROM fin_bookings WHERE cancelled IS NULL AND ref IN (SELECT value FROM json_each(?2))) AS to_cancel,
      (SELECT COUNT(*) FROM fin_bookings WHERE gross > COALESCE(rent_vat, rent, 0) AND ref IN (SELECT value FROM json_each(?3))) AS known`, all, cancelled, paid);
    return json(r);
  });

  // A casa de alojamentos da Avantio (uma lista: os do carregamento, ou um só, na página). ignored: não é uma casa da HD
  // Properties (as reservas desse alojamento ficam guardadas, mas não contam). Sem casa e sem ignored: fica por escolher.
  put('/api/financas/reservas/nomes', async ({ db, req, user }) => {
    const b = await body(req);
    if (!Array.isArray(b.names) || !b.names.length || b.names.length > MAX_NAMES) throw bad('Pedido inválido.');
    const rows = b.names.map(x => {
      const name = str(x?.name, 120);
      if (!name) throw bad('Alojamento sem nome.');
      const ignored = x.ignored === true || x.ignored === 1;
      const house_id = ignored ? null : optId(x.house_id);
      return { name, house_id, ignored: ignored ? 1 : 0, how: ignored ? 'ignorar' : house_id ? oneOf(x.how, HOWS, 'escolha', 'correspondência') : null };
    });
    const ids = [...new Set(rows.map(r => r.house_id).filter(Boolean))];
    if (ids.length) {
      const found = await db.first('SELECT COUNT(*) AS n FROM houses WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
      if (found.n !== ids.length) throw bad('Uma das casas já não existe. Atualize a página.');
    }
    await db.run(`INSERT INTO fin_booking_names (name, house_id, ignored, how, updated_by, updated_at)
      SELECT json_extract(value, '$.name'), json_extract(value, '$.house_id'), json_extract(value, '$.ignored'), json_extract(value, '$.how'), ?, ?
      FROM json_each(?) WHERE true
      ON CONFLICT (name) DO UPDATE SET house_id = excluded.house_id, ignored = excluded.ignored, how = excluded.how,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at`, user.id, stamp(), JSON.stringify(rows));
    return json({ ok: true });
  });

  // Guardar um bocado das reservas de um carregamento. O primeiro pedido leva a lista dos ficheiros e recebe o número do
  // carregamento (import_id), que os seguintes repetem; cada um soma ao carregamento as reservas novas, as que já lá
  // estavam e as canceladas.
  post('/api/financas/reservas', async ({ db, req, user }) => {
    const b = await body(req);
    if (!Array.isArray(b.items) || !b.items.length) throw bad('Não há reservas para guardar.');
    if (b.items.length > MAX_ITEMS) throw bad(`Envie no máximo ${MAX_ITEMS} reservas de cada vez.`);
    const items = b.items.map(itemInput);
    const refs = items.map(x => x.ref);
    if (new Set(refs).size !== refs.length) throw bad('A mesma reserva veio duas vezes.');
    let importId = null;
    if (b.import_id !== undefined && b.import_id !== null) {
      importId = typeof b.import_id === 'string' && IMPORT_OK.test(b.import_id) ? b.import_id : null;
      if (!importId || !await db.first('SELECT 1 AS ok FROM fin_booking_imports WHERE id = ?', importId)) throw bad('Carregamento inválido. Volte a escolher os ficheiros.');
    }
    const files = importId ? null : filesInput(b.files);
    const before = await db.first('SELECT COUNT(*) AS n FROM fin_bookings WHERE ref IN (SELECT value FROM json_each(?))', JSON.stringify(refs));
    const counts = { added: items.length - before.n, changed: before.n, cancelled: items.filter(x => x.cancelled).length };
    const sorted = items.map(x => x.checkin).sort();
    const first = sorted[0], last = sorted.at(-1);
    const theId = importId || crypto.randomUUID();
    const now = stamp();
    const [, saved] = await db.batch([
      importId
        ? db.stmt(`UPDATE fin_booking_imports SET added = added + ?, changed = changed + ?, cancelled = cancelled + ?,
            first_day = MIN(first_day, ?), last_day = MAX(last_day, ?) WHERE id = ?`, [counts.added, counts.changed, counts.cancelled, first, last, theId])
        : db.stmt(`INSERT INTO fin_booking_imports (id, files, added, changed, cancelled, first_day, last_day, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [theId, JSON.stringify(files), counts.added, counts.changed, counts.cancelled, first, last, user.id, now]),
      db.stmt(UPSERT, [theId, user.id, now, JSON.stringify(items)]),
    ]);
    // As que já estavam na app sem nada de novo não se reescreveram (changes: só as novas e as que mudaram).
    const written = Number(saved?.meta?.changes);
    const same = Number.isFinite(written) ? Math.min(counts.changed, Math.max(0, counts.added + counts.changed - written)) : 0;
    if (same) await db.run('UPDATE fin_booking_imports SET changed = MAX(changed - ?, 0) WHERE id = ?', same, theId);
    return json({ ok: true, import_id: theId, ...counts, changed: counts.changed - same, same });
  });
}
