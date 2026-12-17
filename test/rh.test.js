// Recursos Humanos (medicina do trabalho): regras das consultas, servidor inteiro numa base de dados de teste (só quem
// tem a área entra; consultas marcadas, feitas e não feitas) e avisos por email (a que horas e em que dias saem, sem repetições, e o que
// acontece quando o email falha).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import { hrReminders } from '../worker/rh/avisos.js';
import worker from '../worker/index.js';
import { todayLisbon, addDays } from '../public/js/dates.js';
import { addYears } from '../public/js/rules.js';
import { ageAt, yearly, nextDue, stateOf, buildWorkers, compareRows, dueNotice, dueNotices, noticeText, weekOf } from '../public/js/rh/regras.js';

/* ---------- regras ---------- */

const T = '2026-12-14';
const W = (id, extra = {}) => ({ id, name: `Pessoa ${id}`, birth_date: null, birth_year: null, start_date: null, status: 'ativo', next_due: null, ...extra });

test('idade: com a data de nascimento, a exata; só com o ano, a que faz nesse ano', () => {
  assert.equal(ageAt(W(1, { birth_date: '1976-05-28' }), '2026-05-27'), 49);
  assert.equal(ageAt(W(1, { birth_date: '1976-05-28' }), '2026-05-28'), 50);
  assert.equal(ageAt(W(1, { birth_year: 1976 }), '2026-01-01'), 50);
  assert.equal(ageAt(W(1), T), null);
});

test('consulta todos os anos a partir dos 50 (e para menores); de 2 em 2 anos para os outros', () => {
  // Como na lista de 2026: 50 anos ou mais fazem todos os anos; menos de 50, de 2 em 2.
  assert.equal(nextDue(W(1, { birth_year: 1976 }), { date: '2026-05-27' }).date, '2027-05-27'); // 50 anos
  assert.equal(nextDue(W(2, { birth_year: 1972 }), { date: '2026-05-27' }).date, '2027-05-27'); // 54 anos
  assert.equal(nextDue(W(3, { birth_year: 1993 }), { date: '2026-07-13' }).date, '2028-07-13'); // 33 anos
  // 49 anos na consulta: um ano depois já tem 50, por isso a seguinte é daqui a um ano.
  assert.equal(nextDue(W(4, { birth_year: 1977 }), { date: '2026-05-27' }).date, '2027-05-27');
  // 48 anos: de 2 em 2 (fará 50 na consulta seguinte, que passa a ser anual).
  assert.equal(nextDue(W(5, { birth_year: 1978 }), { date: '2026-05-27' }).date, '2028-05-27');
  // Com a data de nascimento: faz 50 a 01/06/2027, depois da data em que faria a consulta anual.
  assert.equal(yearly(W(6, { birth_date: '1977-06-01' }), '2026-05-27'), false);
  assert.equal(yearly(W(6, { birth_date: '1977-05-01' }), '2026-05-27'), true);
  // Menor de 18 na consulta: todos os anos.
  assert.equal(yearly(W(7, { birth_date: '2009-03-01' }), '2026-05-27'), true);
  // 29 de fevereiro: um ano depois é 28 de fevereiro.
  assert.equal(nextDue(W(8, { birth_year: 1960 }), { date: '2028-02-29' }).date, '2029-02-28');
});

test('próxima consulta: a indicada à mão, senão pela última, senão 15 dias depois da entrada', () => {
  const last = { date: '2026-05-27' };
  assert.deepEqual(nextDue(W(1, { birth_year: 1990, next_due: '2027-03-31' }), last), { date: '2027-03-31', why: 'indicada' });
  assert.deepEqual(nextDue(W(1, { birth_year: 1990 }), last), { date: '2028-05-27', why: 'bienal' });
  assert.deepEqual(nextDue(W(1, { birth_year: 1990, start_date: '2026-12-01' }), null), { date: '2026-12-16', why: 'admissao' });
  assert.deepEqual(nextDue(W(1, { birth_year: 1990 }), null), { date: null, why: null });
});

test('estado: em falta (sem consulta feita), em atraso, em breve (30 dias), em dia, de baixa e saiu', () => {
  const last = { date: '2025-01-01' };
  const at = (date, extra, c = { last }) => stateOf(W(1, extra), { date }, T, c);
  assert.equal(at('2026-12-13'), 'atraso');
  assert.equal(at('2026-12-14'), 'breve');
  assert.equal(at('2027-01-13'), 'breve'); // 30 dias
  assert.equal(at('2027-01-14'), 'em_dia');
  // Sem nenhuma consulta feita registada: em falta, mesmo com uma data indicada à mão ou a da admissão.
  assert.equal(at('2027-05-31', { next_due: '2027-05-31' }, {}), 'falta');
  assert.equal(at(null, {}, {}), 'falta');
  assert.equal(at('2026-12-01', { status: 'baixa' }), 'baixa');
  assert.equal(at('2026-12-01', { status: 'saiu' }), 'saiu');
});

test('estado com consulta marcada: marcada até ao dia; depois, por confirmar; conta mais do que a baixa', () => {
  const appt = { id: 9, date: '2026-12-20', status: 'marcada' };
  const at = (extra, c) => stateOf(W(1, extra), { date: '2026-12-01' }, T, { last: { date: '2025-12-01' }, ...c });
  assert.equal(at({}, { appt, pending: [] }), 'marcada');
  assert.equal(at({}, { pending: [{ ...appt, date: '2026-12-13' }] }), 'confirmar');
  assert.equal(at({ status: 'baixa' }, { appt, pending: [] }), 'marcada');
  assert.equal(at({ status: 'saiu' }, { appt, pending: [] }), 'saiu');
});

