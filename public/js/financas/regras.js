// Finanças: as contas de cada mês e de cada ano das casas com renda e das casas à comissão, e as do painel (os gastos de
// todos os tipos), no browser, no servidor e nos testes.
// Os valores somam-se em cêntimos, para não aparecerem diferenças de arredondamento. Os meses escrevem-se AAAA-MM.
import { MONTHS, diffDays, addMonths, fmtDate } from '../dates.js';
import { paidValue } from '../stages.js';
import { bookingSums } from './reservas.js';

export const isYm = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const isYear = s => typeof s === 'string' && /^20\d{2}$/.test(s);
export const monthLabel = ym => `${MONTHS[+ym.slice(5, 7) - 1]} de ${ym.slice(0, 4)}`;
export const shortMonth = ym => `${MONTHS[+ym.slice(5, 7) - 1].slice(0, 3)}/${ym.slice(2, 4)}`;
export const monthName = ym => MONTHS[+ym.slice(5, 7) - 1];

// Os meses de um ano que contam: até ao mês atual, no ano atual (os seguintes ainda não têm valores); todos, nos anos
// anteriores; nenhum, nos anos seguintes.
export function yearMonths(year, today) {
  const last = String(year) === today.slice(0, 4) ? today.slice(0, 7) : String(year) < today.slice(0, 4) ? `${year}-12` : '';
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter(ym => ym <= last);
}

// "de janeiro a dezembro de 2026", "janeiro de 2027".
export function spanText(months) {
  if (!months.length) return '';
  const a = months[0], b = months.at(-1);
  return a === b ? monthLabel(a) : `de ${monthName(a)} a ${monthLabel(b)}`;
}

// Um contrato ou uma casa à comissão conta num mês se o mês estiver entre o primeiro e o último (sem último: continua).
export const covers = (x, ym) => x.from_ym <= ym && (!x.to_ym || ym <= x.to_ym);
export const overlaps = (a, b) => a.from_ym <= (b.to_ym || '9999-12') && b.from_ym <= (a.to_ym || '9999-12');
// "desde janeiro de 2026", "de janeiro a julho de 2026"…
export function periodText(x) {
  if (!x.to_ym) return `desde ${monthLabel(x.from_ym)}`;
  if (x.from_ym.slice(0, 4) === x.to_ym.slice(0, 4)) return `de ${MONTHS[+x.from_ym.slice(5, 7) - 1]} a ${monthLabel(x.to_ym)}`;
  return `de ${monthLabel(x.from_ym)} a ${monthLabel(x.to_ym)}`;
}

const collator = new Intl.Collator('pt', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.name, b.name);
const cents = v => Math.round((Number(v) || 0) * 100);
const euros = c => c / 100;
const has = v => v !== null && v !== undefined;

// Custos das casas com renda, pela ordem das colunas. A manutenção vem dos orçamentos pagos e as comissões das plataformas
// das reservas da Avantio; o resto escreve-se à mão.
export const RENT_COSTS = [
  ['rent', 'Renda'], ['platform', 'Comissões das plataformas'], ['electricity', 'Luz'], ['water', 'Água'], ['telecom', 'Telecomunicações'],
  ['gas', 'Gás'], ['maintenance', 'Manutenção'], ['cleaning', 'Limpeza'],
];
export const RENT_INPUTS = ['revenue', 'rent', 'electricity', 'water', 'telecom', 'gas', 'cleaning'];

// Orçamentos pagos num mês, por casa: o total (em cêntimos) e a lista.
export function paidByHouse(quotes, ym) {
  const out = new Map();
  for (const q of quotes) {
    if (!String(q.paid_at).startsWith(`${ym}-`)) continue;
    const e = out.get(q.house_id) || { cents: 0, quotes: [] };
    e.cents += cents(paidValue(q));
    e.quotes.push(q);
    out.set(q.house_id, e);
  }
  return out;
}

const housesOf = (ids, names) => ids.map(id => ({ id, name: names.get(id) ?? 'Casa apagada' })).sort(byName);

/* ---------- reservas da Avantio ---------- */

