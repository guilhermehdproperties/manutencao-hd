// Finanças: as contas de cada mês das casas com renda e das casas à comissão (no browser, no servidor e nos testes).
// Os valores somam-se em cêntimos, para não aparecerem diferenças de arredondamento. Os meses escrevem-se AAAA-MM.
import { MONTHS, diffDays, addMonths, fmtDate } from '../dates.js';
import { paidValue } from '../stages.js';

export const isYm = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const monthLabel = ym => `${MONTHS[+ym.slice(5, 7) - 1]} de ${ym.slice(0, 4)}`;
export const shortMonth = ym => `${MONTHS[+ym.slice(5, 7) - 1].slice(0, 3)}/${ym.slice(2, 4)}`;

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

// Custos das casas com renda, pela ordem das colunas. A manutenção vem dos orçamentos pagos; o resto escreve-se à mão.
export const RENT_COSTS = [
  ['rent', 'Renda'], ['electricity', 'Luz'], ['water', 'Água'], ['telecom', 'Telecomunicações'], ['gas', 'Gás'],
  ['maintenance', 'Manutenção'], ['cleaning', 'Limpeza'],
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
// d: { contracts (cada um com house_ids e rents), houses, months (desse mês), quotes (pagos nesse mês) }.
// A renda é a escrita só para esse mês, se houver; senão, a do contrato. Sobra = faturação − todos os custos.
export function rentRows(d, ym) {
  const saved = new Map(d.months.filter(m => m.ym === ym).map(m => [m.contract_id, m]));
  const paid = paidByHouse(d.quotes, ym);
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  return d.contracts.filter(c => covers(c, ym) || saved.has(c.id)).map(c => {
    const row = saved.get(c.id) || null;
    const quotes = c.house_ids.flatMap(id => paid.get(id)?.quotes || []).sort((a, b) => String(a.paid_at).localeCompare(String(b.paid_at)) || a.id - b.id);
    const base = contractRent(c, ym);
    const v = {
      revenue: row?.revenue ?? null,
      rent: row?.rent ?? base.rent,
      electricity: row?.electricity ?? null, water: row?.water ?? null, telecom: row?.telecom ?? null, gas: row?.gas ?? null,
      maintenance: euros(c.house_ids.reduce((a, id) => a + (paid.get(id)?.cents || 0), 0)),
      cleaning: row?.cleaning ?? null,
    };
    const costs = RENT_COSTS.reduce((a, [k]) => a + cents(v[k]), 0);
    return {
      c, name: c.name, row, houses: housesOf(c.house_ids, names), quotes, ...v,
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
// d: { list (casas à comissão), houses, months e extras (desse mês), quotes (pagos nesse mês) }.
// A percentagem é a desse mês, se foi guardada; senão, a atual da casa.
export function commissionRows(d, ym) {
  const saved = new Map(d.months.filter(m => m.ym === ym).map(m => [m.house_id, m]));
  const extras = new Map();
  for (const e of d.extras.filter(x => x.ym === ym)) extras.set(e.house_id, [...(extras.get(e.house_id) || []), e]);
  const listed = new Map(d.list.map(h => [h.house_id, h]));
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  const paid = paidByHouse(d.quotes, ym);
  const ids = new Set([...d.list.filter(h => covers(h, ym)).map(h => h.house_id), ...saved.keys(), ...extras.keys()]);
  return [...ids].map(id => {
    const h = listed.get(id) || null, row = saved.get(id) || null, ex = extras.get(id) || [];
    const percent = row?.percent ?? h?.percent ?? null;
    const revenue = row?.revenue ?? null;
    return {
      id, name: names.get(id) ?? 'Casa apagada', h, row, percent, revenue, hd: hdShare(revenue, percent),
      cleaning: row?.cleaning ?? null, maintenance: euros(paid.get(id)?.cents || 0), quotes: paid.get(id)?.quotes || [],
      extras: ex, extrasTotal: euros(ex.reduce((a, e) => a + cents(e.amount), 0)), filled: has(revenue),
      // Despesas da casa nesse mês: limpeza, manutenção e despesas diversas.
      costs: euros(cents(row?.cleaning) + (paid.get(id)?.cents || 0) + ex.reduce((a, e) => a + cents(e.amount), 0)),
    };
  }).sort(byName);
}

export function commissionTotals(rows) {
  const t = { count: rows.length, filled: rows.filter(r => r.filled).length };
  for (const k of ['revenue', 'hd', 'cleaning', 'maintenance', 'extrasTotal', 'costs']) t[k] = euros(rows.reduce((a, r) => a + cents(r[k]), 0));
  return t;
}

/* ---------- folhas para o Excel (separador ";" e vírgula decimal, como as outras da aplicação) ---------- */

const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
const money = n => (has(n) ? Number(n).toFixed(2).replace('.', ',') : '');
const pct = n => (has(n) ? String(n).replace('.', ',') : '');
const sheet = lines => '\ufeff' + lines.map(l => l.map(cell).join(';')).join('\r\n');

export function rentCsv(rows) {
  const t = rentTotals(rows);
  return sheet([
    ['Contrato', 'Casas', 'Faturação', ...RENT_COSTS.map(([, label]) => label), 'Sobra'],
    ...rows.map(r => [r.name, r.houses.map(h => h.name).join(', '), money(r.revenue), ...RENT_COSTS.map(([k]) => money(r[k])), r.filled ? money(r.left) : '']),
    ['Total', '', money(t.revenue), ...RENT_COSTS.map(([k]) => money(t[k])), t.filled ? money(t.left) : ''],
  ]);
}

export function commissionCsv(rows) {
  const t = commissionTotals(rows);
  return sheet([
    ['Casa', 'Faturação', '% HD Properties', 'Parte da HD Properties', 'Limpeza', 'Manutenção', 'Despesas diversas', 'Descrição das despesas diversas'],
    ...rows.map(r => [r.name, money(r.revenue), pct(r.percent), r.filled ? money(r.hd) : '', money(r.cleaning), money(r.maintenance),
      r.extras.length ? money(r.extrasTotal) : '', r.extras.map(e => `${e.description}: ${money(e.amount)} €`).join('; ')]),
    ['Total', money(t.revenue), '', money(t.hd), money(t.cleaning), money(t.maintenance), money(t.extrasTotal), ''],
  ]);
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