test('linhas: só as consultas feitas contam; a marcada e as que já passaram; os mais urgentes primeiro', () => {
  const workers = [W(1, { birth_year: 1990, name: 'Bruno' }), W(2, { birth_year: 1970, name: 'Ana' }), W(3, { birth_year: 1985, name: 'Carla' }),
    W(4, { birth_year: 1980, name: 'Duarte', status: 'baixa' }), W(5, { birth_year: 1980, name: 'Eva' }), W(6, { birth_year: 1980, name: 'Filipa' })];
  const exams = [
    { id: 1, worker_id: 1, date: '2024-05-27', kind: 'periodico' }, // sem estado (de antes das consultas marcadas): feita
    { id: 2, worker_id: 1, date: '2026-05-27', kind: 'periodico', status: 'feita' },
    { id: 3, worker_id: 2, date: '2025-12-01', kind: 'periodico', status: 'feita' },
    { id: 4, worker_id: 2, date: '2026-12-10', kind: 'periodico', status: 'nao_feita' }, // não conta
    { id: 5, worker_id: 5, date: '2026-12-20', time: '09:30', kind: 'periodico', status: 'marcada' },
    { id: 6, worker_id: 6, date: '2026-12-11', kind: 'periodico', status: 'marcada' },
  ];
  const rows = buildWorkers(workers, exams, T);
  const row = id => rows.find(r => r.w.id === id);
  assert.deepEqual([row(1).last.date, row(1).next.date, row(1).age, row(1).yearly, row(1).state, row(1).exams.length], ['2026-05-27', '2028-05-27', 36, false, 'em_dia', 2]);
  assert.deepEqual([row(2).last.date, row(2).next.date, row(2).left, row(2).yearly, row(2).state], ['2025-12-01', '2026-12-01', -13, true, 'atraso']);
  assert.deepEqual([row(3).last, row(3).state], [null, 'falta']);
  assert.deepEqual([row(5).appt.id, row(5).pending, row(5).state], [5, [], 'marcada']);
  assert.deepEqual([row(6).appt, row(6).pending.map(e => e.id), row(6).state], [null, [6], 'confirmar']);
  assert.deepEqual(rows.sort(compareRows).map(r => r.w.name), ['Carla', 'Ana', 'Filipa', 'Eva', 'Bruno', 'Duarte']);
});

test('avisos: 30 e 7 dias antes; depois da data, uma vez por semana; nada para quem está de baixa', () => {
  assert.equal(dueNotice('2027-01-14', T), null); // 31 dias
  assert.deepEqual(dueNotice('2027-01-13', T), { step: 30, left: 30 });
  assert.deepEqual(dueNotice('2026-12-31', T), { step: 30, left: 17 }); // se falhou no dia, sai depois (uma só vez)
  assert.deepEqual(dueNotice('2026-12-21', T), { step: 7, left: 7 });
  assert.deepEqual(dueNotice('2026-12-14', T), { step: 7, left: 0 });
  assert.deepEqual(dueNotice('2026-12-13', T), { step: -1, left: -1 });
  assert.deepEqual(dueNotice('2026-12-07', T), { step: -1, left: -7 });
  assert.deepEqual(dueNotice('2026-12-06', T), { step: -2, left: -8 });
  const done = [1, 2].map(id => ({ id, worker_id: id, date: '2025-01-01', status: 'feita' }));
  const rows = buildWorkers([W(1, { birth_year: 1990, next_due: '2026-12-20' }), W(2, { birth_year: 1990, next_due: '2026-12-20', status: 'baixa' })], done, T);
  const due = dueNotices(rows, T);
  assert.deepEqual(due.map(n => [n.r.w.id, n.kind, n.step, n.key]), [[1, 'antes', 7, '1|2026-12-20|7']]);
  assert.match(noticeText(due[0]), /até 20\/12\/2026 \(daqui a 6 dias\)/);
  assert.match(noticeText({ ...due[0], left: -3 }), /ainda não foi registada/);
});

test('avisos sem prazo: sem consulta registada, uma vez por semana; consulta marcada, nada até ao dia e depois por confirmar', () => {
  assert.deepEqual([weekOf('2026-12-14'), weekOf('2026-12-20'), weekOf('2026-12-21')], [154, 154, 155]); // de segunda a domingo
  const workers = [W(1, { birth_year: 1990 }), W(2, { birth_year: 1990 }), W(3, { birth_year: 1990 }), W(4, { birth_year: 1990, status: 'baixa' })];
  const exams = [
    { id: 1, worker_id: 2, date: '2026-12-20', status: 'marcada' }, // marcada: nada até ao dia
    { id: 2, worker_id: 3, date: '2026-12-10', status: 'marcada' }, // o dia já passou: por confirmar
    { id: 3, worker_id: 4, date: '2026-12-10', status: 'marcada' }, // de baixa: nada
  ];
  const due = dueNotices(buildWorkers(workers, exams, T), T);
  assert.deepEqual(due.map(n => [n.r.w.id, n.kind, n.step, n.key]), [[1, 'falta', 154, '1|sem-consulta|154'], [3, 'confirmar', -1, '3|marcada:2026-12-10|-1']]);
  assert.match(noticeText(due[0]), /marque-a quanto antes/);
  assert.equal(noticeText(due[1]), 'Tinha consulta marcada para 10/12/2026: confirme na aplicação se foi feita.');
  // Uma semana depois: novo aviso para confirmar; a consulta de 20/12 continua sem avisos.
  const later = dueNotices(buildWorkers(workers, exams, '2026-12-18'), '2026-12-18');
  assert.deepEqual(later.map(n => [n.r.w.id, n.step]), [[1, 154], [3, -2]]);
});

/* ---------- servidor ---------- */

const HOOK = 'https://hook.make.test/rh';
const env = { DB: fakeD1(), MAKE_WEBHOOK_URL: HOOK, MAKE_KEY: 'chave-de-teste' };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, areas = '') =>
  db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const total = await person('guilherme', 'admin', 'conformidade,frota,rh');
const admin = await person('isabel', 'admin');
const equipa = await person('alex', 'equipa');
const diana = await person('diana', 'nenhum', 'conformidade');

