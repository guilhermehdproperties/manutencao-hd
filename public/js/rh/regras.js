// Recursos Humanos: medicina do trabalho. Idade de cada trabalhador, de quanto em quanto tempo faz a consulta,
// até quando tem de fazer a próxima, consultas marcadas, estado e avisos por email.
// Partilhado entre o browser e o servidor, sem base de dados, para poder ser testado à parte.
import { diffDays, addDays, fmtDate } from '../dates.js';
import { addYears } from '../rules.js';

// Consultas (exames de saúde): de admissão, periódicas e ocasionais (por exemplo, no regresso de uma baixa longa).
export const KINDS = { periodico: 'Periódica', admissao: 'De admissão', ocasional: 'Ocasional' };
// Situação de cada trabalhador. De baixa: sem avisos (a consulta faz-se no regresso). Saiu: fica guardado, sem avisos.
export const SITUATIONS = { ativo: 'A trabalhar', baixa: 'De baixa', saiu: 'Saiu da empresa' };
// Estado de cada consulta: marcada (ainda por fazer), feita, ou não feita (faltou ou não se fez no dia marcado).
// Só as feitas contam para a próxima. Cada trabalhador tem no máximo uma consulta marcada de cada vez.
export const EXAM_STATUS = { marcada: 'Marcada', feita: 'Feita', nao_feita: 'Não feita' };
export const EXAM_CLS = { marcada: 'brand', feita: 'done', nao_feita: 'mute' };

// Periodicidade (Lei n.º 102/2009, artigo 108.º): todos os anos a partir dos 50 anos e para os menores de 18;
// de 2 em 2 anos para os outros. Na consulta de admissão, até 15 dias depois da entrada na empresa.
export const YEARLY_FROM = 50;
export const ADULT_FROM = 18;
export const ADMISSION_DAYS = 15;
// Em breve: a 30 dias ou menos. Avisos por email: por omissão, 30 e 7 dias antes (os dias e a hora escolhem-se na página
// Avisos, rh_days_before) e, depois da data, uma vez por semana até a consulta ser registada.
export const SOON_DAYS = 30;
export const DAYS_BEFORE = [30, 7];
export const EVERY_DAYS = 7;
// Uma baixa de mais de 30 dias obriga a uma consulta no regresso (exame ocasional).
export const LONG_LEAVE_DAYS = 30;

// Estado de cada trabalhador, do mais urgente para o menos. Em falta: nenhuma consulta feita registada (por exemplo,
// quem não tem a data da última): é para marcar quanto antes. Por confirmar: já passou o dia de uma consulta marcada
// e ainda não se disse se foi feita.
export const STATES = {
  falta: { label: 'Em falta', cls: 'open', sub: 'sem consulta registada' },
  atraso: { label: 'Em atraso', cls: 'open', sub: 'já passou a data' },
  confirmar: { label: 'Por confirmar', cls: 'warn', sub: 'já passou o dia marcado' },
  breve: { label: 'Em breve', cls: 'warn', sub: `nos próximos ${SOON_DAYS} dias` },
  marcada: { label: 'Marcada', cls: 'brand', sub: 'com consulta marcada' },
  em_dia: { label: 'Em dia', cls: 'done', sub: 'consulta em dia' },
  baixa: { label: 'De baixa', cls: 'violet', sub: 'sem avisos' },
  saiu: { label: 'Saiu', cls: 'mute', sub: 'saiu da empresa' },
};
export const STATE_ORDER = Object.keys(STATES);
// Urgente (no painel e no filtro da lista): em falta ou em atraso.
export const URGENT = ['falta', 'atraso'];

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

export const isDone = e => (e.status || 'feita') === 'feita';

