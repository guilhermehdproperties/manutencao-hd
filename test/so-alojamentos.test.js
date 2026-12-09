// Conta só dos alojamentos numa base de dados de teste, com o servidor inteiro (como na Cloudflare, com a sessão da pessoa):
// entra nos alojamentos, nas verificações e nos seguros, e em mais nada da manutenção nem da frota; não recebe tarefas
// nem os avisos das tarefas; só o acesso total a cria ou altera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import { morningReminders } from '../worker/notify.js';
import { todayLisbon } from '../public/js/dates.js';
import worker from '../worker/index.js';

const env = { DB: fakeD1() };
const db = await openDb(env);
const secret = await sessionSecret(db);

const person = async (name, role, full = 0) => db.getRow('users', await db.insert('users', { name, username: name, role, full_access: full }));
const total = await person('guilherme', 'admin', 1);
const admin = await person('isabel', 'admin');
const alex = await person('alex', 'equipa');
const mar = await db.insert('houses', { name: 'Casa do Mar', active: 1 });

// Pedido ao servidor inteiro, com a sessão da pessoa.
async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const kind = async uid => { const u = await db.getRow('users', uid); return [u.role, u.full_access, u.lodging_access]; };
let diana; // a conta criada no primeiro teste

test('só o acesso total cria uma conta só dos alojamentos, que tem sempre os alojamentos', async () => {
  assert.equal((await call('POST', '/api/users', admin, { name: 'Diana Teste', access: 'alojamentos' })).status, 403);
  const r = await call('POST', '/api/users', total, { name: 'Diana Teste', access: 'alojamentos', lodging: false });
  assert.equal(r.status, 201);
  diana = await db.getRow('users', r.data.id);
  assert.deepEqual(await kind(diana.id), ['alojamentos', 0, 1]);
  // Na lista das pessoas: só o acesso total a altera ou lhe envia um link.
  const d = (await call('GET', '/api/users', admin)).data.users.find(u => u.id === diana.id);
  assert.deepEqual([d.maintenance, d.lodging, d.full_access, d.editable], [false, true, false, false]);
  assert.equal((await call('PUT', `/api/users/${diana.id}`, admin, { name: 'Diana Teste', access: 'equipa' })).status, 403);
  assert.equal((await call('POST', `/api/users/${diana.id}/invite`, admin)).status, 403);
});

test('entra nos alojamentos, nas verificações e nos seguros', async () => {
  assert.equal((await call('GET', '/api/alojamentos', diana)).status, 200);
  const ficha = await call('GET', `/api/alojamentos/casas/${mar}`, diana);
  assert.equal(ficha.status, 200);
  assert.equal(ficha.data.maintenance, null); // sem o que está em curso na manutenção
  assert.deepEqual((await call('GET', `/api/alojamentos/casas/${mar}`, total)).data.maintenance, { open_tasks: 0, open_quotes: 0 });
  assert.equal((await call('PUT', `/api/alojamentos/casas/${mar}`, diana, { al_number: '123/AL' })).status, 200);
  assert.equal((await call('GET', '/api/verificacoes', diana)).status, 200);
  assert.equal((await call('PUT', '/api/verificacoes', diana, { item: 'registo_al', houses: [mar], status: 'ok' })).status, 200);
  assert.equal((await call('POST', `/api/alojamentos/casas/${mar}/tudo-ok`, diana, {})).data.changed, 14); // «Tudo OK»
  assert.equal((await call('GET', '/api/seguros/definicoes', diana)).status, 200);
  assert.equal((await call('GET', '/ficheiros/seguros/999', diana)).status, 404); // pode abrir (este documento é que não existe)
  assert.equal((await call('POST', '/api/push/test', diana)).status, 200);
  const me = await call('GET', '/api/me', diana);
  assert.equal(me.status, 200);
  assert.deepEqual([me.data.user.maintenance, me.data.user.lodging, me.data.user.full_access], [false, true, false]);
  assert.deepEqual([me.data.houses, me.data.suppliers], [[], []]); // as casas e os fornecedores são dos ecrãs da manutenção
  assert.equal((await call('GET', '/api/me', admin)).data.houses.length, 1);
});

