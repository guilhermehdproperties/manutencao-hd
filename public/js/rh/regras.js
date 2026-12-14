// Recursos Humanos: medicina do trabalho. Idade de cada trabalhador, de quanto em quanto tempo faz a consulta,
// até quando tem de fazer a próxima, estado e avisos por email.
// Partilhado entre o browser e o servidor, sem base de dados, para poder ser testado à parte.
import { diffDays, addDays, fmtDate } from '../dates.js';
import { addYears } from '../rules.js';

// Consultas (exames de saúde): de admissão, periódicas e ocasionais (por exemplo, no regresso de uma baixa longa).
export const KINDS = { periodico: 'Periódica', admissao: 'De admissão', ocasional: 'Ocasional' };
// Situação de cada trabalhador. De baixa: sem avisos (a consulta faz-se no regresso). Saiu: fica guardado, sem avisos.
export const SITUATIONS = { ativo: 'A trabalhar', baixa: 'De baixa', saiu: 'Saiu da empresa' };

// Periodicidade (Lei n.º 102/2009, artigo 108.º): todos os anos a partir dos 50 anos e para os menores de 18;
// de 2 em 2 anos para os outros. Na consulta de admissão, até 15 dias depois da entrada na empresa.
export const YEARLY_FROM = 50;
export const ADULT_FROM = 18;
export const ADMISSION_DAYS = 15;
// Em breve: a 30 dias ou menos. Avisos por email 30 e 7 dias antes e, depois da data, uma vez por semana
// até a consulta ser registada.
export const SOON_DAYS = 30;
export const DAYS_BEFORE = [30, 7];
export const EVERY_DAYS = 7;
// Uma baixa de mais de 30 dias obriga a uma consulta no regresso (exame ocasional).
export const LONG_LEAVE_DAYS = 30;

export const STATES = {
  atraso: { label: 'Em atraso', cls: 'open' },
  breve: { label: 'Em breve', cls: 'warn' },
  sem_data: { label: 'Sem data', cls: 'none' },
  em_dia: { label: 'Em dia', cls: 'done' },
  baixa: { label: 'De baixa', cls: 'violet' },
  saiu: { label: 'Saiu', cls: 'mute' },
};
export const STATE_ORDER = ['atraso', 'breve', 'sem_data', 'em_dia', 'baixa', 'saiu'];

/* ---------- idade e periodicidade ---------- */

// Idade num dia. Com a data de nascimento, a exata; só com o ano (por exemplo, o que vem da idade indicada),
// a idade que faz nesse ano (assim, a consulta passa a ser anual no ano em que faz 50 anos).
export function ageAt(w, day) {
  if (w.birth_date) {
    const years = +day.slice(0, 4) - +w.birth_date.slice(0, 4);
    return day.slice(5) >= w.birth_date.slice(5) ? years : years - 1;
  }
  return w.birth_year ? +day.slice(0, 4) - w.birth_year : null;
}

// Ano de nascimento a partir da idade indicada (num dia: hoje).
export const birthYearFromAge = (age, today) => +today.slice(0, 4) - age;

// Todos os anos se, um ano depois da consulta, já tiver 50 anos ou mais, ou se na consulta ainda for menor;
// senão, de 2 em 2 anos. Sem idade conhecida, de 2 em 2 anos.
export function yearly(w, from) {
  const later = ageAt(w, addYears(from, 1));
  return later !== null && (later >= YEARLY_FROM || ageAt(w, from) < ADULT_FROM);
}

export const periodText = (w, from) => (yearly(w, from) ? 'Todos os anos' : 'De 2 em 2 anos');

/* ---------- próxima consulta e estado ---------- */

// Próxima consulta: a data indicada à mão (a que o médico do trabalho marcou, ou no regresso de uma baixa);
// senão, a última consulta mais 1 ou 2 anos; sem consultas, 15 dias depois da entrada na empresa.
export function nextDue(w, last) {
  if (w.next_due) return { date: w.next_due, why: 'indicada' };
  if (last) return { date: addYears(last.date, yearly(w, last.date) ? 1 : 2), why: yearly(w, last.date) ? 'anual' : 'bienal' };
  if (w.start_date) return { date: addDays(w.start_date, ADMISSION_DAYS), why: 'admissao' };
  return { date: null, why: null };
}

