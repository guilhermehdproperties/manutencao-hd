// Seguros AL: tipos, estado de cada apólice, seguro obrigatório de cada casa, avisos e custos por ano.
// Partilhado entre o browser e o servidor, sem base de dados, para poder ser testado à parte.
import { diffDays, addDays, fmtDate } from '../dates.js';
import { addYears } from '../rules.js';

export const TYPES = { multirriscos: 'Multirriscos com RC', outro: 'Outro seguro' };
export const MANDATORY = 'multirriscos'; // obrigatório no alojamento local (inclui a responsabilidade civil)
export const PAYERS = { hd: 'HD Properties', proprietario: 'Proprietário' };
export const FREQS = { anual: 'Anual', semestral: 'Semestral', trimestral: 'Trimestral', mensal: 'Mensal' };
export const METHODS = { debito: 'Débito direto', transferencia: 'Transferência', multibanco: 'Multibanco' };
export const FILE_KINDS = { apolice: 'Apólice', condicoes: 'Condições', recibo: 'Recibo', outro: 'Outro documento' };

// Avisos: por omissão, 15 e 3 dias antes do fim (os dias e a hora escolhem-se na página Avisos, seguros_days_before);
// depois do fim, uma vez por semana até a renovação ser registada. «Acaba em breve»: a 15 dias ou menos do fim.
export const DAYS_BEFORE = [15, 3];
export const EVERY_DAYS = 7;
export const SOON_DAYS = 15;

export const STATES = {
  em_vigor: 'Em vigor', a_renovar: 'Acaba em breve', por_registar: 'Renovação por registar', expirada: 'Expirada',
  futura: 'Ainda não começou', substituida: 'Substituída', terminada: 'Terminada',
};

// Nome curto do seguro: "Multirriscos com RC" ou o que foi escrito em "Outro seguro".
export const policyName = p => p.type === 'outro' ? (p.type_other || TYPES.outro) : TYPES.multirriscos;

// A seguradora pode ficar por indicar (por exemplo, nas apólices vindas do Excel de conformidade).
export const insurerName = p => String(p.insurer ?? '').trim() || 'Seguradora por indicar';

