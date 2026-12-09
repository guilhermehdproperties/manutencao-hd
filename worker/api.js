// API: sessão, pessoas, casas e notificações. As tarefas e os orçamentos estão em api-tasks.js e api-quotes.js; a frota em fleet/,
// os seguros em seguros/ e as verificações dos alojamentos em alojamentos/.
import { Router, json, body, bad, notFound, HttpError } from './http.js';
import { createInvite, keyMatches, hashKey, sessionCookie, KEY_RE } from './auth.js';
import { vapidKeys, allowedEndpoint, notifyUser } from './push.js';
import { str, required, oneOf, id } from './validate.js';
import { ROLES, ACCESS, COLORS, isAdmin, mustAdmin, hasFull, mustFull, hasLodging, onlyLodging, accessOf, publicUser } from './roles.js';
import { todayLisbon } from '../public/js/dates.js';
import { OPEN_STAGES } from '../public/js/stages.js';
import { registerTasks, visibleTasksSql } from './api-tasks.js';
import { registerQuotes, quotesWithFiles } from './api-quotes.js';
import { registerReport } from './api-report.js';
import { registerSuppliers } from './api-suppliers.js';
import { registerFleet } from './fleet/api.js';
import { registerInsurance } from './seguros/api.js';
import { registerLodging } from './alojamentos/api.js';
import { TEAM_ITEMS } from '../public/js/alojamentos/regras.js';

export const api = new Router();

/* ---------- sessão ---------- */

// As casas e os fornecedores são para os ecrãs da manutenção: a conta só dos alojamentos não os recebe
// (os alojamentos têm os seus dados em /api/alojamentos).
api.get('/api/me', async ({ db, user }) => {
  const maintenance = !onlyLodging(user);
  const [users, houses, suppliers, devices, keys] = await Promise.all([
    db.all(`SELECT * FROM users ${isAdmin(user) ? '' : 'WHERE active = 1'} ORDER BY active DESC, name COLLATE NOCASE`),
    maintenance ? db.all('SELECT * FROM houses ORDER BY active DESC, name COLLATE NOCASE') : [],
    maintenance ? db.all('SELECT id, name, specialty, phone, active FROM suppliers ORDER BY active DESC, name COLLATE NOCASE') : [],
    db.first('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?', user.id),
    vapidKeys(db),
  ]);
  const people = users.map(u => isAdmin(user) || u.id === user.id ? publicUser(u) : { ...publicUser(u), username: undefined });
  return json({ today: todayLisbon(), user: publicUser(user), users: people, houses, suppliers, vapid: keys.public, devices: devices.n });
});

api.put('/api/me/password', async ({ db, req, user, secret, secure }) => {
  const b = await body(req);
  if (!KEY_RE.test(b.key || '')) throw bad('Pedido inválido.');
  if (!await keyMatches(b.current, user.pass)) throw bad('A palavra-passe atual está errada.');
  await db.run('UPDATE users SET pass = ?, session_version = session_version + 1 WHERE id = ?', await hashKey(b.key), user.id);
  const fresh = await db.getRow('users', user.id);
  return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(secret, fresh, secure) });
});

/* ---------- pessoas (só administração) ---------- */

const inviteUrl = (url, token) => `${url.origin}/convite#${token}`;

async function userOr404(db, uid) {
  const u = await db.getRow('users', uid);
  if (!u) throw notFound('Pessoa não encontrada.');
  return u;
}

api.get('/api/users', async ({ db, user }) => {
  mustAdmin(user);
  const now = new Date().toISOString();
  const rows = await db.all(`SELECT u.*,
      (SELECT COUNT(*) FROM push_subs p WHERE p.user_id = u.id) AS devices,
      (SELECT MAX(expires_at) FROM invites i WHERE i.user_id = u.id AND i.used_at IS NULL) AS invite_expires,
      (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = u.id AND t.status = 'aberta') AS open_tasks
    FROM users u ORDER BY u.active DESC, u.name COLLATE NOCASE`);
  return json({ users: rows.map(u => ({
    ...publicUser(u), has_password: Boolean(u.pass), last_login: u.last_login, devices: u.devices, open_tasks: u.open_tasks,
    invite_pending: Boolean(u.invite_expires && u.invite_expires > now), editable: canEdit(user, u),
  })) });
});

