// API: sessão, pessoas, casas e notificações. As tarefas e os orçamentos estão em api-tasks.js e api-quotes.js; a frota em fleet/,
// os seguros em seguros/, as verificações dos alojamentos em alojamentos/, os Recursos Humanos em rh/ e as Finanças em financas/.
import { Router, json, body, bad, notFound, HttpError } from './http.js';
import { createInvite, keyMatches, hashKey, sessionCookie, KEY_RE } from './auth.js';
import { vapidKeys, allowedEndpoint, notifyUser } from './push.js';
import { str, required, oneOf, id } from './validate.js';
import { MAINTENANCE, AREAS, COLORS, isAdmin, hasArea, hasMaintenance, mustArea, mustEditHouses, areasOf, managesPeople, mustManagePeople, publicUser } from './roles.js';
import { todayLisbon } from '../public/js/dates.js';
import { OPEN_STAGES } from '../public/js/stages.js';
import { registerTasks, visibleTasksSql } from './api-tasks.js';
import { registerQuotes, quotesWithFiles } from './api-quotes.js';
import { registerReport } from './api-report.js';
import { registerSuppliers } from './api-suppliers.js';
import { registerFleet } from './fleet/api.js';
import { registerInsurance } from './seguros/api.js';
import { registerLodging, houseCreatedLog, houseEditLogs } from './alojamentos/api.js';
import { registerHR } from './rh/api.js';
import { registerFinance } from './financas/api.js';
import { registerHome } from './inicio.js';
import { houseInput, uniqueHouse } from './houses.js';
import { TEAM_ITEMS } from '../public/js/alojamentos/regras.js';
import { houseCover } from '../public/js/seguros/regras.js';

export const api = new Router();

/* ---------- sessão ---------- */