// As reservas de um mês, por casa: { house_id → { gross, fees, n, cancelled } } (de bookings: [{ house_id, ym, gross, fees,
// n, cancelled }], as somas do servidor). Uma casa só com cancelamentos sem nada que ficou não conta.
function bookingsByHouse(bookings, ym) {
  const out = new Map();
  for (const b of bookings || []) {
    if (b.ym !== ym || (!b.n && !cents(b.gross))) continue;
    out.set(b.house_id, b);
  }
  return out;
}

// As reservas de um mês de várias casas (as de um contrato), com as contas (o IVA, a faturação sem IVA, as comissões das
// plataformas e o que fica): null se nenhuma tiver reservas. Com reservas, a faturação do mês é a delas.
export function houseBookings(ids, byHouse) {
  const list = ids.map(id => byHouse.get(id)).filter(Boolean);
  if (!list.length) return null;
  const sum = k => euros(list.reduce((a, b) => a + cents(b[k]), 0));
  return { n: list.reduce((a, b) => a + (Number(b.n) || 0), 0), cancelled: list.reduce((a, b) => a + (Number(b.cancelled) || 0), 0), ...bookingSums(sum('gross'), sum('fees')) };
}

/* ---------- a renda de cada contrato ---------- */

// A maioria das rendas é igual todos os meses; algumas mudam conforme a época (segundo o contrato) e todas podem mudar com
// o tempo (por exemplo, a atualização anual). c.rents tem as rendas do contrato pela ordem do primeiro mês em que contam
// (from_ym), cada uma com a renda de cada mês (rent; vazia: por indicar) e os meses com outra renda todos os anos
// (season: { 6: 7500.5, 7: 9000 }). Num mês conta a última até esse mês; antes da primeira, a primeira.
export function rentPeriod(c, ym) {
  let p = null;
  for (const x of c.rents || []) if (!p || x.from_ym <= ym) p = x;
  return p;
}

// A renda do contrato num mês (sem os valores escritos só para esse mês) e se é a da época.
export function contractRent(c, ym) {
  const p = rentPeriod(c, ym);
  const s = p?.season?.[Number(ym.slice(5, 7))];
  return has(s) ? { rent: s, seasonal: true } : { rent: p?.rent ?? null, seasonal: false };
}

// Os meses de época agrupados pelo valor, pela ordem do ano: [{ months: [6, 7, 8, 9], value: 3650.4 }].
export function seasonGroups(season) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const v = season?.[m];
    if (!has(v)) continue;
    const g = out.find(x => cents(x.value) === cents(v));
    if (g) g.months.push(m); else out.push({ months: [m], value: v });
  }
  return out;
}

// "junho", "julho e agosto", "de junho a setembro", "março e setembro", "janeiro, março e maio".
export function monthsText(months) {
  const names = months.map(m => MONTHS[m - 1]);
  if (months.length > 2 && months.every((m, i) => !i || m === months[i - 1] + 1)) return `de ${names[0]} a ${names.at(-1)}`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0] || '';
}

// Duas rendas iguais (a de cada mês e os meses de época), ao cêntimo.
export function sameRent(a, b) {
  const c = v => (has(v) ? cents(v) : null);
  const key = x => JSON.stringify([c(x?.rent), ...MONTHS.map((_, i) => c(x?.season?.[i + 1]))]);
  return key(a) === key(b);
}

/* ---------- casas com renda ---------- */