// Só quem tem acesso total altera (ou envia links de palavra-passe a) contas com acesso total ou com os alojamentos.
const canEdit = (actor, u) => hasFull(actor) || !hasLodging(u);
const FULL_ONLY = 'Só uma conta com acesso total pode alterar esta conta.';

// Tipo de conta pedido: "access" (equipa, admin, alojamentos, total) ou, nos ecrãs antigos, "role" (mantém o acesso total
// e a conta só dos alojamentos que houver); e "lodging" (também os alojamentos, para a equipa e a administração da manutenção;
// se não vier, fica como estava). A conta só dos alojamentos tem sempre os alojamentos.
// Só o acesso total dá o acesso total ou os alojamentos.
function accessInput(actor, b, current = null) {
  const access = 'access' in b ? oneOf(b.access, ACCESS, current ? accessOf(current) : 'equipa', 'tipo de conta')
    : current && onlyLodging(current) ? 'alojamentos'
    : oneOf(b.role, ROLES, current?.role ?? 'equipa', 'tipo de conta') === 'admin' ? (current && hasFull(current) ? 'total' : 'admin') : 'equipa';
  if (access === 'total' && !(current && hasFull(current))) mustFull(actor, 'Só uma conta com acesso total pode dar acesso total.');
  const had = Boolean(current?.lodging_access) && !hasFull(current);
  const lodging = access === 'alojamentos' || (access !== 'total' && ('lodging' in b ? b.lodging === true : had));
  if (lodging && !had) mustFull(actor, 'Só uma conta com acesso total pode dar acesso aos alojamentos.');
  return { role: access === 'total' ? 'admin' : access, full_access: access === 'total' ? 1 : 0, lodging_access: lodging ? 1 : 0 };
}

// Nome de utilizador a partir do primeiro nome: "José Silva" passa a "jose".
const usernameFrom = name => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '') || 'pessoa';

api.post('/api/users', async ({ db, req, user, url }) => {
  mustAdmin(user);
  const b = await body(req);
  const name = required(b.name, 'o nome', 80);
  const { role, full_access, lodging_access } = accessInput(user, b);
  let username = str(b.username, 30)?.toLowerCase();
  if (username) {
    if (!/^[a-z0-9._-]{2,30}$/.test(username)) throw bad('O nome de utilizador só pode ter letras sem acentos, números, pontos e hífens.');
    if (await db.first('SELECT 1 FROM users WHERE username = ?', username)) throw new HttpError(409, 'Já existe uma conta com este nome de utilizador.');
  } else {
    const base = usernameFrom(name);
    username = base;
    for (let n = 2; await db.first('SELECT 1 FROM users WHERE username = ?', username); n++) username = `${base}${n}`;
  }
  const used = new Set((await db.all('SELECT color FROM users WHERE active = 1')).map(r => r.color));
  const color = oneOf(b.color, COLORS, COLORS.find(c => !used.has(c)) || COLORS[0], 'cor');
  const uid = await db.insert('users', { name, username, role, full_access, lodging_access, color });
  return json({ id: uid, username, invite_url: inviteUrl(url, await createInvite(db, uid, user.id)) }, 201);
});