test('acrescenta e altera casas nos alojamentos (a mesma lista da manutenção)', async () => {
  const r = await call('POST', '/api/alojamentos/casas', diana, { name: 'Casa da Diana', zone: 'Vilamoura', al_number: '777' });
  assert.equal(r.status, 201);
  assert.equal((await call('PUT', `/api/alojamentos/casas/${r.data.id}`, diana, { name: 'Casa da Diana 2', zone: 'Vilamoura', al_number: '777/AL' })).status, 200);
  const h = (await call('GET', `/api/alojamentos/casas/${r.data.id}`, diana)).data.house;
  assert.deepEqual([h.name, h.zone, h.al_number], ['Casa da Diana 2', 'Vilamoura', '777/AL']);
  // A manutenção vê a casa nova, com o nome novo.
  assert.ok((await call('GET', '/api/houses', admin)).data.houses.some(x => x.id === r.data.id && x.name === 'Casa da Diana 2'));
});

test('não entra na manutenção nem na frota (nem nos documentos dos orçamentos)', async () => {
  const blocked = [
    ['GET', '/api/tasks?from=2026-12-01&to=2026-12-31'], ['GET', '/api/tasks/list'], ['POST', '/api/tasks', { title: 'Teste', due_date: '2026-12-10' }],
    ['GET', '/api/houses'], ['GET', `/api/houses/${mar}`], ['POST', '/api/houses', { name: 'Casa Nova' }],
    ['GET', '/api/quotes'], ['GET', '/api/suppliers'], ['GET', '/api/spending?year=2026'], ['GET', '/api/report'],
    ['GET', '/api/users'], ['POST', '/api/users', { name: 'Outra Pessoa', access: 'equipa' }],
    ['GET', '/api/frota/overview'], ['GET', '/api/frota/history'],
  ];
  for (const [method, path, b] of blocked) {
    const r = await call(method, path, diana, b);
    assert.deepEqual([r.status, r.data.error], [403, 'Esta conta só tem acesso aos alojamentos.'], `${method} ${path}`);
  }
  assert.deepEqual(Object.values(await call('GET', '/ficheiros/1', diana)), [403, 'Sem acesso.']);
  assert.equal(await db.first(`SELECT 1 FROM houses WHERE name = 'Casa Nova'`), null);
  // As outras contas continuam a entrar na manutenção.
  assert.equal((await call('GET', '/api/houses', alex)).status, 200);
  assert.equal((await call('GET', '/api/quotes', alex)).status, 200);
});

test('não recebe tarefas nem os avisos das tarefas para todos', async () => {
  const today = todayLisbon();
  const no = await call('POST', '/api/tasks', admin, { title: 'Pintar o muro', due_date: today, assignee_id: diana.id });
  assert.deepEqual([no.status, no.data.error], [400, 'Escolha para quem é a tarefa.']);
  const all = await call('POST', '/api/tasks', admin, { title: 'Limpar a piscina', due_date: today, assignee_id: 'todos' });
  assert.equal(all.status, 201);
  // O aviso das tarefas do dia (às 8h) vai para a equipa, não para a conta só dos alojamentos.
  await morningReminders(db, env, new Date(`${today}T10:00:00Z`));
  const told = (await db.all(`SELECT DISTINCT user_id FROM notify_log WHERE task_id = ?`, all.data.id)).map(r => r.user_id);
  assert.deepEqual(told, [alex.id]);
});

test('o acesso total muda o tipo de conta; os ecrãs antigos mantêm a conta só dos alojamentos', async () => {
  const put = b => call('PUT', `/api/users/${diana.id}`, total, { name: 'Diana Teste', ...b });
  assert.equal((await put({ role: 'equipa' })).status, 200); // ecrã antigo: não conhece este tipo de conta
  assert.deepEqual(await kind(diana.id), ['alojamentos', 0, 1]);
  assert.equal((await put({ access: 'equipa', lodging: true })).status, 200);
  assert.deepEqual(await kind(diana.id), ['equipa', 0, 1]);
  assert.equal((await call('GET', '/api/houses', diana)).status, 200); // já entra na manutenção
  assert.equal((await put({ access: 'alojamentos' })).status, 200);
  assert.deepEqual(await kind(diana.id), ['alojamentos', 0, 1]);
  assert.equal((await call('GET', '/api/houses', diana)).status, 403);
});