// Linhas de um mês: os contratos desse mês e os que têm valores guardados nesse mês.
// d: { contracts (cada um com house_ids e rents), houses, months (desse mês), quotes (pagos nesse mês), bookings (as
// reservas de cada casa em cada mês) }.
// A renda é a escrita só para esse mês, se houver; senão, a do contrato. Com reservas carregadas das casas do contrato
// nesse mês, a faturação é a delas (sem IVA) e as comissões das plataformas contam nos custos; sem reservas, a faturação
// é a escrita à mão. Sobra = faturação − todos os custos.
export function rentRows(d, ym) {
  const saved = new Map(d.months.filter(m => m.ym === ym).map(m => [m.contract_id, m]));
  const paid = paidByHouse(d.quotes, ym);
  const booked = bookingsByHouse(d.bookings, ym);
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  return d.contracts.filter(c => covers(c, ym) || saved.has(c.id)).map(c => {
    const row = saved.get(c.id) || null;
    const quotes = c.house_ids.flatMap(id => paid.get(id)?.quotes || []).sort((a, b) => String(a.paid_at).localeCompare(String(b.paid_at)) || a.id - b.id);
    const base = contractRent(c, ym);
    const bookings = houseBookings(c.house_ids, booked);
    const v = {
      revenue: bookings ? bookings.revenue : row?.revenue ?? null,
      rent: row?.rent ?? base.rent,
      platform: bookings ? bookings.fees : null,
      electricity: row?.electricity ?? null, water: row?.water ?? null, telecom: row?.telecom ?? null, gas: row?.gas ?? null,
      maintenance: euros(c.house_ids.reduce((a, id) => a + (paid.get(id)?.cents || 0), 0)),
      cleaning: row?.cleaning ?? null,
    };
    const costs = RENT_COSTS.reduce((a, [k]) => a + cents(v[k]), 0);
    return {
      c, ym, name: c.name, row, houses: housesOf(c.house_ids, names), quotes, bookings, ...v,
      // De onde vem a renda deste mês: a do contrato ('fixa'), a da época ('epoca') ou um valor só deste mês ('mes').
      rentKind: has(row?.rent) && (!has(base.rent) || cents(row.rent) !== cents(base.rent)) ? 'mes' : base.seasonal ? 'epoca' : 'fixa',
      costs: euros(costs), left: euros(cents(v.revenue) - costs), filled: has(v.revenue),
    };
  }).sort(byName);
}

// Totais de um mês. A sobra só conta os contratos com a faturação escrita (nos outros ainda não se sabe quanto sobra).
export function rentTotals(rows) {
  const t = { count: rows.length, filled: rows.filter(r => r.filled).length };
  for (const k of ['revenue', ...RENT_COSTS.map(([key]) => key), 'costs']) t[k] = euros(rows.reduce((a, r) => a + cents(r[k]), 0));
  t.left = euros(rows.reduce((a, r) => a + (r.filled ? cents(r.left) : 0), 0));
  return t;
}

/* ---------- casas à comissão ---------- */

// Parte da HD Properties: a faturação vezes a percentagem, arredondada ao cêntimo.
export const hdShare = (revenue, percent) => euros(Math.round((cents(revenue) * (Number(percent) || 0)) / 100));

// Linhas de um mês: as casas à comissão nesse mês e as que têm valores guardados nesse mês.
// d: { list (casas à comissão), houses, months e extras (desse mês), quotes (pagos nesse mês), bookings (as reservas de
// cada casa em cada mês) }.
// A percentagem é a desse mês, se foi guardada; senão, a atual da casa. Com reservas carregadas da casa nesse mês, a
// faturação é a delas (sem IVA) e a parte da HD Properties conta sobre a faturação menos as comissões das plataformas;
// sem reservas, a faturação é a escrita à mão.
export function commissionRows(d, ym) {
  const saved = new Map(d.months.filter(m => m.ym === ym).map(m => [m.house_id, m]));
  const extras = new Map();
  for (const e of d.extras.filter(x => x.ym === ym)) extras.set(e.house_id, [...(extras.get(e.house_id) || []), e]);
  const listed = new Map(d.list.map(h => [h.house_id, h]));
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  const paid = paidByHouse(d.quotes, ym);
  const booked = bookingsByHouse(d.bookings, ym);
  const ids = new Set([...d.list.filter(h => covers(h, ym)).map(h => h.house_id), ...saved.keys(), ...extras.keys()]);
  return [...ids].map(id => {
    const h = listed.get(id) || null, row = saved.get(id) || null, ex = extras.get(id) || [];
    const percent = row?.percent ?? h?.percent ?? null;
    const bookings = houseBookings([id], booked);
    const revenue = bookings ? bookings.revenue : row?.revenue ?? null;
    const platform = bookings ? bookings.fees : null;
    return {
      id, ym, name: names.get(id) ?? 'Casa apagada', h, row, percent, revenue, platform, bookings,
      hd: hdShare(euros(cents(revenue) - cents(platform)), percent),
      cleaning: row?.cleaning ?? null, maintenance: euros(paid.get(id)?.cents || 0), quotes: paid.get(id)?.quotes || [],
      extras: ex, extrasTotal: euros(ex.reduce((a, e) => a + cents(e.amount), 0)), filled: has(revenue),
      // Despesas da casa nesse mês: limpeza, manutenção e despesas diversas.
      costs: euros(cents(row?.cleaning) + (paid.get(id)?.cents || 0) + ex.reduce((a, e) => a + cents(e.amount), 0)),
    };
  }).sort(byName);
}