async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const today = todayLisbon();
const year = +today.slice(0, 4);

test('só quem tem a área Recursos Humanos entra nela', async () => {
  for (const u of [admin, equipa, diana]) {
    assert.equal((await call('GET', '/api/rh', u)).status, 403, u.username);
    assert.equal((await call('POST', '/api/rh/trabalhadores', u, { name: 'Intrusa', age: 30 })).status, 403, u.username);
    assert.equal((await call('GET', '/api/rh/definicoes', u)).status, 403, u.username);
    assert.equal((await call('POST', '/api/rh/consultas/estado', u, { ids: [1], status: 'feita' })).status, 403, u.username);
  }
  const r = await call('GET', '/api/rh', total);
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.workers, r.data.exams, r.data.today], [[], [], today]);
});

let ana, bruno, carla;

test('trabalhadores: nome e idade (ou data de nascimento) obrigatórios, sem nomes repetidos', async () => {
  assert.match((await call('POST', '/api/rh/trabalhadores', total, { age: 30 })).data.error, /nome/);
  assert.match((await call('POST', '/api/rh/trabalhadores', total, { name: 'Ana Teste' })).data.error, /data de nascimento ou a idade/);
  assert.match((await call('POST', '/api/rh/trabalhadores', total, { name: 'Ana Teste', age: 7 })).data.error, /Idade inválida/);
  assert.match((await call('POST', '/api/rh/trabalhadores', total, { name: 'Ana Teste', birth_date: addDays(today, 1) })).data.error, /nascimento inválida/);
  // Com a idade e a última consulta (de quem já trabalha na empresa).
  let r = await call('POST', '/api/rh/trabalhadores', total, { name: '  Ana   Teste ', age: 54, job: 'Limpeza', last_exam: addDays(today, -200) });
  assert.equal(r.status, 200);
  ana = r.data.id;
  assert.equal((await call('POST', '/api/rh/trabalhadores', total, { name: 'ana teste', age: 40 })).data.error, 'Já existe um trabalhador com este nome.');
  r = await call('POST', '/api/rh/trabalhadores', total, { name: 'Bruno Teste', birth_date: `${year - 30}-03-10`, next_due: addDays(today, 30) });
  bruno = r.data.id;
  r = await call('POST', '/api/rh/trabalhadores', total, { name: 'Carla Teste', age: 35, start_date: addDays(today, -3) });
  carla = r.data.id;
  // Uma consulta registada para o futuro não é aceite.
  assert.match((await call('POST', '/api/rh/trabalhadores', total, { name: 'Dina Teste', age: 35, last_exam: addDays(today, 1) })).data.error, /depois de hoje/);

  const d = (await call('GET', '/api/rh', total)).data;
  const a = d.workers.find(w => w.id === ana);
  assert.deepEqual([a.name, a.birth_date, a.birth_year, a.job, a.status], ['Ana Teste', null, year - 54, 'Limpeza', 'ativo']);
  assert.deepEqual(d.exams.map(e => [e.worker_id, e.kind]), [[ana, 'periodico']]);
  const rows = buildWorkers(d.workers, d.exams, today);
  const row = id => rows.find(x => x.w.id === id);
  assert.deepEqual([row(ana).next.date, row(ana).state], [addYears(addDays(today, -200), 1), 'em_dia']);
  // Sem nenhuma consulta feita: em falta, mesmo com a data indicada ou a da admissão.
  assert.deepEqual([row(bruno).age, row(bruno).next.why, row(bruno).state], [today.slice(5) >= '03-10' ? 30 : 29, 'indicada', 'falta']);
  assert.deepEqual([row(carla).next.date, row(carla).next.why, row(carla).state], [addDays(today, 12), 'admissao', 'falta']);
});

test('editar: a idade fica igual se não mudar; a próxima consulta tem de ser depois da última', async () => {
  const base = { name: 'Ana Teste', age: 54, job: 'Limpeza', status: 'ativo' };
  assert.equal((await call('PUT', `/api/rh/trabalhadores/${ana}`, total, { ...base, notes: 'Turno da manhã' })).status, 200);
  assert.equal((await db.getRow('hr_workers', ana)).birth_year, year - 54);
  assert.match((await call('PUT', `/api/rh/trabalhadores/${ana}`, total, { ...base, next_due: addDays(today, -300) })).data.error, /depois da última/);
  assert.match((await call('PUT', `/api/rh/trabalhadores/${carla}`, total, { ...base })).data.error, /Já existe/);
  assert.equal((await call('PUT', '/api/rh/trabalhadores/999', total, base)).status, 404);
  assert.match((await call('PUT', `/api/rh/trabalhadores/${ana}`, total, { ...base, status: 'férias' })).data.error, /situação/);
});

test('registar consultas de vários de uma vez: a próxima volta a ser calculada para quem esta é a mais recente', async () => {
  const day = addDays(today, -2);
  assert.match((await call('POST', '/api/rh/consultas', total, { date: day, worker_ids: [] })).data.error, /pelo menos um/);
  assert.match((await call('POST', '/api/rh/consultas', total, { date: addDays(today, 1), worker_ids: [ana] })).data.error, /depois de hoje/);
  assert.match((await call('POST', '/api/rh/consultas', total, { date: day, worker_ids: [ana, 999] })).data.error, /já não existe/);
  assert.match((await call('POST', '/api/rh/consultas', total, { date: day, worker_ids: [ana], next_due: day })).data.error, /depois desta/);
  const r = await call('POST', '/api/rh/consultas', total, { date: day, kind: 'periodico', worker_ids: [ana, bruno, bruno] });
  assert.deepEqual(r.data, { ok: true, count: 2 });
  assert.equal((await db.getRow('hr_workers', bruno)).next_due, null); // a data indicada à mão já foi cumprida
  // Uma consulta antiga (para o histórico) não mexe na data indicada à mão de quem já tem uma mais recente.
  await db.update('hr_workers', bruno, { next_due: addDays(today, 100) });
  await call('POST', '/api/rh/consultas', total, { date: addDays(today, -800), worker_ids: [bruno] });
  assert.equal((await db.getRow('hr_workers', bruno)).next_due, addDays(today, 100));

  const d = (await call('GET', '/api/rh', total)).data;
  const row = buildWorkers(d.workers, d.exams, today).find(x => x.w.id === ana);
  assert.deepEqual([row.exams.length, row.last.date, row.next.date], [2, day, addYears(day, 1)]);
  // Corrigir e apagar uma consulta.
  const e = d.exams.find(x => x.worker_id === ana && x.date === day);
  assert.equal((await call('PUT', `/api/rh/consultas/${e.id}`, total, { date: day, kind: 'ocasional', notes: 'Regresso' })).status, 200);
  assert.deepEqual([(await db.getRow('hr_exams', e.id)).kind, (await db.getRow('hr_exams', e.id)).notes], ['ocasional', 'Regresso']);
  assert.equal((await call('DELETE', `/api/rh/consultas/${e.id}`, total)).status, 200);
  assert.equal(await db.getRow('hr_exams', e.id), null);
});

