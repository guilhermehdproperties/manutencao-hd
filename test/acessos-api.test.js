// Acesso aos alojamentos numa base de dados de teste: quem o pode dar, o que abre (alojamentos e seguros, sem a frota)
// e quem pode alterar uma conta que o tem.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';

const env = { DB: fakeD1() };
const db = await openDb(env);

const person = async (name, role, full) => ({ id: await db.insert('users', { name, username: name, role, full_access: full }), name, role, full_access: full, active: 1 });
const admin = await person('isabel', 'admin', 0);
const total = await person('guilherme', 'admin', 1);
const mar = await db.insert('houses', { name: 'Casa do Mar', active: 1 });

// Chama uma rota como o servidor faria, com a pessoa que entrou.
async function call(method, path, user, b) {
  const url = new URL(`https://teste.local${path}`);
  const route = api.match(method, url.pathname);
  const req = new Request(url, { method, body: b === undefined ? undefined : JSON.stringify(b), headers: { 'Content-Type': 'application/json' } });
  try {
    const res = await route.handler({ req, env, ctx: { waitUntil() {} }, url, db, user, params: route.params });
    return { status: res.status, data: await res.json() };
  } catch (e) {
    if (e.status) return { status: e.status, data: { error: e.message } };
    throw e;
  }
}
const row = uid => db.first('SELECT role, full_access, lodging_access FROM users WHERE id = ?', uid);
let diana; // a conta criada no primeiro teste, como o servidor a lê

test('só o acesso total dá o acesso aos alojamentos', async () => {
  const no = await call('POST', '/api/users', admin, { name: 'Diana Teste', access: 'equipa', lodging: true });
  assert.equal(no.status, 403);
  const r = await call('POST', '/api/users', total, { name: 'Diana Teste', access: 'equipa', lodging: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.username, 'diana');
  assert.deepEqual(await row(r.data.id), { role: 'equipa', full_access: 0, lodging_access: 1 });
  diana = await db.getRow('users', r.data.id);
  // A administração da manutenção continua a criar contas da equipa, sem os alojamentos.
  const equipa = await call('POST', '/api/users', admin, { name: 'Alex Teste', access: 'equipa', lodging: false });
  assert.equal(equipa.status, 201);
  assert.deepEqual(await row(equipa.data.id), { role: 'equipa', full_access: 0, lodging_access: 0 });
});

test('a conta com os alojamentos entra nos alojamentos e nos seguros, mas não na frota', async () => {
  assert.equal((await call('GET', '/api/alojamentos', diana)).status, 200);
  assert.equal((await call('GET', '/api/seguros/definicoes', diana)).status, 200);
  assert.equal((await call('GET', `/api/alojamentos/casas/${mar}`, diana)).status, 200);
  assert.equal((await call('PUT', '/api/verificacoes', diana, { item: 'registo_al', houses: [mar], status: 'ok' })).status, 200);
  assert.equal((await call('GET', '/api/frota/overview', diana)).status, 403);
  assert.equal((await call('GET', '/api/frota/history', diana)).status, 403);
  // Sem o acesso, nem os alojamentos nem os seguros.
  assert.equal((await call('GET', '/api/alojamentos', admin)).status, 403);
  assert.equal((await call('GET', '/api/seguros/definicoes', admin)).status, 403);
  // A aplicação recebe o acesso de quem entrou.
  const me = await call('GET', '/api/me', diana);
  assert.equal(me.data.user.lodging, true);
  assert.equal(me.data.user.full_access, false);
});

test('só o acesso total altera uma conta com os alojamentos (ou lhe envia um link)', async () => {
  assert.equal((await call('PUT', `/api/users/${diana.id}`, admin, { name: 'Diana Teste', access: 'equipa' })).status, 403);
  assert.equal((await call('POST', `/api/users/${diana.id}/invite`, admin)).status, 403);
  const list = await call('GET', '/api/users', admin);
  assert.equal(list.data.users.find(u => u.id === diana.id).editable, false);
  assert.equal(list.data.users.find(u => u.name === 'Alex Teste').editable, true);
  assert.equal((await call('GET', '/api/users', total)).data.users.find(u => u.id === diana.id).editable, true);
});

test('o acesso total muda o acesso aos alojamentos; sem a opção no pedido, fica como estava', async () => {
  const put = b => call('PUT', `/api/users/${diana.id}`, total, { name: 'Diana Teste', ...b });
  assert.equal((await put({ access: 'admin', lodging: true })).status, 200);
  assert.deepEqual(await row(diana.id), { role: 'admin', full_access: 0, lodging_access: 1 });
  assert.equal((await put({ access: 'admin' })).status, 200); // ecrã antigo, sem a opção
  assert.deepEqual(await row(diana.id), { role: 'admin', full_access: 0, lodging_access: 1 });
  assert.equal((await put({ access: 'equipa', lodging: false })).status, 200);
  assert.deepEqual(await row(diana.id), { role: 'equipa', full_access: 0, lodging_access: 0 });
  assert.equal((await call('GET', '/api/alojamentos', await db.getRow('users', diana.id))).status, 403);
  // O acesso total já inclui os alojamentos: a marca à parte fica a zero.
  assert.equal((await put({ access: 'total', lodging: true })).status, 200);
  assert.deepEqual(await row(diana.id), { role: 'admin', full_access: 1, lodging_access: 0 });
  assert.equal((await put({ access: 'equipa', lodging: true })).status, 200);
  assert.deepEqual(await row(diana.id), { role: 'equipa', full_access: 0, lodging_access: 1 });
});