// As casas e os fornecedores são para os ecrãs da manutenção: quem não tem a manutenção não os recebe
// (a conformidade e os seguros têm os seus dados em /api/alojamentos).
api.get('/api/me', async ({ db, user }) => {
  const maintenance = hasMaintenance(user);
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

/* ---------- pessoas (só quem gere as pessoas) ---------- */

const inviteUrl = (url, token) => `${url.origin}/convite#${token}`;

async function userOr404(db, uid) {
  const u = await db.getRow('users', uid);
  if (!u) throw notFound('Pessoa não encontrada.');
  return u;
}

api.get('/api/users', async ({ db, user }) => {
  mustManagePeople(user);
  const now = new Date().toISOString();
  const rows = await db.all(`SELECT u.*,
      (SELECT COUNT(*) FROM push_subs p WHERE p.user_id = u.id) AS devices,
      (SELECT MAX(expires_at) FROM invites i WHERE i.user_id = u.id AND i.used_at IS NULL) AS invite_expires,
      (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = u.id AND t.status = 'aberta') AS open_tasks
    FROM users u ORDER BY u.active DESC, u.name COLLATE NOCASE`);
  return json({ users: rows.map(u => ({
    ...publicUser(u), has_password: Boolean(u.pass), last_login: u.last_login, devices: u.devices, open_tasks: u.open_tasks,
    invite_pending: Boolean(u.invite_expires && u.invite_expires > now),
  })) });
});

// Acessos pedidos: "maintenance" (admin, equipa ou nenhum), "areas" (lista de conformidade, frota e rh) e "people" (gere as
// pessoas). O que não vier fica como estava; numa conta nova, a equipa da manutenção.
// Cada pessoa tem de ficar com pelo menos uma área.
function accessInput(b, current = null) {
  // Uma página aberta antes da atualização ainda manda o acesso à maneira antiga: pede para recarregar em vez de adivinhar.
  if (('access' in b || 'lodging' in b) && !('maintenance' in b)) throw bad('A aplicação foi atualizada. Recarregue a página e tente outra vez.');
  const role = oneOf(b.maintenance, MAINTENANCE, current?.role ?? 'equipa', 'acesso à manutenção');
  let areas = current ? areasOf(current) : [];
  if ('areas' in b) {
    if (!Array.isArray(b.areas) || b.areas.some(a => !Object.hasOwn(AREAS, a))) throw bad('Pedido inválido.');
    areas = Object.keys(AREAS).filter(a => b.areas.includes(a));
  }
  const people = 'people' in b ? b.people === true : Boolean(current && managesPeople(current));
  if (role === 'nenhum' && !areas.length) throw bad('Escolha pelo menos uma área para esta pessoa.');
  return { role, areas: areas.join(','), people_admin: people ? 1 : 0 };
}

// Nome de utilizador a partir do primeiro nome: "José Silva" passa a "jose".
const usernameFrom = name => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '') || 'pessoa';

api.post('/api/users', async ({ db, req, user, url }) => {
  mustManagePeople(user);
  const b = await body(req);
  const name = required(b.name, 'o nome', 80);
  const access = accessInput(b);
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
  const uid = await db.insert('users', { name, username, ...access, color });
  return json({ id: uid, username, invite_url: inviteUrl(url, await createInvite(db, uid, user.id)) }, 201);
});

api.put('/api/users/:id', async ({ db, req, user, params }) => {
  mustManagePeople(user);
  const u = await userOr404(db, id(params.id));
  const b = await body(req);
  const row = {
    name: required(b.name, 'o nome', 80),
    ...accessInput(b, u),
    color: oneOf(b.color, COLORS, u.color, 'cor'),
    active: b.active === false ? 0 : 1,
  };
  // Quem gere as pessoas não se tranca fora: não desativa a própria conta nem tira a si próprio a gestão das pessoas.
  if (u.id === user.id && !row.active) throw bad('Não pode desativar a sua própria conta.');
  if (u.id === user.id && !row.people_admin) throw bad('Não pode tirar a gestão das pessoas à sua própria conta.');
  if (u.role === 'admin' && u.active && (row.role !== 'admin' || !row.active)) {
    const others = await db.first(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?`, u.id);
    if (!others.n) throw bad('Tem de existir pelo menos uma conta ativa com a administração da manutenção.');
  }
  if (managesPeople(u) && u.active && (!row.people_admin || !row.active)) {
    const others = await db.first('SELECT COUNT(*) AS n FROM users WHERE people_admin = 1 AND active = 1 AND id != ?', u.id);
    if (!others.n) throw bad('Tem de existir pelo menos uma conta ativa que gere as pessoas.');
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
  mustManagePeople(user);
  const u = await userOr404(db, id(params.id));
  if (!u.active) throw bad('Esta conta está desativada. Ative-a primeiro.');
  return json({ username: u.username, invite_url: inviteUrl(url, await createInvite(db, u.id, user.id)) });
});

/* ---------- casas: página Alojamentos (a mesma lista na manutenção, na conformidade e nos seguros) ---------- */

async function houseOr404(db, hid) {
  const h = await db.getRow('houses', hid);
  if (!h) throw notFound('Casa não encontrada.');
  return h;
}

// Todas as casas, para quem tem a manutenção ou a conformidade. Com a manutenção, também o número de tarefas por fazer
// (as que a pessoa pode ver: as suas e as que são para todos) e de orçamentos (todos e em curso); com a conformidade, a
// apólice do seguro obrigatório em uso (a que acaba mais tarde, como na ficha da casa).
api.get('/api/houses', async ({ db, user }) => {
  const maintenance = hasMaintenance(user), lodging = hasArea(user, 'conformidade');
  const own = isAdmin(user) ? '' : ' AND (t.assignee_id = ? OR t.assignee_id IS NULL)';
  const counts = !maintenance ? '' : `,
      (SELECT COUNT(*) FROM tasks t WHERE t.house_id = h.id AND t.status = 'aberta'${own}) AS open_tasks,
      (SELECT COUNT(*) FROM quotes q WHERE q.house_id = h.id) AS quotes,
      (SELECT COUNT(*) FROM quotes q WHERE q.house_id = h.id AND q.status IN (${OPEN_STAGES.map(() => '?').join(', ')})) AS open_quotes`;
  const today = todayLisbon();
  const [rows, policies] = await Promise.all([
    db.all(`SELECT h.id, h.name, h.zone, h.address, h.notes, h.al_number, h.al_plate, h.active${counts}
      FROM houses h ORDER BY h.active DESC, h.name COLLATE NOCASE`, ...(!maintenance ? [] : [...(isAdmin(user) ? [] : [user.id]), ...OPEN_STAGES])),
    lodging ? db.all('SELECT id, house_id, type, status, start_date, end_date, auto_renew FROM insurance_policies') : [],
  ]);
  const houses = lodging ? rows.map(h => ({ ...h, policy_id: houseCover(h.id, policies, today).policy?.id ?? null })) : rows;
  return json({ today, houses });
});

// Página da casa na manutenção: tarefas, orçamentos e o que está na casa (extintor, manta, sinais…), que toda a gente vê e marca.
api.get('/api/houses/:id', async ({ db, user, params }) => {
  mustArea(user, 'manutencao');
  const h = await houseOr404(db, id(params.id));
  const { sql, args } = visibleTasksSql(user, ['t.house_id = ?'], [h.id]);
  const [tasks, quotes, checks] = await Promise.all([
    db.all(`${sql} ORDER BY t.status = 'feita', t.due_date DESC LIMIT 500`, ...args),
    quotesWithFiles(db, 'WHERE q.house_id = ?', [h.id]),
    db.all(`SELECT house_id, item, status, note, updated_by, updated_at FROM house_checks WHERE house_id = ? AND item IN (${TEAM_ITEMS.map(() => '?').join(', ')})`, h.id, ...TEAM_ITEMS),
  ]);
  return json({ today: todayLisbon(), house: h, tasks, quotes, checks });
});

// Casa nova (página Alojamentos). Fica no histórico da casa.
api.post('/api/houses', async ({ db, req, user }) => {
  mustEditHouses(user);
  const row = await houseInput(db, await body(req));
  const hid = await uniqueHouse(() => db.insert('houses', row));
  await db.batch(houseCreatedLog(db, hid, row.name, user.id));
  return json({ id: hid }, 201);
});

// Alterar os dados de uma casa, arquivá-la (`active: false`) ou voltar a usá-la (`active: true`). As casas não se apagam:
// arquivadas, saem das listas de escolha e os seguros delas deixam de dar avisos, mas ficam com o histórico.
// O que não vier fica como estava; o que mudar fica no histórico da casa.
api.put('/api/houses/:id', async ({ db, req, user, params }) => {
  mustEditHouses(user);
  const h = await houseOr404(db, id(params.id));
  const b = await body(req);
  const row = await houseInput(db, b, h);
  if (b && typeof b === 'object' && 'active' in b) row.active = b.active === false ? 0 : 1;
  const logs = houseEditLogs(db, h, row, user.id);
  if (logs.length) await uniqueHouse(() => db.batch([db.updateStmt('houses', h.id, row), ...logs]));
  return json({ ok: true, house: { ...h, ...row } });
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
  ...hasMaintenance(user) ? { body: 'É aqui que vão aparecer os avisos das suas tarefas.', url: '/#calendario' }
    : hasArea(user, 'conformidade') ? { body: 'É aqui que vão aparecer os avisos dos seguros.', url: '/#alojamentos/seguros' }
    : { body: 'É aqui que vão aparecer os avisos da aplicação.', url: '/' },
  tag: 'teste',
})));

registerTasks(api);
registerQuotes(api);
registerReport(api);
registerSuppliers(api);
registerFleet(api);
registerInsurance(api);
registerLodging(api);
registerHR(api);
registerFinance(api);
registerHome(api);