test('uma consulta registada por engano e apagada devolve a data indicada que havia antes', async () => {
  const r = await call('POST', '/api/rh/trabalhadores', total, { name: 'Filipa Teste', age: 30, next_due: addDays(today, 150) });
  const fid = r.data.id;
  const due = async () => (await db.getRow('hr_workers', fid)).next_due;
  // Sem data indicada nesta consulta: a próxima passa a ser calculada; apagada, volta a de antes.
  await call('POST', '/api/rh/consultas', total, { date: today, worker_ids: [fid] });
  assert.equal(await due(), null);
  let e = await db.first('SELECT * FROM hr_exams WHERE worker_id = ?', fid);
  assert.deepEqual([e.next_due, e.prev_next_due], [null, addDays(today, 150)]);
  await call('DELETE', `/api/rh/consultas/${e.id}`, total);
  assert.equal(await due(), addDays(today, 150));
  // Com a data que o médico indicou: apagada a consulta, volta a de antes.
  await call('POST', '/api/rh/consultas', total, { date: today, worker_ids: [fid], next_due: addDays(today, 180) });
  assert.equal(await due(), addDays(today, 180));
  e = await db.first('SELECT * FROM hr_exams WHERE worker_id = ?', fid);
  await call('DELETE', `/api/rh/consultas/${e.id}`, total);
  assert.equal(await due(), addDays(today, 150));
  // Se a data foi mudada à mão depois da consulta, apagar a consulta não lhe mexe.
  await call('POST', '/api/rh/consultas', total, { date: today, worker_ids: [fid] });
  await call('PUT', `/api/rh/trabalhadores/${fid}`, total, { name: 'Filipa Teste', age: 30, next_due: addDays(today, 40) });
  e = await db.first('SELECT * FROM hr_exams WHERE worker_id = ?', fid);
  await call('DELETE', `/api/rh/consultas/${e.id}`, total);
  assert.equal(await due(), addDays(today, 40));
});

test('apagar um trabalhador apaga as consultas dele', async () => {
  const r = await call('POST', '/api/rh/trabalhadores', total, { name: 'Engano Teste', age: 40, last_exam: today });
  assert.equal((await call('DELETE', `/api/rh/trabalhadores/${r.data.id}`, equipa)).status, 403);
  assert.equal((await call('DELETE', `/api/rh/trabalhadores/${r.data.id}`, total)).status, 200);
  assert.equal(await db.getRow('hr_workers', r.data.id), null);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM hr_exams WHERE worker_id = ?', r.data.id)).n, 0);
});

const book = b => call('POST', '/api/rh/consultas', total, { status: 'marcada', kind: 'periodico', ...b });
const addWorker = (name, extra = {}) => db.insert('hr_workers', { name, birth_year: year - 40, status: 'ativo', ...extra });
const addExam = (worker_id, date, status, extra = {}) => db.insert('hr_exams', { worker_id, date, status, kind: 'periodico', ...extra });

test('marcar consultas: de hoje em diante, com hora e local; uma consulta marcada de cada vez', async () => {
  const g = (await call('POST', '/api/rh/trabalhadores', total, { name: 'Gil Teste', age: 41 })).data.id;
  const h = (await call('POST', '/api/rh/trabalhadores', total, { name: 'Hugo Teste', age: 58, last_exam: addDays(today, -400) })).data.id;
  const day = addDays(today, 10);
  assert.match((await book({ date: addDays(today, -1), worker_ids: [g] })).data.error, /hoje em diante/);
  assert.match((await book({ date: day, time: '25:00', worker_ids: [g] })).data.error, /Hora inválida/);
  assert.match((await book({ worker_ids: [g] })).data.error, /Indique o dia/);
  assert.match((await book({ status: 'cancelada', date: day, worker_ids: [g] })).data.error, /estado da consulta/);
  assert.deepEqual((await book({ date: day, time: '09:30', place: 'Clínica Teste', worker_ids: [g, h] })).data, { ok: true, count: 2 });
  assert.match((await book({ date: addDays(today, 12), worker_ids: [h] })).data.error, /^Hugo Teste já tem uma consulta marcada/);
  assert.match((await book({ date: addDays(today, 12), worker_ids: [g, h] })).data.error, /^Já têm consulta marcada: Gil Teste, Hugo Teste\./);

  const d = (await call('GET', '/api/rh', total)).data;
  const appt = d.exams.find(e => e.worker_id === g);
  assert.deepEqual([appt.status, appt.date, appt.time, appt.place], ['marcada', day, '09:30', 'Clínica Teste']);
  const rows = buildWorkers(d.workers, d.exams, today).filter(r => [g, h].includes(r.w.id));
  assert.deepEqual(rows.map(r => [r.w.id, r.state, r.appt.id === d.exams.find(e => e.worker_id === r.w.id && e.status === 'marcada').id]), [[g, 'marcada', true], [h, 'marcada', true]]);
  assert.deepEqual(dueNotices(rows, today), []); // com a consulta marcada, não há avisos até ao dia

  // Mudar o dia: de hoje em diante. Feita ou não feita, só depois do dia.
  assert.match((await call('PUT', `/api/rh/consultas/${appt.id}`, total, { date: addDays(today, -1) })).data.error, /hoje em diante/);
  assert.match((await call('PUT', `/api/rh/consultas/${appt.id}`, total, { status: 'nao_feita' })).data.error, /depois do dia marcado/);
  assert.match((await call('PUT', `/api/rh/consultas/${appt.id}`, total, { status: 'feita' })).data.error, /depois de hoje/);
  assert.equal((await call('PUT', `/api/rh/consultas/${appt.id}`, total, { date: addDays(today, 3), time: '' })).status, 200);
  const moved = await db.getRow('hr_exams', appt.id);
  assert.deepEqual([moved.date, moved.time, moved.place, moved.status], [addDays(today, 3), null, 'Clínica Teste', 'marcada']);
  // Desmarcar: a consulta marcada é apagada e a pessoa pode voltar a marcar.
  const other = d.exams.find(e => e.worker_id === h);
  assert.equal((await call('DELETE', `/api/rh/consultas/${other.id}`, total)).status, 200);
  assert.equal(await db.getRow('hr_exams', other.id), null);
  assert.equal((await book({ date: day, worker_ids: [h] })).status, 200);
});