export function commissionTotals(rows) {
  const t = { count: rows.length, filled: rows.filter(r => r.filled).length };
  for (const k of ['revenue', 'platform', 'hd', 'cleaning', 'maintenance', 'extrasTotal', 'costs']) t[k] = euros(rows.reduce((a, r) => a + cents(r[k]), 0));
  return t;
}

/* ---------- o ano todo ---------- */

// As linhas de cada mês, juntas por contrato ou por casa (pela ordem dos meses).
function byYear(d, months, rowsOf, keyOf) {
  const out = new Map();
  for (const ym of months) {
    for (const r of rowsOf(d, ym)) {
      const k = keyOf(r);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(r);
    }
  }
  return [...out.values()];
}

const sumOf = (list, k) => euros(list.reduce((a, r) => a + cents(r[k]), 0));
// Soma de um valor escrito à mão: vazio se não foi escrito em nenhum mês.
const sumWritten = (list, k) => (list.some(r => has(r[k])) ? sumOf(list, k) : null);

// Meses que contam e meses com a faturação escrita. filled: pelo menos um mês com faturação; complete: todos.
function yearState(ms) {
  const filled = ms.filter(r => r.filled);
  return { monthRows: ms, filledRows: filled, months: ms.length, filledMonths: filled.length, filled: filled.length > 0, complete: filled.length === ms.length };
}

// O ano (ou a parte do ano que já passou) de cada contrato: a soma dos meses, tal como aparecem na página de cada mês
// (um contrato conta nos meses em que está e nos que têm valores guardados). A faturação e a sobra só somam os meses com
// a faturação escrita, como na página de cada mês; os custos somam todos os meses.
export function rentYearRows(d, months) {
  return byYear(d, months, rentRows, r => r.c.id).map(ms => {
    const s = yearState(ms);
    const last = ms.at(-1);
    return {
      c: last.c, name: last.name, houses: last.houses, ...s,
      revenue: s.filled ? sumOf(s.filledRows, 'revenue') : null,
      rent: sumOf(ms, 'rent'), rentMissing: ms.filter(r => !has(r.rent)).length, platform: sumWritten(ms, 'platform'),
      bookingMonths: ms.filter(r => r.bookings).length,
      electricity: sumWritten(ms, 'electricity'), water: sumWritten(ms, 'water'), telecom: sumWritten(ms, 'telecom'), gas: sumWritten(ms, 'gas'),
      maintenance: sumOf(ms, 'maintenance'), quotes: ms.flatMap(r => r.quotes), cleaning: sumWritten(ms, 'cleaning'),
      costs: sumOf(ms, 'costs'), left: sumOf(s.filledRows, 'left'),
    };
  }).sort(byName);
}

