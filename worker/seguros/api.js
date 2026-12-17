// Seguros AL (só com acesso à Conformidade e seguros): apólices de cada casa, renovações, documentos e definições dos avisos.
// O estado de cada casa e os custos por ano calculam-se no browser, com public/js/seguros/regras.js.
import { json, body, bad, notFound } from '../http.js';
import { mustArea } from '../roles.js';
import { str, required, num, date, oneOf, id } from '../validate.js';
import { todayLisbon, addDays } from '../../public/js/dates.js';
import { TYPES, PAYERS, FREQS, METHODS, FILE_KINDS, insurersOf, insurerKey, cleanInsurer } from '../../public/js/seguros/regras.js';
import { insuranceSettings, publicInsuranceSettings, recentLog, noticeEmail } from './avisos.js';
import { sendMail } from '../fleet/emails.js';
import { noticeStmts } from '../avisos.js';
import { TEST_MARK } from '../../public/js/avisos.js';

const MAX_FILE = 20 * 1024 * 1024;
const ALLOWED = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf|text\/plain|application\/msword|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

function optEmail(v) {
  const s = str(v, 120);
  if (s && !EMAIL.test(s)) throw bad(`Email inválido: ${s}`);
  return s;
}

function period(b, what = 'da apólice') {
  const start = date(b.start_date, 'início'), end = date(b.end_date, 'fim');
  if (!start || !end) throw bad(`Indique o início e o fim do período ${what}.`);
  if (end < start) throw bad('O fim tem de ser depois do início.');
  return { start_date: start, end_date: end };
}

function policyInput(b) {
  const type = oneOf(b.type, TYPES, 'multirriscos', 'tipo de seguro');
  return {
    type,
    type_other: type === 'outro' ? required(b.type_other, 'que seguro é', 80) : null,
    insurer: str(b.insurer, 80) || '', // pode ficar por indicar (por exemplo, nas apólices vindas do Excel)
    policy_number: str(b.policy_number, 60),
    broker_name: str(b.broker_name, 80),
    broker_phone: str(b.broker_phone, 40),
    broker_email: optEmail(b.broker_email),
    payer: oneOf(b.payer, PAYERS, 'hd', 'quem paga'),
    ...period(b),
    auto_renew: b.auto_renew === false || b.auto_renew === 0 || b.auto_renew === '0' ? 0 : 1,
    capital_rc: num(b.capital_rc, { label: 'capital de responsabilidade civil' }),
    capital_building: num(b.capital_building, { label: 'capital do edifício' }),
    capital_contents: num(b.capital_contents, { label: 'capital do recheio' }),
    premium: num(b.premium, { max: 1e7, label: 'prémio anual' }),
    pay_freq: oneOf(b.pay_freq, FREQS, null, 'pagamento'),
    pay_method: oneOf(b.pay_method, METHODS, null, 'forma de pagamento'),
    assistance_phone: str(b.assistance_phone, 40),
    notes: str(b.notes, 2000),
  };
}

// Seguradora escrita como a que já existe nas apólices («tranquilidade» fica «Tranquilidade»), para as listas e o filtro.
async function withInsurer(db, row) {
  if (!row.insurer) return row;
  const known = insurersOf(await db.all(`SELECT insurer FROM insurance_policies WHERE TRIM(insurer) <> ''`));
  return { ...row, insurer: known.find(i => insurerKey(i.name) === insurerKey(row.insurer))?.name ?? cleanInsurer(row.insurer) };
}

async function policyOr404(db, pid) {
  const p = await db.getRow('insurance_policies', id(pid));
  if (!p) throw notFound('Apólice não encontrada.');
  return p;
}

async function houseOf(db, hid) {
  if (hid === undefined || hid === null || hid === '') throw bad('Escolha a casa.');
  const h = await db.getRow('houses', id(hid));
  if (!h) throw bad('Escolha a casa.');
  return h;
}

