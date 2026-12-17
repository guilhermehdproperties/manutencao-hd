// Recursos Humanos (só com acesso a esta área): trabalhadores e consultas de medicina do trabalho, e os avisos por email.
// A idade, a próxima consulta e o estado de cada trabalhador calculam-se com public/js/rh/regras.js (no browser e nos avisos).
// Cada consulta está marcada (por fazer), feita ou não feita; só as feitas contam para a próxima.
import { json, body, bad, notFound } from '../http.js';
import { mustArea } from '../roles.js';
import { str, required, date, time, oneOf, id } from '../validate.js';
import { todayLisbon, addDays, fmtDate } from '../../public/js/dates.js';
import { addYears } from '../../public/js/rules.js';
import { KINDS, SITUATIONS, EXAM_STATUS, birthYearFromAge, buildWorkers, dueNotices } from '../../public/js/rh/regras.js';
import { hrSettings, publicHRSettings, recentLog, noticeEmail } from './avisos.js';
import { sendMail } from '../fleet/emails.js';
import { noticeStmts } from '../avisos.js';
import { TEST_MARK } from '../../public/js/avisos.js';

const MAX_BATCH = 90; // a D1 aceita no máximo 100 valores por consulta
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// Idade indicada (sem a data de nascimento): um número inteiro de anos.
function ageInput(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 14 || n > 100) throw bad('Idade inválida.');
  return n;
}

function workerInput(b, today) {
  const birth = date(b.birth_date, 'data de nascimento');
  if (birth && (birth > today || birth < '1900-01-01')) throw bad('Data de nascimento inválida.');
  const age = birth ? null : ageInput(b.age);
  if (!birth && age === null) throw bad('Indique a data de nascimento ou a idade.');
  const start = date(b.start_date, 'data de entrada');
  if (start && start < (birth || '1900-01-01')) throw bad('Data de entrada inválida.');
  return {
    name: required(b.name, 'o nome', 80).replace(/\s+/g, ' '),
    birth_date: birth,
    birth_year: birth ? Number(birth.slice(0, 4)) : birthYearFromAge(age, today),
    job: str(b.job, 80),
    start_date: start,
    status: oneOf(b.status, SITUATIONS, 'ativo', 'situação'),
    next_due: date(b.next_due, 'próxima consulta'),
    notes: str(b.notes, 1000),
  };
}

const GONE = 'Um dos trabalhadores já não existe. Atualize a página.';
const FUTURE_DONE = 'Uma consulta feita não pode ter data depois de hoje. Para uma consulta que ainda vai ser feita, use «Marcar consulta».';
const PAST_BOOKING = 'Só se marcam consultas de hoje em diante. Uma consulta que já foi feita regista-se como feita.';
const FUTURE_MISSED = 'Só depois do dia marcado se pode dizer que a consulta não foi feita. Para a cancelar antes, use «Desmarcar».';

// Consulta feita: a data (até hoje), o tipo e as notas.
function examInput(b, today) {
  const day = date(b.date, 'data da consulta');
  if (!day) throw bad('Indique a data da consulta.');
  if (day > today) throw bad(FUTURE_DONE);
  return { date: day, kind: oneOf(b.kind, KINDS, 'periodico', 'tipo de consulta'), notes: str(b.notes, 500) };
}

// Consulta marcada: o dia (de hoje em diante), a hora e o local (opcionais), o tipo e as notas.
function bookingInput(b, today) {
  const day = date(b.date, 'dia da consulta');
  if (!day) throw bad('Indique o dia da consulta.');
  if (day < today) throw bad(PAST_BOOKING);
  return { date: day, time: time(b.time), place: str(b.place, 80), kind: oneOf(b.kind, KINDS, 'periodico', 'tipo de consulta'), notes: str(b.notes, 500) };
}

function nextInput(b, day) {
  const next = date(b.next_due, 'próxima consulta');
  if (next && next <= day) throw bad('A próxima consulta tem de ser depois desta.');
  return next;
}