// O ano de cada casa à comissão. A parte da HD Properties é a de cada mês (com a percentagem desse mês), somada.
export function commissionYearRows(d, months) {
  return byYear(d, months, commissionRows, r => r.id).map(ms => {
    const s = yearState(ms);
    const last = ms.at(-1);
    const pcts = ms.map(r => r.percent).filter(has);
    const low = pcts.length ? Math.min(...pcts) : null, high = pcts.length ? Math.max(...pcts) : null;
    return {
      id: last.id, name: last.name, h: last.h, ...s,
      revenue: s.filled ? sumOf(s.filledRows, 'revenue') : null, hd: sumOf(s.filledRows, 'hd'), platform: sumWritten(ms, 'platform'),
      bookingMonths: ms.filter(r => r.bookings).length,
      // Percentagem: a de todos os meses ou, se mudou durante o ano, a mais baixa e a mais alta.
      percent: low === high ? low : null, percentRange: low === high ? null : [low, high],
      cleaning: sumWritten(ms, 'cleaning'), maintenance: sumOf(ms, 'maintenance'), quotes: ms.flatMap(r => r.quotes),
      extras: ms.flatMap(r => r.extras), extrasTotal: sumOf(ms, 'extrasTotal'), costs: sumOf(ms, 'costs'),
    };
  }).sort(byName);
}

// Meses de todas as linhas de um ano: quantos contam, quantos têm a faturação escrita e as linhas com o ano completo.
export function yearCounts(rows) {
  return {
    months: rows.reduce((a, r) => a + r.months, 0),
    filledMonths: rows.reduce((a, r) => a + r.filledMonths, 0),
    complete: rows.filter(r => r.complete).length,
  };
}

/* ---------- folhas para o Excel (separador ";" e vírgula decimal, como as outras da aplicação) ---------- */

const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
const money = n => (has(n) ? Number(n).toFixed(2).replace('.', ',') : '');
const pct = n => (has(n) ? String(n).replace('.', ',') : '');
const sheet = lines => '\ufeff' + lines.map(l => l.map(cell).join(';')).join('\r\n');

// Com o ano todo (year: true), duas colunas a mais: os meses que contam e os meses com a faturação escrita.
const yearCols = (year, x) => (year ? [x.months, x.filledMonths] : []);
const YEAR_HEAD = ['Meses', 'Meses com faturação'];

export function rentCsv(rows, { year = false } = {}) {
  const t = rentTotals(rows);
  return sheet([
    ['Contrato', 'Casas', ...(year ? YEAR_HEAD : []), 'Faturação', ...RENT_COSTS.map(([, label]) => label), year ? 'Sobra (meses com faturação)' : 'Sobra'],
    ...rows.map(r => [r.name, r.houses.map(h => h.name).join(', '), ...yearCols(year, r), money(r.revenue), ...RENT_COSTS.map(([k]) => money(r[k])), r.filled ? money(r.left) : '']),
    ['Total', '', ...yearCols(year, year ? yearCounts(rows) : null), money(t.revenue), ...RENT_COSTS.map(([k]) => money(t[k])), t.filled ? money(t.left) : ''],
  ]);
}

// No ano, a percentagem que mudou durante o ano fica "20 a 25" e cada despesa diversa leva o mês.
const pctCell = r => (r.percentRange ? `${pct(r.percentRange[0])} a ${pct(r.percentRange[1])}` : pct(r.percent));
const extraText = (e, year) => `${e.description}${year ? ` (${shortMonth(e.ym)})` : ''}: ${money(e.amount)} €`;

export function commissionCsv(rows, { year = false } = {}) {
  const t = commissionTotals(rows);
  return sheet([
    ['Casa', ...(year ? YEAR_HEAD : []), 'Faturação', 'Comissões das plataformas', '% HD Properties', 'Parte da HD Properties', 'Limpeza', 'Manutenção',
      'Despesas diversas', 'Descrição das despesas diversas'],
    ...rows.map(r => [r.name, ...yearCols(year, r), money(r.revenue), money(r.platform), pctCell(r), r.filled ? money(r.hd) : '', money(r.cleaning),
      money(r.maintenance), r.extras.length ? money(r.extrasTotal) : '', r.extras.map(e => extraText(e, year)).join('; ')]),
    ['Total', ...yearCols(year, year ? yearCounts(rows) : null), money(t.revenue), money(t.platform), '', money(t.hd), money(t.cleaning), money(t.maintenance),
      money(t.extrasTotal), ''],
  ]);
}