// Próxima consulta (o prazo): a data indicada à mão (a que o médico do trabalho indicou, ou no regresso de uma baixa);
// senão, a última consulta feita mais 1 ou 2 anos; sem consultas, 15 dias depois da entrada na empresa.
export function nextDue(w, last) {
  if (w.next_due) return { date: w.next_due, why: 'indicada' };
  if (last) return { date: addYears(last.date, yearly(w, last.date) ? 1 : 2), why: yearly(w, last.date) ? 'anual' : 'bienal' };
  if (w.start_date) return { date: addDays(w.start_date, ADMISSION_DAYS), why: 'admissao' };
  return { date: null, why: null };
}

// Estado de um trabalhador. `c`: a última consulta feita (last), a consulta marcada de hoje em diante (appt)
// e as marcadas cujo dia já passou (pending), como em buildWorkers. Uma consulta marcada conta mais do que a baixa
// (por exemplo, a consulta do regresso já marcada).
export function stateOf(w, next, today, c = {}) {
  if (w.status === 'saiu') return 'saiu';
  if (c.pending?.length) return 'confirmar';
  if (c.appt) return 'marcada';
  if (w.status === 'baixa') return 'baixa';
  if (!c.last || !next.date) return 'falta';
  const left = diffDays(next.date, today);
  return left < 0 ? 'atraso' : left <= SOON_DAYS ? 'breve' : 'em_dia';
}

const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id);
const byWhen = (a, b) => `${a.date} ${a.time || ''}`.localeCompare(`${b.date} ${b.time || ''}`) || a.id - b.id;

// Linhas para os ecrãs e os avisos: cada trabalhador com as suas consultas (a mais recente primeiro), a última feita,
// a marcada, a idade de hoje, a próxima consulta, os dias que faltam e o estado.
export function buildWorkers(workers, exams, today) {
  const by = new Map(workers.map(w => [w.id, []]));
  for (const e of exams) by.get(e.worker_id)?.push(e);
  return workers.map(w => {
    const list = by.get(w.id).sort(byDateDesc);
    const last = list.find(isDone) || null;
    const booked = list.filter(e => e.status === 'marcada').sort(byWhen);
    const pending = booked.filter(e => e.date < today);
    const appt = booked.find(e => e.date >= today) || null;
    const next = nextDue(w, last);
    return {
      w, exams: list, last, appt, pending, next,
      age: ageAt(w, today),
      yearly: yearly(w, last?.date || today),
      left: next.date ? diffDays(next.date, today) : null,
      state: stateOf(w, next, today, { last, appt, pending }),
    };
  });
}

// Consulta marcada que conta (por confirmar ou a próxima) e a data para ordenar: a dela, ou o prazo.
export const bookedOf = r => r.pending[0] || r.appt;
export const focusDate = r => (['confirmar', 'marcada'].includes(r.state) ? bookedOf(r).date : r.next.date);

// Ordem das listas: as mais urgentes primeiro (em falta, em atraso, por confirmar, em breve, marcadas, em dia), por data;
// depois de baixa e quem saiu.
export function compareRows(a, b) {
  const s = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (s) return s;
  const da = focusDate(a), db = focusDate(b);
  if (da !== db) return !da ? 1 : !db ? -1 : da < db ? -1 : 1;
  return a.w.name.localeCompare(b.w.name, 'pt');
}

/* ---------- textos ---------- */

const days = n => (n === 1 ? '1 dia' : `${n} dias`);

// "daqui a 30 dias", "hoje", "há 3 dias".
export const leftText = left => (left > 0 ? `daqui a ${days(left)}` : left === 0 ? 'hoje' : `há ${days(-left)}`);

export const ageText = age => (age === null || age === undefined ? 'Idade por indicar' : `${age} anos`);

const WHY = { indicada: 'data indicada', anual: 'consulta anual', bienal: 'de 2 em 2 anos', admissao: 'consulta de admissão' };
export const whyText = why => WHY[why] || '';

// Hora e local de uma consulta marcada: "às 09:30 · Clínica do Parque" (ou "").
export const whereText = e => [e.time ? `às ${e.time}` : '', e.place || ''].filter(Boolean).join(' · ');

