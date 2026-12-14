// Recursos Humanos (só com acesso total): trabalhadores e consultas de medicina do trabalho, e os avisos por email.
// A idade, a próxima consulta e o estado de cada trabalhador calculam-se com public/js/rh/regras.js (no browser e nos avisos).
import { json, body, bad, notFound } from '../http.js';
import { mustFull } from '../roles.js';
import { str, required, date, oneOf, id } from '../validate.js';
import { emails } from '../fleet/validate.js';
import { todayLisbon, addDays, fmtDate } from '../../public/js/dates.js';
import { addYears } from '../../public/js/rules.js';
import { KINDS, SITUATIONS, birthYearFromAge } from '../../public/js/rh/regras.js';
import { hrSettings, publicHRSettings, recentLog, noticeEmail } from './avisos.js';
import { sendMail } from '../fleet/emails.js';
import { setSetting } from '../fleet/settings.js';

const NO_ACCESS = 'Só uma conta com acesso total pode ver e alterar os Recursos Humanos.';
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

function examInput(b, today) {
  const day = date(b.date, 'data da consulta');
  if (!day) throw bad('Indique a data da consulta.');
  if (day > today) throw bad('A data da consulta não pode ser depois de hoje. Registe a consulta depois de feita.');
  return { date: day, kind: oneOf(b.kind, KINDS, 'periodico', 'tipo de consulta'), notes: str(b.notes, 500) };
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
  const full = fn => ctx => { mustFull(ctx.user, NO_ACCESS); return fn(ctx); };
  const [get, post, put, del] = ['get', 'post', 'put', 'delete'].map(m => (path, fn) => api[m](path, full(fn)));

  // Tudo o que os ecrãs precisam (são poucas dezenas de trabalhadores): os trabalhadores, incluindo quem saiu, e as consultas.
  get('/api/rh', async ({ db }) => {
    const [workers, exams] = await Promise.all([
      db.all('SELECT * FROM hr_workers ORDER BY name COLLATE NOCASE'),
      db.all('SELECT id, worker_id, date, kind, notes, created_at FROM hr_exams ORDER BY date DESC, id DESC'),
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
    const last = (await db.first('SELECT MAX(date) AS d FROM hr_exams WHERE worker_id = ?', w.id))?.d;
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

  // Consultas feitas, de um ou vários trabalhadores de uma vez (por exemplo, todos os que foram no mesmo dia).
  // Para quem esta passa a ser a consulta mais recente, a próxima volta a ser calculada (ou fica a indicada aqui);
  // a data que estava indicada fica guardada na consulta, para voltar se a consulta for apagada.
  post('/api/rh/consultas', async ({ db, req, user }) => {
    const b = await body(req);
    const today = todayLisbon();
    const exam = examInput(b, today);
    const next = date(b.next_due, 'próxima consulta');
    if (next && next <= exam.date) throw bad('A próxima consulta tem de ser depois desta.');
    const ids = [...new Set((Array.isArray(b.worker_ids) ? b.worker_ids : []).map(id))];
    if (!ids.length) throw bad('Escolha pelo menos um trabalhador.');
    if (ids.length > MAX_BATCH) throw bad('Demasiados trabalhadores de uma vez.');
    const marks = ids.map(() => '?').join(', ');
    const found = await db.all(`SELECT w.id, w.next_due, (SELECT MAX(e.date) FROM hr_exams e WHERE e.worker_id = w.id) AS last FROM hr_workers w WHERE w.id IN (${marks})`, ...ids);
    if (found.length !== ids.length) throw bad('Um dos trabalhadores já não existe. Atualize a página.');
    const when = stamp();
    await db.batch(found.flatMap(f => {
      const latest = !f.last || f.last <= exam.date;
      return [
        db.stmt('INSERT INTO hr_exams (worker_id, date, kind, notes, next_due, prev_next_due, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [f.id, exam.date, exam.kind, exam.notes, latest ? next : null, latest ? f.next_due : null, user.id]),
        ...(latest ? [db.updateStmt('hr_workers', f.id, { next_due: next, updated_at: when })] : []),
      ];
    }));
    return json({ ok: true, count: ids.length });
  });

  put('/api/rh/consultas/:id', async ({ db, req, params }) => {
    const e = await examOr404(db, params.id);
    await db.update('hr_exams', e.id, examInput(await body(req), todayLisbon()));
    return json({ ok: true });
  });

  // Apagar a consulta mais recente devolve a data indicada que o trabalhador tinha antes dela (se entretanto não mudou).
  del('/api/rh/consultas/:id', async ({ db, params }) => {
    const e = await examOr404(db, params.id);
    const w = await db.getRow('hr_workers', e.worker_id);
    const newer = (await db.first('SELECT COUNT(*) AS n FROM hr_exams WHERE worker_id = ? AND id <> ? AND date >= ?', e.worker_id, e.id, e.date)).n;
    const restore = w && !newer && (w.next_due ?? null) === (e.next_due ?? null) && (e.prev_next_due ?? null) !== (w.next_due ?? null);
    await db.batch([
      db.stmt('DELETE FROM hr_exams WHERE id = ?', [e.id]),
      ...(restore ? [db.updateStmt('hr_workers', w.id, { next_due: e.prev_next_due, updated_at: stamp() })] : []),
    ]);
    return json({ ok: true });
  });

  /* ---------- avisos ---------- */

  get('/api/rh/definicoes', async ({ db, env }) =>
    json({ settings: publicHRSettings(await hrSettings(db, env)), log: await recentLog(db) }));

  put('/api/rh/definicoes', async ({ db, req }) => {
    const b = await body(req);
    await setSetting(db, 'rh_recipients', emails(b.recipients));
    return json({ ok: true });
  });

  post('/api/rh/definicoes/teste', async ({ db, env, url }) => {
    const s = await hrSettings(db, env);
    if (!s.make_webhook_url || !s.make_key) throw bad('O envio de email ainda não está configurado (é o mesmo da frota).');
    const today = todayLisbon();
    const sample = (wid, name, left, age, yearly, lastDate) => {
      const due = addDays(today, left);
      return { r: { w: { id: wid, name }, next: { date: due }, age, yearly, last: { date: lastDate(due), kind: 'periodico' } }, left, step: left };
    };
    const mail = noticeEmail([
      sample(1, 'Trabalhador de exemplo A', 30, 52, true, due => addYears(due, -1)),
      sample(2, 'Trabalhador de exemplo B', -8, 37, false, due => addYears(due, -2)),
    ], s.app_url || url.origin);
    try { await sendMail(s, { to: s.recipients, subject: `[Teste] ${mail.subject}`, html: mail.html }); }
    catch (e) { throw bad(`Não foi possível enviar: ${e.message}`); }
    return json({ ok: true });
  });
}