api.put('/api/users/:id', async ({ db, req, user, params }) => {
  mustAdmin(user);
  const u = await userOr404(db, id(params.id));
  if (!canEdit(user, u)) mustFull(user, FULL_ONLY);
  const b = await body(req);
  const row = {
    name: required(b.name, 'o nome', 80),
    ...accessInput(user, b, u),
    color: oneOf(b.color, COLORS, u.color, 'cor'),
    active: b.active === false ? 0 : 1,
  };
  if (u.role === 'admin' && (row.role !== 'admin' || !row.active)) {
    const others = await db.first(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?`, u.id);
    if (!others.n) throw bad('Tem de existir pelo menos uma conta de administração ativa.');
  }
  if (hasFull(u) && (!row.full_access || !row.active)) {
    const others = await db.first(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND full_access = 1 AND active = 1 AND id != ?`, u.id);
    if (!others.n) throw bad('Tem de existir pelo menos uma conta ativa com acesso total.');
  }
  const stmts = [db.updateStmt('users', u.id, row)];
  // Desativar termina as sessões, apaga os convites e deixa de enviar notificações para essa pessoa.
  if (!row.active && u.active) {
    stmts.push(
      db.stmt('UPDATE users SET session_version = session_version + 1 WHERE id = ?', [u.id]),
      db.stmt('DELETE FROM push_subs WHERE user_id = ?', [u.id]),
      db.stmt('DELETE FROM invites WHERE user_id = ? AND used_at IS NULL', [u.id]),
    );
  }
  await db.batch(stmts);
  return json({ ok: true });
});

// Link novo para escolher a palavra-passe (primeira vez ou palavra-passe esquecida).
api.post('/api/users/:id/invite', async ({ db, user, params, url }) => {
  mustAdmin(user);
  const u = await userOr404(db, id(params.id));
  if (!canEdit(user, u)) mustFull(user, FULL_ONLY);
  if (!u.active) throw bad('Esta conta está desativada. Ative-a primeiro.');
  return json({ username: u.username, invite_url: inviteUrl(url, await createInvite(db, u.id, user.id)) });
});

/* ---------- casas ---------- */

const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Zona da casa: se já existir escrita de outra forma ("vilamoura"), fica igual à que existe ("Vilamoura").
async function zoneInput(db, v) {
  const zone = str(v, 60)?.replace(/\s+/g, ' ');
  if (!zone) return null;
  const known = await db.all('SELECT DISTINCT zone FROM houses WHERE zone IS NOT NULL');
  return known.find(r => fold(r.zone.trim()) === fold(zone))?.zone.trim() ?? zone;
}

// Sem o campo "zone" (versões antigas da aplicação ainda abertas), a zona que a casa já tem não se perde.
const houseInput = async (db, b, current = null) => ({
  name: required(b.name, 'o nome da casa', 80), address: str(b.address, 200), notes: str(b.notes, 1000),
  zone: 'zone' in b ? await zoneInput(db, b.zone) : current?.zone ?? null,
});

async function uniqueHouse(fn) {
  try { return await fn(); } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'Já existe uma casa com este nome.');
    throw e;
  }
}

async function houseOr404(db, hid) {
  const h = await db.getRow('houses', hid);
  if (!h) throw notFound('Casa não encontrada.');
  return h;
}

// Lista com o número de tarefas por fazer (as que a pessoa pode ver: as suas e as que são para todos)
// e de orçamentos de cada casa (todos e em curso).
api.get('/api/houses', async ({ db, user }) => {
  const own = isAdmin(user) ? '' : ' AND (t.assignee_id = ? OR t.assignee_id IS NULL)';
  const rows = await db.all(`SELECT h.*,
      (SELECT COUNT(*) FROM tasks t WHERE t.house_id = h.id AND t.status = 'aberta'${own}) AS open_tasks,
      (SELECT COUNT(*) FROM quotes q WHERE q.house_id = h.id) AS quotes,
      (SELECT COUNT(*) FROM quotes q WHERE q.house_id = h.id AND q.status IN (${OPEN_STAGES.map(() => '?').join(', ')})) AS open_quotes
    FROM houses h ORDER BY h.active DESC, h.name COLLATE NOCASE`, ...(isAdmin(user) ? [] : [user.id]), ...OPEN_STAGES);
  return json({ houses: rows });
});