test('consulta marcada que já passou: feita (com a próxima indicada e o regresso da baixa) ou não feita', async () => {
  const ines = await addWorker('Inês Teste', { next_due: addDays(today, 20) });
  await addExam(ines, addDays(today, -700), 'feita');
  const appt = await addExam(ines, addDays(today, -1), 'marcada', { place: 'Clínica Teste' });
  const worker = async () => (await db.getRow('hr_workers', ines)).next_due;
  const stateNow = async wid => { const d = (await call('GET', '/api/rh', total)).data; return buildWorkers(d.workers, d.exams, today).find(r => r.w.id === wid).state; };
  assert.equal(await stateNow(ines), 'confirmar');
  assert.match((await book({ date: addDays(today, 5), worker_ids: [ines] })).data.error, /já tem uma consulta marcada/);
  assert.match((await call('PUT', `/api/rh/consultas/${appt}`, total, { status: 'feita', next_due: addDays(today, -1) })).data.error, /depois desta/);

  // Feita, com a próxima que o médico indicou: passa a ser a data do trabalhador; a de antes fica guardada.
  assert.equal((await call('PUT', `/api/rh/consultas/${appt}`, total, { status: 'feita', next_due: addDays(today, 300) })).status, 200);
  let e = await db.getRow('hr_exams', appt);
  assert.deepEqual([e.status, e.date, e.place, e.next_due, e.prev_next_due], ['feita', addDays(today, -1), 'Clínica Teste', addDays(today, 300), addDays(today, 20)]);
  assert.deepEqual([await worker(), await stateNow(ines)], [addDays(today, 300), 'em_dia']);
  // Afinal não foi feita: deixa de contar e volta a data de antes.
  assert.equal((await call('PUT', `/api/rh/consultas/${appt}`, total, { status: 'nao_feita' })).status, 200);
  e = await db.getRow('hr_exams', appt);
  assert.deepEqual([e.status, e.next_due, e.prev_next_due], ['nao_feita', null, null]);
  assert.deepEqual([await worker(), await stateNow(ines)], [addDays(today, 20), 'breve']);
  // De novo marcada (por engano): volta a estar por confirmar, mesmo com o dia já passado.
  assert.equal((await call('PUT', `/api/rh/consultas/${appt}`, total, { status: 'marcada' })).status, 200);
  assert.equal(await stateNow(ines), 'confirmar');
  await call('PUT', `/api/rh/consultas/${appt}`, total, { status: 'nao_feita' });
  assert.equal((await book({ date: addDays(today, 5), worker_ids: [ines] })).status, 200);

  // Quem estava de baixa e fez a consulta do regresso volta a «A trabalhar».
  const jaime = await addWorker('Jaime Teste', { status: 'baixa' });
  const back = await addExam(jaime, today, 'marcada', { kind: 'ocasional' });
  assert.equal(await stateNow(jaime), 'marcada');
  assert.equal((await call('PUT', `/api/rh/consultas/${back}`, total, { status: 'feita', back: true })).status, 200);
  const j = await db.getRow('hr_workers', jaime);
  assert.deepEqual([j.status, j.next_due, (await db.getRow('hr_exams', back)).kind], ['ativo', null, 'ocasional']);
  assert.equal(await stateNow(jaime), 'em_dia');
});

test('várias consultas marcadas de uma vez: feitas no dia marcado; só as que já passaram', async () => {
  const [k, l, m] = [await addWorker('Kátia Teste'), await addWorker('Luís Teste', { next_due: addDays(today, 3) }), await addWorker('Marco Teste')];
  const ek = await addExam(k, addDays(today, -2), 'marcada'), el = await addExam(l, addDays(today, -2), 'marcada'), em = await addExam(m, addDays(today, 5), 'marcada');
  const estado = b => call('POST', '/api/rh/consultas/estado', total, b);
  assert.match((await estado({ ids: [ek, el, em], status: 'feita' })).data.error, /^A consulta de Marco Teste está marcada para/);
  assert.match((await estado({ ids: [ek], status: 'talvez' })).data.error, /estado da consulta/);
  assert.match((await estado({ ids: [], status: 'feita' })).data.error, /pelo menos uma/);
  assert.deepEqual((await estado({ ids: [ek, el], status: 'feita' })).data, { ok: true, count: 2 });
  assert.deepEqual([(await db.getRow('hr_exams', ek)).status, (await db.getRow('hr_exams', el)).status], ['feita', 'feita']);
  assert.deepEqual([(await db.getRow('hr_workers', l)).next_due, (await db.getRow('hr_exams', el)).prev_next_due], [null, addDays(today, 3)]);
  assert.match((await estado({ ids: [ek], status: 'nao_feita' })).data.error, /já mudou/);
});

