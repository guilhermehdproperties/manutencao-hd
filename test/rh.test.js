// Recursos Humanos (medicina do trabalho): regras das consultas, servidor inteiro numa base de dados de teste (só o acesso total
// entra) e avisos por email (a que horas e em que dias saem, sem repetições, e o que acontece quando o email falha).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import { hrReminders } from '../worker/rh/avisos.js';
import worker from '../worker/index.js';
import { todayLisbon, addDays } from '../public/js/dates.js';
import { addYears } from '../public/js/rules.js';
import { ageAt, yearly, nextDue, stateOf, buildWorkers, compareRows, dueNotice, dueNotices, noticeText } from '../public/js/rh/regras.js';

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

test('estado: em atraso, em breve (30 dias), sem data, em dia, de baixa e saiu', () => {
  const at = (date, extra) => stateOf(W(1, extra), { date }, T);
  assert.equal(at('2026-12-13'), 'atraso');
  assert.equal(at('2026-12-14'), 'breve');
  assert.equal(at('2027-01-13'), 'breve'); // 30 dias
  assert.equal(at('2027-01-14'), 'em_dia');
  assert.equal(at(null), 'sem_data');
  assert.equal(at('2026-12-01', { status: 'baixa' }), 'baixa');
  assert.equal(at('2026-12-01', { status: 'saiu' }), 'saiu');
});

test('linhas: a consulta mais recente conta, e a ordem põe os mais urgentes primeiro', () => {
  const workers = [W(1, { birth_year: 1990, name: 'Bruno' }), W(2, { birth_year: 1970, name: 'Ana' }), W(3, { birth_year: 1985, name: 'Carla' }), W(4, { birth_year: 1980, name: 'Duarte', status: 'baixa' })];
  const exams = [
    { id: 1, worker_id: 1, date: '2024-05-27', kind: 'periodico' }, { id: 2, worker_id: 1, date: '2026-05-27', kind: 'periodico' },
    { id: 3, worker_id: 2, date: '2025-12-01', kind: 'periodico' },
  ];
  const rows = buildWorkers(workers, exams, T);
  const r1 = rows.find(r => r.w.id === 1);
  assert.deepEqual([r1.last.date, r1.next.date, r1.age, r1.yearly, r1.state, r1.exams.length], ['2026-05-27', '2028-05-27', 36, false, 'em_dia', 2]);
  const r2 = rows.find(r => r.w.id === 2);
  assert.deepEqual([r2.next.date, r2.left, r2.yearly, r2.state], ['2026-12-01', -13, true, 'atraso']);
  assert.deepEqual(rows.sort(compareRows).map(r => r.w.name), ['Ana', 'Carla', 'Bruno', 'Duarte']);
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
  const rows = buildWorkers([W(1, { birth_year: 1990, next_due: '2026-12-20' }), W(2, { birth_year: 1990, next_due: '2026-12-20', status: 'baixa' }), W(3, { birth_year: 1990 })], [], T);
  assert.deepEqual(dueNotices(rows, T).map(n => [n.r.w.id, n.step, n.key]), [[1, 7, '1|2026-12-20|7']]);
  assert.match(noticeText(rows[0], 6), /até 20\/12\/2026 \(daqui a 6 dias\)/);
  assert.match(noticeText(rows[0], -3), /ainda não foi registada/);
});

/* ---------- servidor ---------- */

const HOOK = 'https://hook.make.test/rh';
const env = { DB: fakeD1(), MAKE_WEBHOOK_URL: HOOK, MAKE_KEY: 'chave-de-teste' };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, full = 0, lodging = 0) =>
  db.getRow('users', await db.insert('users', { name, username: name, role, full_access: full, lodging_access: lodging }));
const total = await person('guilherme', 'admin', 1);
const admin = await person('isabel', 'admin');
const equipa = await person('alex', 'equipa');
const diana = await person('diana', 'alojamentos', 0, 1);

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

test('só o acesso total entra nos Recursos Humanos', async () => {
  for (const u of [admin, equipa, diana]) {
    assert.equal((await call('GET', '/api/rh', u)).status, 403, u.username);
    assert.equal((await call('POST', '/api/rh/trabalhadores', u, { name: 'Intrusa', age: 30 })).status, 403, u.username);
    assert.equal((await call('GET', '/api/rh/definicoes', u)).status, 403, u.username);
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
  assert.deepEqual([row(bruno).age, row(bruno).next.why, row(bruno).state], [today.slice(5) >= '03-10' ? 30 : 29, 'indicada', 'breve']);
  assert.deepEqual([row(carla).next.date, row(carla).next.why, row(carla).state], [addDays(today, 12), 'admissao', 'breve']);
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

test('definições dos avisos: destinatários válidos', async () => {
  assert.equal((await call('GET', '/api/rh/definicoes', total)).data.settings.recipients, 'contabilidade@hdproperties.pt');
  assert.match((await call('PUT', '/api/rh/definicoes', total, { recipients: 'nao-e-email' })).data.error, /Email inválido/);
  assert.equal((await call('PUT', '/api/rh/definicoes', total, { recipients: 'rh@exemplo.pt; outro@exemplo.pt' })).status, 200);
  assert.deepEqual((await call('GET', '/api/rh/definicoes', total)).data.settings, { recipients: 'rh@exemplo.pt, outro@exemplo.pt', email_configured: true });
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