/* ---------- painel: os gastos de todos os tipos ---------- */

// Tipos de gastos do painel: [chave, nome, de onde vem]. Os das casas com renda e das casas à comissão (os mesmos valores
// das páginas de cada mês), os da frota (combustível e as outras operações com custo do Histórico) e os prémios dos seguros
// das casas pagos pela HD Properties (no mês em que começa o período da apólice).
export const COST_TYPES = [
  ['rent', 'Rendas', 'Casas com renda'],
  ['platform', 'Comissões das plataformas', 'Reservas das casas com renda'],
  ['electricity', 'Luz', 'Casas com renda'],
  ['water', 'Água', 'Casas com renda'],
  ['telecom', 'Telecomunicações', 'Casas com renda'],
  ['gas', 'Gás', 'Casas com renda'],
  ['maintenance', 'Manutenção das casas', 'Orçamentos pagos'],
  ['cleaning', 'Limpeza', 'Casas com renda e à comissão'],
  ['extras', 'Despesas diversas', 'Casas à comissão'],
  ['fuel', 'Combustível', 'Frota'],
  ['fleet', 'Outras despesas da frota', 'Histórico da frota'],
  ['insurance', 'Seguros das casas', 'Prémios pagos pela HD Properties'],
];
const TYPE_KEYS = COST_TYPES.map(([k]) => k);
// Os que têm página nas Finanças (os outros abrem a página da frota ou dos seguros). As comissões das plataformas só são
// um gasto da HD Properties nas casas com renda (nas casas à comissão saem da faturação, antes da parte da HD).
export const FINANCE_TYPES = ['rent', 'platform', 'electricity', 'water', 'telecom', 'gas', 'maintenance', 'cleaning', 'extras'];
const RENT_ONLY = ['rent', 'platform', 'electricity', 'water', 'telecom', 'gas'];

// Contas de cada mês, para o painel. d (o ano todo): { houses, rent: { contracts, months, quotes }, commission: { list,
// months, extras, quotes }, fleet: [{ ym, type: 'fuel' ou 'fleet', total }], insurance: [{ ym, total }] }.
// Cada mês: as linhas das casas com renda e das casas à comissão (como nas páginas de cada mês), os totais de cada uma,
// os gastos de cada tipo e o total.
export function financeMonths(d, months) {
  const rentData = { ...d.rent, houses: d.houses }, comData = { ...d.commission, houses: d.houses };
  const other = (list, ym, type) => (list || []).filter(x => x.ym === ym && (!type || x.type === type)).reduce((a, x) => a + cents(x.total), 0);
  return months.map(ym => {
    const rent = rentRows(rentData, ym), com = commissionRows(comData, ym);
    const rt = rentTotals(rent), ct = commissionTotals(com);
    const c = {
      rent: cents(rt.rent), platform: cents(rt.platform), electricity: cents(rt.electricity), water: cents(rt.water), telecom: cents(rt.telecom), gas: cents(rt.gas),
      maintenance: cents(rt.maintenance) + cents(ct.maintenance), cleaning: cents(rt.cleaning) + cents(ct.cleaning), extras: cents(ct.extrasTotal),
      fuel: other(d.fleet, ym, 'fuel'), fleet: other(d.fleet, ym, 'fleet'), insurance: other(d.insurance, ym),
    };
    return {
      ym, rent, com, rentTotals: rt, comTotals: ct,
      types: Object.fromEntries(TYPE_KEYS.map(k => [k, euros(c[k])])),
      total: euros(TYPE_KEYS.reduce((a, k) => a + c[k], 0)),
    };
  });
}