// Cada trabalhador tem no máximo uma consulta marcada de cada vez.
async function noOtherBooking(db, workerIds, exceptId = 0) {
  const taken = await db.all(`SELECT e.date, w.name FROM hr_exams e JOIN hr_workers w ON w.id = e.worker_id
    WHERE e.status = 'marcada' AND e.id <> ? AND e.worker_id IN (${workerIds.map(() => '?').join(', ')}) ORDER BY w.name COLLATE NOCASE`, exceptId, ...workerIds);
  if (taken.length === 1) throw bad(`${taken[0].name} já tem uma consulta marcada (${fmtDate(taken[0].date)}). Altere essa consulta, ou diga primeiro se foi feita.`);
  if (taken.length) throw bad(`Já têm consulta marcada: ${taken.map(t => t.name).join(', ')}. Altere essas consultas, ou diga primeiro se foram feitas.`);
}

// Data da consulta feita mais recente de um trabalhador (sem contar uma consulta).
const lastDone = async (db, wid, exceptId = 0) =>
  (await db.first(`SELECT MAX(date) AS d FROM hr_exams WHERE worker_id = ? AND status = 'feita' AND id <> ?`, wid, exceptId))?.d ?? null;

// Uma consulta feita que é a mais recente passa a contar: a próxima calcula-se a partir dela (ou fica a indicada nela, `next`)
// e a data que o trabalhador tinha indicada fica guardada na consulta (prev_next_due), para voltar se ela deixar de contar.
// Devolve os campos da consulta e, se for a mais recente, a nova data indicada do trabalhador.
function doneFields(w, last, day, next) {
  return !last || last <= day
    ? { exam: { next_due: next, prev_next_due: w.next_due ?? null }, worker: { next_due: next } }
    : { exam: { next_due: null, prev_next_due: null }, worker: null };
}

// Uma consulta feita que deixa de contar (apagada, ou afinal não feita): se era a mais recente e a data indicada não mudou
// entretanto, o trabalhador volta a ter a data indicada que tinha antes dela.
async function undoDone(db, e, w) {
  if (e.status !== 'feita' || !w) return null;
  const newer = (await db.first(`SELECT COUNT(*) AS n FROM hr_exams WHERE worker_id = ? AND id <> ? AND status = 'feita' AND date >= ?`, e.worker_id, e.id, e.date)).n;
  const restore = !newer && (w.next_due ?? null) === (e.next_due ?? null) && (e.prev_next_due ?? null) !== (w.next_due ?? null);
  return restore ? { next_due: e.prev_next_due } : null;
}

async function uniqueName(db, name, except = 0) {
  if (await db.first('SELECT id FROM hr_workers WHERE name = ? COLLATE NOCASE AND id <> ?', name, except)) {
    throw bad('Já existe um trabalhador com este nome.');
  }
}

async function workerOr404(db, wid) {
  const w = await db.getRow('hr_workers', id(wid));
  if (!w) throw notFound('Trabalhador não encontrado.');
  return w;
}

async function examOr404(db, eid) {
  const e = await db.getRow('hr_exams', id(eid));
  if (!e) throw notFound('Consulta não encontrada.');
  return e;
}