export function registerInsurance(api) {
  const full = fn => ctx => { mustArea(ctx.user, 'conformidade'); return fn(ctx); };
  const [get, post, put, del] = ['get', 'post', 'put', 'delete'].map(m => (path, fn) => api[m](path, full(fn)));

  // As casas, as apólices e as renovações para as páginas vêm de /api/alojamentos (worker/alojamentos/api.js).

  // Definições (antes de /api/seguros/:id, que também apanharia este endereço).
  get('/api/seguros/definicoes', async ({ db, env }) =>
    json({ settings: publicInsuranceSettings(await insuranceSettings(db, env)), log: await recentLog(db) }));

  // Só muda o que vier (as páginas antigas só enviavam os destinatários): destinatários, dias de aviso e hora.
  put('/api/seguros/definicoes', async ({ db, env, req }) => {
    const stmts = noticeStmts(db, 'seguros', await body(req));
    if (stmts.length) await db.batch(stmts);
    return json({ ok: true, settings: publicInsuranceSettings(await insuranceSettings(db, env)) });
  });

  // Email de teste: exemplos feitos com as mesmas regras dos avisos, com «[Teste]» no assunto. Fica nos últimos avisos.
  post('/api/seguros/definicoes/teste', async ({ db, env, url }) => {
    const s = await insuranceSettings(db, env);
    if (!s.make_webhook_url || !s.make_key) throw bad('O envio de email ainda não está configurado. É o mesmo da frota: fica pronto quando os dados da frota forem trazidos.');
    const today = todayLisbon();
    const last = s.days_before[s.days_before.length - 1];
    const sample = (pid, house, left, extra) => ({ p: { id: pid, house_name: house, type: 'multirriscos', insurer: 'Seguradora', policy_number: '000000', end_date: addDays(today, left), auto_renew: 1, ...extra }, left, step: left });
    const mail = noticeEmail([sample(1, 'Casa de exemplo A', last), sample(2, 'Casa de exemplo B', -8, { auto_renew: 0 })], s.app_url || url.origin, s.days_before);
    const log = (status, detail) => db.run('INSERT INTO insurance_log (policy_id, end_date, step, channel, status, detail) VALUES (0, ?, 0, ?, ?, ?)', TEST_MARK, 'email', status, detail);
    try { await sendMail(s, { to: s.recipients, subject: `[Teste] ${mail.subject}`, html: mail.html }); }
    catch (e) {
      await log('erro', String(e.message).slice(0, 300));
      throw bad(`Não foi possível enviar: ${e.message}`);
    }
    await log('enviado', s.recipients);
    return json({ ok: true });
  });

  get('/api/seguros/:id', async ({ db, params }) => {
    const p = await policyOr404(db, params.id);
    const [house, renewals, files, log] = await Promise.all([
      db.first('SELECT id, name, zone, active FROM houses WHERE id = ?', p.house_id),
      db.all('SELECT * FROM insurance_renewals WHERE policy_id = ? ORDER BY start_date DESC', p.id),
      db.all('SELECT id, kind, name, mime, size, created_at FROM insurance_files WHERE policy_id = ? ORDER BY id DESC', p.id),
      db.all('SELECT channel, status, step, end_date, detail, sent_at FROM insurance_log WHERE policy_id = ? ORDER BY id DESC LIMIT 12', p.id),
    ]);
    return json({ today: todayLisbon(), policy: p, house, renewals, files, log });
  });

  post('/api/seguros', async ({ db, req, user }) => {
    const b = await body(req);
    const house = await houseOf(db, b.house_id);
    return json({ id: await db.insert('insurance_policies', { house_id: house.id, ...await withInsurer(db, policyInput(b)), created_by: user.id }) }, 201);
  });

  put('/api/seguros/:id', async ({ db, req, params }) => {
    const p = await policyOr404(db, params.id);
    const b = await body(req);
    const house = await houseOf(db, b.house_id ?? p.house_id);
    await db.update('insurance_policies', p.id, { house_id: house.id, ...await withInsurer(db, policyInput(b)), updated_at: stamp() });
    return json({ ok: true });
  });

  // Renovar: o período atual passa para o histórico (conta nos custos do seu ano) e a apólice fica com o novo período.
  post('/api/seguros/:id/renovar', async ({ db, req, params, user }) => {
    const p = await policyOr404(db, params.id);
    const b = await body(req);
    const next = period(b, 'novo');
    if (next.start_date <= p.start_date) throw bad('O novo período tem de começar depois do início do período atual.');
    await db.batch([
      db.stmt('INSERT INTO insurance_renewals (policy_id, start_date, end_date, premium, payer, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        [p.id, p.start_date, p.end_date, p.premium, p.payer, user.id]),
      db.updateStmt('insurance_policies', p.id, {
        ...next, premium: num(b.premium, { max: 1e7, label: 'prémio anual' }), payer: oneOf(b.payer, PAYERS, p.payer, 'quem paga'),
        status: 'ativa', updated_at: stamp(),
      }),
    ]);
    return json({ ok: true });
  });

  // Terminar (deixa de dar avisos e de contar para o seguro da casa) ou voltar a ativar.
  put('/api/seguros/:id/estado', async ({ db, req, params }) => {
    const p = await policyOr404(db, params.id);
    const status = oneOf((await body(req)).status, ['ativa', 'terminada'], null, 'estado');
    if (!status) throw bad('Estado inválido.');
    await db.update('insurance_policies', p.id, { status, updated_at: stamp() });
    return json({ ok: true });
  });

  // Apagar uma apólice registada por engano, com os documentos e o histórico.
  del('/api/seguros/:id', async ({ db, env, params }) => {
    const p = await policyOr404(db, params.id);
    const files = await db.all('SELECT stored FROM insurance_files WHERE policy_id = ?', p.id);
    await db.batch([
      db.stmt('DELETE FROM insurance_files WHERE policy_id = ?', [p.id]),
      db.stmt('DELETE FROM insurance_renewals WHERE policy_id = ?', [p.id]),
      db.stmt('DELETE FROM insurance_log WHERE policy_id = ?', [p.id]),
      db.stmt('DELETE FROM insurance_policies WHERE id = ?', [p.id]),
    ]);
    await Promise.all(files.map(f => env.FILES.delete(f.stored)));
    return json({ ok: true });
  });

  // Apagar um período do histórico registado por engano.
  del('/api/seguros/renovacoes/:id', async ({ db, params }) => {
    const r = await db.getRow('insurance_renewals', id(params.id));
    if (!r) throw notFound('Período não encontrado.');
    await db.run('DELETE FROM insurance_renewals WHERE id = ?', r.id);
    return json({ ok: true });
  });

  // Documentos: um ficheiro por pedido, enviado tal como está (sem formulário).
  post('/api/seguros/:id/ficheiros', async ({ db, env, req, url, params, user }) => {
    const p = await policyOr404(db, params.id);
    const mime = (req.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED.test(mime)) throw bad('Escolha um PDF, uma fotografia ou um documento do Office.');
    if (Number(req.headers.get('Content-Length') || 0) > MAX_FILE) throw bad('O ficheiro tem mais de 20 MB.');
    const kind = oneOf(url.searchParams.get('kind'), FILE_KINDS, 'outro', 'tipo de documento');
    const data = await req.arrayBuffer();
    if (!data.byteLength) throw bad('O ficheiro está vazio.');
    if (data.byteLength > MAX_FILE) throw bad('O ficheiro tem mais de 20 MB.');
    const name = (str(url.searchParams.get('name'), 160) || 'documento').replace(/[\\/\0]/g, '_');
    const stored = `seguros:${crypto.randomUUID()}`;
    await env.FILES.put(stored, data);
    const fid = await db.insert('insurance_files', { policy_id: p.id, kind, name, mime, size: data.byteLength, stored, created_by: user.id });
    return json({ id: fid }, 201);
  });

  del('/api/seguros/ficheiros/:id', async ({ db, env, params }) => {
    const f = await db.getRow('insurance_files', id(params.id));
    if (!f) throw notFound('Documento não encontrado.');
    await db.run('DELETE FROM insurance_files WHERE id = ?', f.id);
    await env.FILES.delete(f.stored);
    return json({ ok: true });
  });
}