// Resumo de um ou mais meses (o mês escolhido ou o ano): os gastos de cada tipo, do maior para o menor (com a parte de
// cada um), e o que vem das páginas das casas com renda e das casas à comissão. As linhas por preencher são os contratos
// (e as casas) com pelo menos um mês sem a faturação escrita.
export function financeSummary(list) {
  const sums = Object.fromEntries(TYPE_KEYS.map(k => [k, list.reduce((a, m) => a + cents(m.types[k]), 0)]));
  const total = TYPE_KEYS.reduce((a, k) => a + sums[k], 0);
  const types = COST_TYPES.map(([key, label, from], i) => ({ key, label, from, i, total: euros(sums[key]), share: total ? sums[key] / total : 0 }))
    .sort((a, b) => b.total - a.total || a.i - b.i);
  const rent = list.flatMap(m => m.rent), com = list.flatMap(m => m.com);
  const missing = (rows, keyOf) => new Set(rows.filter(r => !r.filled).map(keyOf)).size;
  return {
    total: euros(total), types,
    rent: {
      count: new Set(rent.map(r => r.c.id)).size, missing: missing(rent, r => r.c.id), filled: rent.some(r => r.filled),
      revenue: sumOf(rent.filter(r => r.filled), 'revenue'), left: sumOf(rent.filter(r => r.filled), 'left'),
    },
    commission: {
      count: new Set(com.map(r => r.id)).size, missing: missing(com, r => r.id), filled: com.some(r => r.filled),
      revenue: sumOf(com.filter(r => r.filled), 'revenue'), hd: sumOf(com.filter(r => r.filled), 'hd'),
    },
  };
}

// Contratos e casas à comissão com um tipo de gasto em vários meses (de financeMonths), do maior para o menor.
// [{ kind: 'rendas' ou 'comissao', id, name, houses, total, months (quantos meses com este gasto) }]
export function costItems(list, type) {
  if (!FINANCE_TYPES.includes(type)) return [];
  const out = new Map();
  const add = (kind, id, name, houses, v) => {
    if (!cents(v)) return;
    const k = `${kind}:${id}`;
    const e = out.get(k) || { kind, id, name, houses, cents: 0, months: 0 };
    e.cents += cents(v);
    e.months++;
    out.set(k, e);
  };
  for (const m of list) {
    if (type !== 'extras') for (const r of m.rent) add('rendas', r.c.id, r.name, r.houses, r[type]);
    if (!RENT_ONLY.includes(type)) for (const r of m.com) add('comissao', r.id, r.name, null, type === 'extras' ? r.extrasTotal : r[type]);
  }
  return [...out.values()].map(({ cents: c, ...e }) => ({ ...e, total: euros(c) }))
    .sort((a, b) => b.total - a.total || collator.compare(a.name, b.name));
}

/* ---------- lembretes do pagamento das rendas ---------- */

// As rendas de cada mês pagam-se até este dia (alterável em Finanças → Avisos, de 1 a 28).
export const PAY_DAY = 8;
export const parsePayDay = v => (/^\d{1,2}$/.test(String(v ?? '').trim()) && Number(v) >= 1 && Number(v) <= 28 ? Number(v) : null);
export const payDate = (ym, day = PAY_DAY) => `${ym}-${String(day).padStart(2, '0')}`;

// Lembretes que saem hoje: para o pagamento deste mês e o do mês seguinte (com muitos dias de aviso, pode ser já no mês
// anterior), nos dias de aviso antes do dia de pagamento. Depois do dia, nada. [{ ym, due, step }]
export function rentNotices(today, daysBefore, payDay = PAY_DAY) {
  const ym = today.slice(0, 7);
  return [ym, addMonths(ym, 1)].map(m => ({ ym: m, due: payDate(m, payDay), step: diffDays(payDate(m, payDay), today) }))
    .filter(n => n.step >= 0 && daysBefore.includes(n.step));
}

// "amanhã", "hoje", "daqui a 3 dias".
export const whenText = step => (step === 0 ? 'hoje' : step === 1 ? 'amanhã' : `daqui a ${step} dias`);
// Para a lista dos últimos avisos: "Rendas de janeiro de 2027 · 1 dia antes (até 08/01/2027)".
export const noticeLabel = (due, step) =>
  `Rendas de ${monthLabel(due.slice(0, 7))} · ${step === 0 ? 'no próprio dia' : `${step} ${step === 1 ? 'dia' : 'dias'} antes`} (até ${fmtDate(due)})`;