test('registar uma consulta feita usa a consulta marcada (se foi marcada antes dessa data)', async () => {
  const nuno = await addWorker('Nuno Teste'), olga = await addWorker('Olga Teste');
  assert.equal((await book({ date: addDays(today, 7), time: '10:00', place: 'Clínica Teste', worker_ids: [nuno, olga] })).status, 200);
  // Nuno foi hoje, antes do dia marcado: a consulta marcada passa a feita (sem ficar outra por confirmar).
  assert.equal((await call('POST', '/api/rh/consultas', total, { date: today, worker_ids: [nuno], notes: 'Foi mais cedo' })).status, 200);
  const n = await db.all('SELECT status, date, time, place, notes FROM hr_exams WHERE worker_id = ?', nuno);
  assert.deepEqual(n, [{ status: 'feita', date: today, time: '10:00', place: 'Clínica Teste', notes: 'Foi mais cedo' }]);
  // Uma consulta antiga, para o histórico, não mexe na consulta marcada da Olga.
  assert.equal((await call('POST', '/api/rh/consultas', total, { date: addDays(today, -30), worker_ids: [olga] })).status, 200);
  const o = await db.all('SELECT status, date FROM hr_exams WHERE worker_id = ? ORDER BY date', olga);
  assert.deepEqual(o, [{ status: 'feita', date: addDays(today, -30) }, { status: 'marcada', date: addDays(today, 7) }]);
});

test('definições dos avisos: destinatários, dias de aviso e hora válidos; só muda o que vier', async () => {
  const settings = async () => (await call('GET', '/api/rh/definicoes', total)).data.settings;
  const put = async b => (await call('PUT', '/api/rh/definicoes', total, b)).data;
  const DEFAULT = { recipients: 'contabilidade@hdproperties.pt', days_before: [30, 7], send_hour: 8, last_run: null, email_configured: true };
  assert.deepEqual(await settings(), DEFAULT);
  assert.match((await put({ recipients: 'nao-e-email' })).error, /Email inválido/);
  for (const days_before of ['30, 7, cem', '120', '', '-1', '7.5']) assert.match((await put({ days_before })).error, /Os dias de aviso têm de ser números entre 0 e 90/, days_before);
  assert.match((await put({ days_before: '1,2,3,4,5,6,7,8,9,10,11' })).error, /no máximo 10 dias/);
  for (const send_hour of ['24', '', 'oito', '-1']) assert.match((await put({ send_hour })).error, /Escolha uma hora entre 0 e 23/, send_hour);
  // Com um campo errado, nada fica guardado.
  assert.match((await put({ recipients: 'rh@exemplo.pt', send_hour: '25' })).error, /hora/);
  assert.deepEqual(await settings(), DEFAULT);
  // As páginas antigas só enviavam os destinatários: os dias e a hora ficam como estavam.
  assert.equal((await put({ recipients: 'rh@exemplo.pt; outro@exemplo.pt' })).ok, true);
  assert.deepEqual(await settings(), { ...DEFAULT, recipients: 'rh@exemplo.pt, outro@exemplo.pt' });
  // "7 e 60, 7" fica 60 e 7 (sem repetidos, do maior para o menor).
  assert.deepEqual((await put({ days_before: '7 e 60, 7', send_hour: '9' })).settings, { ...DEFAULT, recipients: 'rh@exemplo.pt, outro@exemplo.pt', days_before: [60, 7], send_hour: 9 });
  assert.equal((await put({ days_before: [30, 7], send_hour: 8 })).ok, true);
  assert.deepEqual(await settings(), { ...DEFAULT, recipients: 'rh@exemplo.pt, outro@exemplo.pt' });
});

test('email de teste: exemplos com as mesmas regras dos avisos; fica nos últimos avisos, enviado ou não', async () => {
  mails.length = 0;
  assert.equal((await call('POST', '/api/rh/definicoes/teste', total)).status, 200);
  assert.deepEqual(mails.map(m => m.to), ['rh@exemplo.pt', 'outro@exemplo.pt']);
  assert.equal(mails[0].subject, '[Teste] Medicina do trabalho: 2 trabalhadores precisam de consulta · 1 consulta marcada por confirmar');
  assert.match(mails[0].html, /Não há nenhuma consulta[\s\S]*Tinha consulta marcada para[\s\S]*daqui a 30 dias/);
  assert.match(mails[0].html, /30 e 7 dias antes da data de cada consulta/);
  assert.match(mails[0].html, /Recursos Humanos → Avisos/);
  make = { status: 500, text: 'erro no cenário' };
  const r = await call('POST', '/api/rh/definicoes/teste', total);
  make = { status: 200, text: 'ok' };
  assert.equal(r.status, 400);
  assert.match(r.data.error, /^Não foi possível enviar: O Make não confirmou o envio \(500: erro no cenário\)\.$/);
  const log = (await call('GET', '/api/rh/definicoes', total)).data.log;
  assert.deepEqual(log.slice(0, 2).map(l => [l.worker_id, l.due_date, l.step, l.channel, l.status, l.detail]), [
    [0, 'teste', 0, 'email', 'erro', 'O Make não confirmou o envio (500: erro no cenário).'],
    [0, 'teste', 0, 'email', 'enviado', 'rh@exemplo.pt, outro@exemplo.pt'],
  ]);
});

/* ---------- avisos por email ---------- */

let make = { status: 200, text: 'ok' };
const mails = [];
globalThis.fetch = async (url, opts = {}) => {
  if (String(url) !== HOOK) throw new Error(`Pedido inesperado: ${url}`);
  mails.push(JSON.parse(opts.body));
  return new Response(make.text, { status: make.status });
};
const stamp = d => d.toISOString().slice(0, 19).replace('T', ' ');