/* ---------- avisos por email ---------- */

// Os avisos de quem não tem consulta registada contam-se por semanas (de segunda a domingo), a partir de uma segunda-feira.
const MONDAY = '2024-01-01';
export const weekOf = today => Math.floor(diffDays(today, MONDAY) / EVERY_DAYS);
// Como fica guardado no registo dos avisos (hr_log.due_date) o que não é um prazo.
export const NO_EXAM = 'sem-consulta';
export const bookedDue = day => `marcada:${day}`;

/**
 * Aviso do prazo para hoje: { step, left } ou null. `days`: os dias de aviso, do maior para o menor (por omissão 30 e 7).
 * `step` é o dia de aviso antes da data (se um dia falhar, sai no dia seguinte, sem repetir) e -1, -2, … depois da data
 * (um por semana: dias 1 a 7, 8 a 14, …).
 */
export function dueNotice(dueDate, today, days = DAYS_BEFORE) {
  const left = diffDays(dueDate, today);
  if (left >= 0) {
    const fired = days.filter(o => o >= left);
    return fired.length ? { step: Math.min(...fired), left } : null;
  }
  return { step: -Math.ceil(-left / EVERY_DAYS), left };
}

export const noticeKey = (workerId, due, step) => `${workerId}|${due}|${step}`;

/**
 * Avisos de hoje, só de quem está a trabalhar (quem está de baixa ou saiu não recebe avisos, e quem tem consulta
 * marcada também não, até ao dia marcado). `kind`:
 * - antes: nos dias de aviso antes do prazo (`days`, por omissão 30 e 7); atraso: depois do prazo, uma vez por semana;
 * - falta: sem nenhuma consulta feita registada, uma vez por semana (de segunda a domingo);
 * - confirmar: depois do dia de uma consulta marcada que ainda não foi dada como feita ou não feita, uma vez por semana.
 * `due` é o que fica no registo dos avisos; `key` junta o trabalhador, `due` e `step`, para nada se repetir.
 */
const KIND_RANK = { atraso: 0, falta: 1, confirmar: 2, antes: 3 };
export function dueNotices(rows, today, days = DAYS_BEFORE) {
  const out = [];
  const add = (r, kind, due, step, left) => out.push({ r, kind, due, step, left, key: noticeKey(r.w.id, due, step) });
  for (const r of rows) {
    if (r.w.status !== 'ativo') continue;
    if (r.state === 'confirmar') {
      const left = diffDays(r.pending[0].date, today);
      add(r, 'confirmar', bookedDue(r.pending[0].date), -Math.ceil(-left / EVERY_DAYS), left);
    } else if (r.state === 'falta') {
      add(r, 'falta', NO_EXAM, weekOf(today), null);
    } else if (r.state !== 'marcada' && r.next.date) {
      const n = dueNotice(r.next.date, today, days);
      if (n) add(r, n.left < 0 ? 'atraso' : 'antes', r.next.date, n.step, n.left);
    }
  }
  return out.sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || (a.left ?? 0) - (b.left ?? 0) || a.r.w.name.localeCompare(b.r.w.name, 'pt'));
}

// Frase de um aviso, para o email.
export function noticeText(n) {
  if (n.kind === 'falta') return 'Não há nenhuma consulta de medicina do trabalho registada: marque-a quanto antes.';
  if (n.kind === 'confirmar') return `Tinha consulta marcada para ${fmtDate(n.r.pending[0].date)}: confirme na aplicação se foi feita.`;
  const due = fmtDate(n.r.next.date);
  if (n.left > 0) return `A consulta de medicina do trabalho tem de ser feita até ${due} (daqui a ${days(n.left)}).`;
  if (n.left === 0) return `A consulta de medicina do trabalho tem de ser feita até hoje (${due}).`;
  return `A consulta de medicina do trabalho devia ter sido feita até ${due} e ainda não foi registada.`;
}