// Seguradoras: o mesmo nome escrito de outra forma («tranquilidade», «TRANQUILIDADE ») é a mesma seguradora.
export const cleanInsurer = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export const insurerKey = s => cleanInsurer(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Seguradoras das apólices, da que tem mais para a que tem menos, cada uma com a grafia mais usada e o número de apólices.
export function insurersOf(policies) {
  const by = new Map();
  for (const p of policies) {
    const name = cleanInsurer(p.insurer), k = insurerKey(name);
    if (!k) continue;
    const e = by.get(k) || { n: 0, spellings: new Map() };
    e.n++;
    e.spellings.set(name, (e.spellings.get(name) || 0) + 1);
    by.set(k, e);
  }
  return [...by.values()]
    .map(e => ({ name: [...e.spellings].sort((a, b) => b[1] - a[1])[0][0], n: e.n }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'pt'));
}

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const sameKind = (p, q) => p.type === q.type && (p.type !== 'outro' || same(p.type_other, q.type_other));

// Apólices ativas que já têm sucessora: outra ativa, da mesma casa e do mesmo seguro, que acaba depois.
// Uma apólice substituída deixa de dar avisos (a casa continua coberta pela outra).
export function replacedIds(policies) {
  const out = new Set();
  for (const p of policies) {
    if (p.status !== 'ativa') continue;
    if (policies.some(q => q.id !== p.id && q.status === 'ativa' && q.house_id === p.house_id && sameKind(p, q) && q.end_date > p.end_date)) out.add(p.id);
  }
  return out;
}

// Estado de uma apólice hoje.
export function policyState(p, today, replaced = false) {
  if (p.status !== 'ativa') return 'terminada';
  if (replaced) return 'substituida';
  if (p.start_date > today) return 'futura';
  const left = diffDays(p.end_date, today);
  if (left < 0) return p.auto_renew ? 'por_registar' : 'expirada';
  return left <= SOON_DAYS ? 'a_renovar' : 'em_vigor';
}

/**
 * Seguro obrigatório (multirriscos com RC) de uma casa hoje:
 * ok; a_renovar (acaba daqui a 15 dias ou menos); por_registar (passou o fim de uma apólice que se renova sozinha,
 * falta registar a renovação); sem (nenhuma apólice cobre hoje). `policy` é a apólice que acaba mais tarde.
 */
export function houseCover(houseId, policies, today) {
  const mine = policies.filter(p => p.house_id === houseId && p.type === MANDATORY && p.status === 'ativa');
  if (!mine.length) return { status: 'sem', policy: null, left: null };
  const policy = mine.reduce((a, b) => (b.end_date > a.end_date ? b : a));
  const left = diffDays(policy.end_date, today);
  if (left < 0) return { status: policy.auto_renew ? 'por_registar' : 'sem', policy, left };
  if (!mine.some(p => p.start_date <= today && today <= p.end_date)) return { status: 'sem', policy, left };
  return { status: left <= SOON_DAYS ? 'a_renovar' : 'ok', policy, left };
}

/**
 * Aviso de uma apólice para hoje: { step, left } ou null. `days`: os dias de aviso, do maior para o menor (por omissão
 * 15 e 3). `step` é o dia de aviso antes do fim (se um dia falhar, sai no dia seguinte, sem repetir) e -1, -2, … depois
 * do fim (um por semana: dias 1 a 7, 8 a 14, …).
 */
export function dueNotice(p, today, days = DAYS_BEFORE) {
  const left = diffDays(p.end_date, today);
  if (left >= 0) {
    const fired = days.filter(o => o >= left);
    return fired.length ? { step: Math.min(...fired), left } : null;
  }
  return { step: -Math.ceil(-left / EVERY_DAYS), left };
}

export const noticeKey = (policyId, endDate, step) => `${policyId}|${endDate}|${step}`;

// Avisos de hoje: apólices ativas, já começadas e sem sucessora; as mais urgentes primeiro.
export function dueNotices(policies, today, days = DAYS_BEFORE) {
  const replaced = replacedIds(policies);
  const out = [];
  for (const p of policies) {
    if (p.status !== 'ativa' || replaced.has(p.id) || p.start_date > today) continue;
    const n = dueNotice(p, today, days);
    if (n) out.push({ p, ...n, key: noticeKey(p.id, p.end_date, n.step) });
  }
  return out.sort((a, b) => a.left - b.left);
}

const days = n => (n === 1 ? '1 dia' : `${n} dias`);
const kind = p => (p.type === 'outro' ? `seguro «${p.type_other || 'outro'}»` : 'seguro multirriscos');

// Frase de um aviso, para o email e para o telemóvel. `house` é o nome da casa.
export function noticeText(p, left, house) {
  const end = fmtDate(p.end_date);
  if (left > 0) return p.auto_renew
    ? `${house}: o ${kind(p)} renova-se daqui a ${days(left)} (${end}). Confirme o novo prémio e registe a renovação.`
    : `${house}: o ${kind(p)} acaba daqui a ${days(left)} (${end}). É preciso renová-lo.`;
  if (left === 0) return p.auto_renew
    ? `${house}: o ${kind(p)} renova-se hoje (${end}). Confirme o novo prémio e registe a renovação.`
    : `${house}: o ${kind(p)} acaba hoje (${end}). É preciso renová-lo.`;
  return p.auto_renew
    ? `${house}: a renovação do ${kind(p)} (${end}) ainda não foi registada.`
    : `${house}: o ${kind(p)} acabou a ${end} e ainda não foi renovado.`;
}

// Período seguinte (renovação): começa no dia a seguir ao fim e dura um ano.
export function nextPeriod(p) {
  const start = addDays(p.end_date, 1);
  return { start_date: start, end_date: addDays(addYears(start, 1), -1) };
}

/**
 * Custos por ano: o prémio anual de cada período conta no ano em que o período começa.
 * `periods`: [{ start_date, premium, payer }] — os períodos atuais das apólices e os das renovações registadas.
 */
export function costsByYear(periods) {
  const years = new Map();
  for (const p of periods) {
    if (p.premium == null || !p.start_date) continue;
    const year = Number(p.start_date.slice(0, 4));
    const row = years.get(year) || { year, hd: 0, proprietario: 0, total: 0, count: 0 };
    const cents = Math.round(p.premium * 100);
    row[p.payer === 'proprietario' ? 'proprietario' : 'hd'] += cents;
    row.total += cents;
    row.count++;
    years.set(year, row);
  }
  return [...years.values()]
    .map(r => ({ ...r, hd: r.hd / 100, proprietario: r.proprietario / 100, total: r.total / 100 }))
    .sort((a, b) => b.year - a.year);
}

// Todos os períodos (atuais e renovações), com a casa, para os custos.
export const allPeriods = (policies, renewals) => {
  const house = new Map(policies.map(p => [p.id, p.house_id]));
  return [
    ...policies.map(p => ({ policy_id: p.id, house_id: p.house_id, start_date: p.start_date, end_date: p.end_date, premium: p.premium, payer: p.payer })),
    ...renewals.map(r => ({ ...r, house_id: house.get(r.policy_id) })),
  ];
};