api.get('/api/houses/:id', async ({ db, user, params }) => {
  const h = await houseOr404(db, id(params.id));
  const { sql, args } = visibleTasksSql(user, ['t.house_id = ?'], [h.id]);
  // Verificações do que está na casa (extintor, manta, sinais…), que toda a gente vê e marca.
  const [tasks, quotes, checks] = await Promise.all([
    db.all(`${sql} ORDER BY t.status = 'feita', t.due_date DESC LIMIT 500`, ...args),
    quotesWithFiles(db, 'WHERE q.house_id = ?', [h.id]),
    db.all(`SELECT house_id, item, status, note, updated_by, updated_at FROM house_checks WHERE house_id = ? AND item IN (${TEAM_ITEMS.map(() => '?').join(', ')})`, h.id, ...TEAM_ITEMS),
  ]);
  return json({ today: todayLisbon(), house: h, tasks, quotes, checks });
});

// Qualquer pessoa pode acrescentar uma casa (por exemplo, ao registar um orçamento).
api.post('/api/houses', async ({ db, req }) => {
  const row = await houseInput(db, await body(req));
  return json({ id: await uniqueHouse(() => db.insert('houses', row)) }, 201);
});

api.put('/api/houses/:id', async ({ db, req, user, params }) => {
  mustAdmin(user);
  const h = await houseOr404(db, id(params.id));
  const b = await body(req);
  const row = await houseInput(db, b, h);
  await uniqueHouse(() => db.update('houses', h.id, { ...row, active: b.active === false ? 0 : 1 }));
  return json({ ok: true });
});

// Casas com tarefas, orçamentos, apólices de seguro ou verificações ficam arquivadas, para não se perder o histórico.
api.delete('/api/houses/:id', async ({ db, user, params }) => {
  mustAdmin(user);
  const h = await houseOr404(db, id(params.id));
  const used = await db.first(`SELECT (SELECT COUNT(*) FROM tasks WHERE house_id = ?) + (SELECT COUNT(*) FROM quotes WHERE house_id = ?)
    + (SELECT COUNT(*) FROM insurance_policies WHERE house_id = ?) + (SELECT COUNT(*) FROM house_checks WHERE house_id = ?) AS n`, h.id, h.id, h.id, h.id);
  if (used.n) {
    await db.update('houses', h.id, { active: 0 });
    return json({ archived: true });
  }
  await db.run('DELETE FROM houses WHERE id = ?', h.id);
  return json({ deleted: true });
});

/* ---------- notificações ---------- */

const b64 = v => String(v || '').replace(/=+$/, '');

api.post('/api/push/subscribe', async ({ db, env, req, user }) => {
  const b = await body(req);
  const endpoint = String(b.endpoint || ''), p256dh = b64(b.keys?.p256dh), auth = b64(b.keys?.auth);
  if (!allowedEndpoint(endpoint, env) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) throw bad('Este aparelho devolveu uma subscrição inválida.');
  await db.run(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, fails = 0`,
    user.id, endpoint, p256dh, auth, str(b.device, 120));
  return json({ ok: true });
});

api.post('/api/push/unsubscribe', async ({ db, req, user }) => {
  const b = await body(req);
  await db.run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', String(b.endpoint || ''), user.id);
  return json({ ok: true });
});

api.post('/api/push/test', async ({ db, env, user }) => json(await notifyUser(db, env, user.id, {
  title: 'As notificações estão ativas',
  ...onlyLodging(user)
    ? { body: 'É aqui que vão aparecer os avisos dos seguros.', url: '/#alojamentos/seguros' }
    : { body: 'É aqui que vão aparecer os avisos das suas tarefas.', url: '/#calendario' },
  tag: 'teste',
})));

registerTasks(api);
registerQuotes(api);
registerReport(api);
registerSuppliers(api);
registerFleet(api);
registerInsurance(api);
registerLodging(api);