// Uma verificação de hora a hora (em dezembro e janeiro, a hora de Lisboa é a UTC).
async function check(iso) {
  const now = new Date(iso);
  const last = (await db.first('SELECT COALESCE(MAX(id), 0) AS n FROM hr_log')).n;
  mails.length = 0;
  const r = await hrReminders(db, env, { now });
  await db.run('UPDATE hr_log SET sent_at = ? WHERE id > ?', stamp(now), last);
  return { r, mails: [...mails] };
}

test('avisos: um email por verificação, com todos; sem repetir; de semana a semana depois da data', async () => {
  await db.run('DELETE FROM hr_exams');
  await db.run('DELETE FROM hr_workers');
  await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'app_url', 'https://gestao.exemplo.pt/');
  const add = (name, extra) => db.insert('hr_workers', { name, birth_year: 1980, status: 'ativo', ...extra });
  const p1 = await add('Ana Teste', { next_due: '2027-01-13' }); // 30 dias depois de 14/12
  const p2 = await add('Bruno Teste', { next_due: '2026-12-21' }); // 7 dias
  for (const p of [p1, p2]) await db.insert('hr_exams', { worker_id: p, date: '2025-06-01', kind: 'periodico' }); // sem ela, estariam em falta
  await add('Carla Teste', { next_due: '2026-12-20', status: 'baixa' }); // de baixa: nada
  await add('Duarte Teste', { next_due: '2026-12-20', status: 'saiu' });
  const p5 = await add('Eva Teste', { birth_year: 1970 }); // última consulta há mais de um ano: em atraso
  await db.insert('hr_exams', { worker_id: p5, date: '2025-12-10', kind: 'periodico' });

  let c = await check('2026-12-14T07:59:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ skipped: 'antes das 8h' }, 0]);

  c = await check('2026-12-14T08:00:00Z');
  assert.deepEqual(c.r, { sent: 3, failed: 0 });
  assert.equal(c.mails.length, 2); // um por destinatário
  assert.deepEqual(c.mails.map(m => m.to), ['rh@exemplo.pt', 'outro@exemplo.pt']);
  const m = c.mails[0];
  assert.equal(m.key, 'chave-de-teste');
  assert.equal(m.subject, 'Medicina do trabalho: 3 trabalhadores precisam de consulta');
  assert.ok(m.html.indexOf('Eva Teste') < m.html.indexOf('Bruno Teste') && m.html.indexOf('Bruno Teste') < m.html.indexOf('Ana Teste'));
  assert.match(m.html, /devia ter sido feita até 10\/12\/2026/);
  assert.match(m.html, /https:\/\/gestao\.exemplo\.pt\/#rh"/);
  assert.doesNotMatch(m.html, /Carla Teste|Duarte Teste/);

  c = await check('2026-12-14T09:00:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ sent: 0 }, 0]); // já saíram hoje

  // Ana entra nos 7 dias a 06/01 (um só aviso, com o endereço dela); Eva repete uma vez por semana.
  await db.update('hr_workers', p2, { next_due: null });
  await db.insert('hr_exams', { worker_id: p2, date: '2026-12-15', kind: 'periodico' }); // a do Bruno ficou registada
  c = await check('2026-12-18T08:00:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ sent: 1, failed: 0 }, 2]); // Eva: segunda semana em atraso
  assert.match(c.mails[0].subject, /^Medicina do trabalho: Eva Teste · consulta em atraso \(10\/12\/2026\)$/);
  assert.match(c.mails[0].html, /#rh\/trabalhador-\d+"/);
  c = await check('2027-01-06T08:00:00Z');
  assert.deepEqual(c.r.sent, 2); // Ana (7 dias) e Eva (semana seguinte)
  assert.ok(c.mails[0].subject.startsWith('Medicina do trabalho: 2 trabalhadores'));
  c = await check('2027-01-06T10:00:00Z');
  assert.equal(c.mails.length, 0);
  assert.ok(p1);
});

test('avisos: um email que falha volta a ser tentado (no máximo 5 vezes em 24 horas)', async () => {
  await db.run('DELETE FROM hr_log');
  make = { status: 500, text: 'erro' };
  let c = await check('2027-01-07T08:00:00Z');
  assert.deepEqual(c.r, { sent: 0, failed: 2 });
  for (const h of ['09', '10', '11', '12']) await check(`2027-01-07T${h}:00:00Z`);
  c = await check('2027-01-07T13:00:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ sent: 0 }, 0]); // já falhou 5 vezes: espera
  make = { status: 200, text: 'ok' };
  c = await check('2027-01-08T14:00:00Z');
  assert.deepEqual(c.r, { sent: 2, failed: 0 });
  const log = await db.all(`SELECT status, COUNT(*) AS n FROM hr_log GROUP BY status ORDER BY status`);
  assert.deepEqual(log.map(l => [l.status, l.n]), [['enviado', 2], ['erro', 10]]);
});

test('avisos: sem destinatários escolhidos, vão só para contabilidade@hdproperties.pt', async () => {
  await db.run('DELETE FROM hr_log');
  await db.run(`DELETE FROM settings WHERE key = 'rh_recipients'`);
  const c = await check('2027-01-09T08:00:00Z');
  assert.deepEqual(c.r, { sent: 2, failed: 0 }); // Ana (7 dias) e Eva (em atraso)
  assert.deepEqual(c.mails.map(m => m.to), ['contabilidade@hdproperties.pt']);
});

test('avisos: sem o envio de email configurado, não sai nada nem fica registado', async () => {
  await db.run('DELETE FROM hr_log');
  const r = await hrReminders(db, { DB: env.DB }, { now: new Date('2027-01-09T08:00:00Z') });
  assert.deepEqual(r, { sent: 0, skipped: 'email por configurar' });
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM hr_log')).n, 0);
});

test('avisos: sem consulta registada, uma vez por semana; consulta marcada, nada até ao dia; depois, por confirmar', async () => {
  await db.run('DELETE FROM hr_log');
  await db.run('DELETE FROM hr_exams');
  await db.run('DELETE FROM hr_workers');
  const add = (name, extra) => db.insert('hr_workers', { name, birth_year: 1980, status: 'ativo', ...extra });
  const filipa = await add('Filipa Teste'); // sem consultas: em falta
  const gil = await add('Gil Teste');
  await db.insert('hr_exams', { worker_id: gil, date: '2025-12-01', kind: 'periodico' });
  const gilAppt = await db.insert('hr_exams', { worker_id: gil, date: '2026-12-16', time: '09:30', kind: 'periodico', status: 'marcada' });
  await add('Hugo Teste', { status: 'baixa' }); // de baixa: nada
  const ines = await add('Inês Teste');
  await db.insert('hr_exams', { worker_id: ines, date: '2026-12-30', kind: 'periodico', status: 'marcada' });

  let c = await check('2026-12-14T08:00:00Z'); // segunda-feira
  assert.deepEqual(c.r, { sent: 1, failed: 0 });
  assert.equal(c.mails[0].subject, 'Medicina do trabalho: Filipa Teste · consulta em falta (marcar já)');
  assert.match(c.mails[0].html, /Não há nenhuma consulta de medicina do trabalho registada/);
  assert.match(c.mails[0].html, new RegExp(`#rh/trabalhador-${filipa}"`));
  assert.deepEqual((await check('2026-12-16T08:00:00Z')).r, { sent: 0 }); // a do Gil é hoje: ainda nada

  c = await check('2026-12-17T08:00:00Z');
  assert.deepEqual(c.r, { sent: 1, failed: 0 });
  assert.equal(c.mails[0].subject, 'Medicina do trabalho: Gil Teste · consulta de 16/12/2026 por confirmar');
  assert.deepEqual((await check('2026-12-20T08:00:00Z')).r, { sent: 0 }); // domingo: mesma semana para os dois

  c = await check('2026-12-21T08:00:00Z'); // segunda-feira: Filipa outra vez; Gil só ao fim de uma semana
  assert.deepEqual(c.r, { sent: 1, failed: 0 });
  assert.match(c.mails[0].subject, /Filipa Teste/);
  c = await check('2026-12-24T08:00:00Z');
  assert.match(c.mails[0].subject, /Gil Teste · consulta de 16\/12\/2026 por confirmar/);

  // Feita a do Gil, deixa de haver avisos dele; a da Inês passa a estar por confirmar depois do dia.
  await db.update('hr_exams', gilAppt, { status: 'feita' });
  c = await check('2026-12-31T08:00:00Z');
  assert.deepEqual(c.r, { sent: 2, failed: 0 });
  assert.equal(c.mails[0].subject, 'Medicina do trabalho: 1 trabalhador precisa de consulta · 1 consulta marcada por confirmar');
  assert.ok(c.mails[0].html.indexOf('Filipa Teste') < c.mails[0].html.indexOf('Inês Teste'));
  assert.doesNotMatch(c.mails[0].html, /Gil Teste|Hugo Teste/);
  const log = await db.all(`SELECT w.name, l.due_date, l.step FROM hr_log l JOIN hr_workers w ON w.id = l.worker_id WHERE l.status = 'enviado' ORDER BY l.id`);
  assert.deepEqual(log.map(l => [l.name, l.due_date, l.step]), [
    ['Filipa Teste', 'sem-consulta', 154], ['Gil Teste', 'marcada:2026-12-16', -1], ['Filipa Teste', 'sem-consulta', 155],
    ['Gil Teste', 'marcada:2026-12-16', -2], ['Filipa Teste', 'sem-consulta', 156], ['Inês Teste', 'marcada:2026-12-30', -1],
  ]);
});

test('avisos: nos dias de aviso e a partir da hora escolhidos na página Avisos; fica a hora da última verificação', async () => {
  await db.run('DELETE FROM hr_log');
  await db.run('DELETE FROM hr_exams');
  await db.run('DELETE FROM hr_workers');
  const w = await db.insert('hr_workers', { name: 'Vasco Teste', birth_year: 1980, status: 'ativo', next_due: '2027-03-31' });
  await db.insert('hr_exams', { worker_id: w, date: '2025-06-01', kind: 'periodico' });
  assert.equal((await call('PUT', '/api/rh/definicoes', total, { days_before: '60, 14', send_hour: '11' })).status, 200);
  let c = await check('2027-01-30T10:00:00Z'); // 60 dias antes, mas antes das 11h
  assert.deepEqual([c.r, c.mails.length], [{ skipped: 'antes das 11h' }, 0]);
  c = await check('2027-01-30T11:00:00Z');
  assert.deepEqual(c.r, { sent: 1, failed: 0 });
  assert.equal(c.mails[0].subject, 'Medicina do trabalho: Vasco Teste · consulta até 31/03/2027 (daqui a 60 dias)');
  assert.match(c.mails[0].html, /60 e 14 dias antes da data de cada consulta/);
  assert.equal((await db.first(`SELECT value FROM settings WHERE key = 'rh_last_run'`)).value, '2027-01-30T11:00:00.000Z');
  assert.equal((await call('GET', '/api/rh/definicoes', total)).data.settings.last_run, '2027-01-30T11:00:00.000Z');
  // 30 e 7 dias antes já não são dias de aviso.
  assert.equal((await check('2027-03-01T11:00:00Z')).mails.length, 0);
  c = await check('2027-03-17T11:00:00Z');
  assert.equal(c.mails[0].subject, 'Medicina do trabalho: Vasco Teste · consulta até 31/03/2027 (daqui a 14 dias)');
  assert.equal((await check('2027-03-24T11:00:00Z')).mails.length, 0);
});