export function stateOf(w, next, today) {
  if (w.status === 'saiu') return 'saiu';
  if (w.status === 'baixa') return 'baixa';
  if (!next.date) return 'sem_data';
  const left = diffDays(next.date, today);
  return left < 0 ? 'atraso' : left <= SOON_DAYS ? 'breve' : 'em_dia';
}

const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id);

// Linhas para os ecrãs e os avisos: cada trabalhador com as suas consultas (a mais recente primeiro),
// a idade de hoje, a próxima consulta, os dias que faltam e o estado.
export function buildWorkers(workers, exams, today) {
  const by = new Map(workers.map(w => [w.id, []]));
  for (const e of exams) by.get(e.worker_id)?.push(e);
  return workers.map(w => {
    const list = by.get(w.id).sort(byDateDesc);
    const last = list[0] || null;
    const next = nextDue(w, last);
    return {
      w, exams: list, last, next,
      age: ageAt(w, today),
      yearly: yearly(w, last?.date || today),
      left: next.date ? diffDays(next.date, today) : null,
      state: stateOf(w, next, today),
    };
  });
}

// Ordem das listas: as mais urgentes primeiro (em atraso, em breve, sem data, em dia), por data; depois de baixa e quem saiu.
export function compareRows(a, b) {
  const s = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (s) return s;
  if (a.next.date !== b.next.date) return !a.next.date ? 1 : !b.next.date ? -1 : a.next.date < b.next.date ? -1 : 1;
  return a.w.name.localeCompare(b.w.name, 'pt');
}

/* ---------- textos ---------- */

const days = n => (n === 1 ? '1 dia' : `${n} dias`);

// "daqui a 30 dias", "hoje", "há 3 dias".
export const leftText = left => (left > 0 ? `daqui a ${days(left)}` : left === 0 ? 'hoje' : `há ${days(-left)}`);

export const ageText = age => (age === null || age === undefined ? 'Idade por indicar' : `${age} anos`);

const WHY = { indicada: 'data indicada', anual: 'consulta anual', bienal: 'de 2 em 2 anos', admissao: 'consulta de admissão' };
export const whyText = why => WHY[why] || '';

/* ---------- avisos por email ---------- */

/**
 * Aviso de um trabalhador para hoje: { step, left } ou null. `step` é 30 ou 7 antes da data (se um dia falhar,
 * sai no dia seguinte, sem repetir) e -1, -2, … depois da data (um por semana: dias 1 a 7, 8 a 14, …).
 */
export function dueNotice(dueDate, today) {
  const left = diffDays(dueDate, today);
  if (left >= 0) {
    const fired = DAYS_BEFORE.filter(o => o >= left);
    return fired.length ? { step: Math.min(...fired), left } : null;
  }
  return { step: -Math.ceil(-left / EVERY_DAYS), left };
}

export const noticeKey = (workerId, dueDate, step) => `${workerId}|${dueDate}|${step}`;

// Avisos de hoje: só de quem está a trabalhar e tem data (quem está de baixa ou saiu não recebe avisos).
export function dueNotices(rows, today) {
  const out = [];
  for (const r of rows) {
    if (r.w.status !== 'ativo' || !r.next.date) continue;
    const n = dueNotice(r.next.date, today);
    if (n) out.push({ r, ...n, key: noticeKey(r.w.id, r.next.date, n.step) });
  }
  return out.sort((a, b) => a.left - b.left || a.r.w.name.localeCompare(b.r.w.name, 'pt'));
}

// Frase de um aviso, para o email.
export function noticeText(r, left) {
  const due = fmtDate(r.next.date);
  if (left > 0) return `A consulta de medicina do trabalho tem de ser feita até ${due} (daqui a ${days(left)}).`;
  if (left === 0) return `A consulta de medicina do trabalho tem de ser feita até hoje (${due}).`;
  return `A consulta de medicina do trabalho devia ter sido feita até ${due} e ainda não foi registada.`;
}