export function registerHR(api) {
  const full = fn => ctx => { mustArea(ctx.user, 'rh'); return fn(ctx); };
  const [get, post, put, del] = ['get', 'post', 'put', 'delete'].map(m => (path, fn) => api[m](path, full(fn)));

  // Tudo o que os ecrãs precisam (são poucas dezenas de trabalhadores): os trabalhadores, incluindo quem saiu, e as consultas.
  get('/api/rh', async ({ db }) => {
    const [workers, exams] = await Promise.all([
      db.all('SELECT * FROM hr_workers ORDER BY name COLLATE NOCASE'),
      db.all('SELECT id, worker_id, date, kind, status, time, place, notes, next_due, created_at FROM hr_exams ORDER BY date DESC, id DESC'),
    ]);
    return json({ today: todayLisbon(), workers, exams });
  });

  // Novo trabalhador; pode trazer logo a última consulta (por exemplo, a de quem já trabalha na empresa).
  post('/api/rh/trabalhadores', async ({ db, req, user }) => {
    const b = await body(req);
    const today = todayLisbon();
    const row = workerInput(b, today);
    const last = b.last_exam ? examInput({ date: b.last_exam, kind: b.last_kind }, today) : null;
    if (last && row.next_due && row.next_due <= last.date) throw bad('A próxima consulta tem de ser depois da última.');
    await uniqueName(db, row.name);
    const wid = await db.insert('hr_workers', { ...row, created_by: user.id });
    if (last) await db.insert('hr_exams', { worker_id: wid, ...last, created_by: user.id });
    return json({ ok: true, id: wid });
  });

  put('/api/rh/trabalhadores/:id', async ({ db, req, params }) => {
    const w = await workerOr404(db, params.id);
    const row = workerInput(await body(req), todayLisbon());
    const last = await lastDone(db, w.id);
    if (row.next_due && last && row.next_due <= last) throw bad(`A próxima consulta tem de ser depois da última (${fmtDate(last)}).`);
    await uniqueName(db, row.name, w.id);
    await db.update('hr_workers', w.id, { ...row, updated_at: stamp() });
    return json({ ok: true });
  });

  // Só para um registo feito por engano: quem sai da empresa fica guardado (situação «Saiu da empresa»).
  del('/api/rh/trabalhadores/:id', async ({ db, params }) => {
    const w = await workerOr404(db, params.id);
    await db.batch([
      db.stmt('DELETE FROM hr_exams WHERE worker_id = ?', [w.id]),
      db.stmt('DELETE FROM hr_workers WHERE id = ?', [w.id]),
    ]);
    return json({ ok: true });
  });

  // Consultas de um ou vários trabalhadores de uma vez (por exemplo, todos os que vão ou foram à clínica no mesmo dia):
  // marcadas (status 'marcada') ou feitas (por omissão). Numa consulta feita, quem tinha uma consulta marcada (feita antes
  // desta data) fica com essa consulta como feita; para quem esta passa a ser a mais recente, a próxima volta a ser calculada
  // (ou fica a indicada aqui). back: quem estava de baixa volta a «A trabalhar».
  post('/api/rh/consultas', async ({ db, req, user }) => {
    const b = await body(req);
    const today = todayLisbon();
    const status = oneOf(b.status, ['feita', 'marcada'], 'feita', 'estado da consulta');
    const ids = [...new Set((Array.isArray(b.worker_ids) ? b.worker_ids : []).map(id))];
    if (!ids.length) throw bad('Escolha pelo menos um trabalhador.');
    if (ids.length > MAX_BATCH) throw bad('Demasiados trabalhadores de uma vez.');
    const marks = ids.map(() => '?').join(', ');

    if (status === 'marcada') {
      const exam = bookingInput(b, today);
      const found = await db.all(`SELECT id FROM hr_workers WHERE id IN (${marks})`, ...ids);
      if (found.length !== ids.length) throw bad(GONE);
      await noOtherBooking(db, ids);
      await db.batch(ids.map(wid => db.stmt('INSERT INTO hr_exams (worker_id, date, time, place, kind, status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [wid, exam.date, exam.time, exam.place, exam.kind, 'marcada', exam.notes, user.id])));
      return json({ ok: true, count: ids.length });
    }

    const exam = examInput(b, today);
    const next = nextInput(b, exam.date);
    const found = await db.all(`SELECT w.id, w.status, w.next_due,
        (SELECT MAX(e.date) FROM hr_exams e WHERE e.worker_id = w.id AND e.status = 'feita') AS last,
        (SELECT e.id FROM hr_exams e WHERE e.worker_id = w.id AND e.status = 'marcada' AND substr(e.created_at, 1, 10) <= ? ORDER BY e.date LIMIT 1) AS booked
      FROM hr_workers w WHERE w.id IN (${marks})`, exam.date, ...ids);
    if (found.length !== ids.length) throw bad(GONE);
    const when = stamp();
    await db.batch(found.flatMap(f => {
      const d = doneFields(f, f.last, exam.date, next);
      const back = b.back && f.status === 'baixa';
      return [
        f.booked
          ? db.updateStmt('hr_exams', f.booked, { status: 'feita', date: exam.date, kind: exam.kind, ...(exam.notes ? { notes: exam.notes } : {}), ...d.exam })
          : db.stmt('INSERT INTO hr_exams (worker_id, date, kind, status, notes, next_due, prev_next_due, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [f.id, exam.date, exam.kind, 'feita', exam.notes, d.exam.next_due, d.exam.prev_next_due, user.id]),
        ...(d.worker || back ? [db.updateStmt('hr_workers', f.id, { ...d.worker, ...(back ? { status: 'ativo' } : {}), updated_at: when })] : []),
      ];
    }));
    return json({ ok: true, count: ids.length });
  });

  // Alterar uma consulta: o dia, a hora, o local, o tipo, as notas e o estado (marcada, feita ou não feita).
  // Os campos que não vêm no pedido ficam como estão. Ao passar a feita: next_due (indicada pelo médico) e back (voltou
  // ao trabalho), como ao registar; ao deixar de ser feita, a próxima volta a ser calculada sem ela.
  put('/api/rh/consultas/:id', async ({ db, req, params }) => {
    const e = await examOr404(db, params.id);
    const b = await body(req);
    const today = todayLisbon();
    const has = k => Object.hasOwn(b, k);
    const status = oneOf(b.status, EXAM_STATUS, e.status, 'estado da consulta');
    const day = has('date') ? date(b.date, 'data da consulta') : e.date;
    if (!day) throw bad('Indique a data da consulta.');
    if (status === 'feita' && day > today) throw bad(FUTURE_DONE);
    if (status === 'nao_feita' && day > today) throw bad(FUTURE_MISSED);
    if (status === 'marcada' && day < today && day !== e.date) throw bad(PAST_BOOKING);
    if (status === 'marcada' && e.status !== 'marcada') await noOtherBooking(db, [e.worker_id], e.id);
    const row = {
      date: day,
      kind: has('kind') ? oneOf(b.kind, KINDS, 'periodico', 'tipo de consulta') : e.kind,
      notes: has('notes') ? str(b.notes, 500) : e.notes,
      time: has('time') ? time(b.time) : e.time,
      place: has('place') ? str(b.place, 80) : e.place,
      status,
    };
    const w = await db.getRow('hr_workers', e.worker_id);
    let worker = null;
    if (e.status === 'feita' && status !== 'feita') {
      worker = await undoDone(db, e, w);
      Object.assign(row, { next_due: null, prev_next_due: null });
    } else if (e.status !== 'feita' && status === 'feita') {
      const d = doneFields(w, await lastDone(db, e.worker_id, e.id), day, nextInput(b, day));
      Object.assign(row, d.exam);
      worker = d.worker;
      if (b.back && w.status === 'baixa') worker = { ...worker, status: 'ativo' };
    }
    await db.batch([
      db.updateStmt('hr_exams', e.id, row),
      ...(worker ? [db.updateStmt('hr_workers', w.id, { ...worker, updated_at: stamp() })] : []),
    ]);
    return json({ ok: true });
  });

  // Várias consultas marcadas de uma vez passam a feitas (no dia marcado) ou a não feitas: por exemplo, todas as de um dia.
  post('/api/rh/consultas/estado', async ({ db, req }) => {
    const b = await body(req);
    const status = oneOf(b.status, ['feita', 'nao_feita'], null, 'estado da consulta');
    if (!status) throw bad('Indique se as consultas foram feitas.');
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(id))];
    if (!ids.length) throw bad('Escolha pelo menos uma consulta.');
    if (ids.length > MAX_BATCH) throw bad('Demasiadas consultas de uma vez.');
    const today = todayLisbon();
    const found = await db.all(`SELECT e.id, e.worker_id, e.date, e.status, w.name, w.next_due,
        (SELECT MAX(o.date) FROM hr_exams o WHERE o.worker_id = e.worker_id AND o.status = 'feita' AND o.id <> e.id) AS last
      FROM hr_exams e JOIN hr_workers w ON w.id = e.worker_id WHERE e.id IN (${ids.map(() => '?').join(', ')})`, ...ids);
    if (found.length !== ids.length || found.some(f => f.status !== 'marcada')) throw bad('Uma das consultas já mudou. Atualize a página.');
    const early = found.find(f => f.date > today);
    if (early) throw bad(`A consulta de ${early.name} está marcada para ${fmtDate(early.date)}: só depois desse dia se diz se foi feita.`);
    if (new Set(found.map(f => f.worker_id)).size !== found.length) throw bad('Escolha só uma consulta de cada trabalhador.');
    const when = stamp();
    await db.batch(found.flatMap(f => {
      if (status === 'nao_feita') return [db.updateStmt('hr_exams', f.id, { status })];
      const d = doneFields(f, f.last, f.date, null);
      return [
        db.updateStmt('hr_exams', f.id, { status, ...d.exam }),
        ...(d.worker ? [db.updateStmt('hr_workers', f.worker_id, { ...d.worker, updated_at: when })] : []),
      ];
    }));
    return json({ ok: true, count: ids.length });
  });

  // Apagar uma consulta (um registo feito por engano, ou desmarcar uma consulta marcada). Apagar a consulta feita mais
  // recente devolve a data indicada que o trabalhador tinha antes dela (se entretanto não mudou).
  del('/api/rh/consultas/:id', async ({ db, params }) => {
    const e = await examOr404(db, params.id);
    const w = await db.getRow('hr_workers', e.worker_id);
    const worker = await undoDone(db, e, w);
    await db.batch([
      db.stmt('DELETE FROM hr_exams WHERE id = ?', [e.id]),
      ...(worker ? [db.updateStmt('hr_workers', w.id, { ...worker, updated_at: stamp() })] : []),
    ]);
    return json({ ok: true });
  });

  /* ---------- avisos ---------- */

  get('/api/rh/definicoes', async ({ db, env }) =>
    json({ settings: publicHRSettings(await hrSettings(db, env)), log: await recentLog(db) }));

  // Só muda o que vier (as páginas antigas só enviavam os destinatários): destinatários, dias de aviso e hora.
  put('/api/rh/definicoes', async ({ db, env, req }) => {
    const stmts = noticeStmts(db, 'rh', await body(req));
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true, settings: publicHRSettings(await hrSettings(db, env)) });
  });

  // Email de teste: exemplos feitos com as mesmas regras dos avisos, com «[Teste]» no assunto. Fica nos últimos avisos.
  post('/api/rh/definicoes/teste', async ({ db, env, url }) => {
    const s = await hrSettings(db, env);
    if (!s.make_webhook_url || !s.make_key) throw bad('O envio de email ainda não está configurado (é o mesmo da frota).');
    const today = todayLisbon();
    const year = +today.slice(0, 4);
    // Exemplos com as mesmas regras dos avisos: sem consulta registada, consulta no primeiro dia de aviso (por omissão, daqui a
    // 30 dias) e consulta marcada por confirmar.
    const workers = [
      { id: 1, name: 'Trabalhador de exemplo A', birth_year: year - 52, status: 'ativo' },
      { id: 2, name: 'Trabalhador de exemplo B', birth_year: year - 37, status: 'ativo' },
      { id: 3, name: 'Trabalhador de exemplo C', birth_year: year - 45, status: 'ativo' },
    ];
    const exams = [
      { id: 1, worker_id: 2, date: addYears(addDays(today, s.days_before[0]), -2), kind: 'periodico', status: 'feita' },
      { id: 2, worker_id: 3, date: addYears(addDays(today, 200), -2), kind: 'periodico', status: 'feita' },
      { id: 3, worker_id: 3, date: addDays(today, -2), time: '09:30', kind: 'periodico', status: 'marcada' },
    ];
    const mail = noticeEmail(dueNotices(buildWorkers(workers, exams, today), today, s.days_before), s.app_url || url.origin, s.days_before);
    const log = (status, detail) => db.run('INSERT INTO hr_log (worker_id, due_date, step, channel, status, detail) VALUES (0, ?, 0, ?, ?, ?)', TEST_MARK, 'email', status, detail);
    try { await sendMail(s, { to: s.recipients, subject: `[Teste] ${mail.subject}`, html: mail.html }); }
    catch (e) {
      await log('erro', String(e.message).slice(0, 300));
      throw bad(`Não foi possível enviar: ${e.message}`);
    }
    await log('enviado', s.recipients);
    return json({ ok: true });
  });
}
