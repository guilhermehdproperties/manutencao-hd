// Pessoas e acessos por área numa base de dados de teste, com o servidor inteiro (como na Cloudflare, com a sessão da pessoa):
// só quem gere as pessoas vê e altera as contas, cada área abre só para quem a tem, as mudanças contam logo
// e ninguém se tranca fora.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import worker from '../worker/index.js';

const env = { DB: fakeD1() };
const db = await openDb(env);
const secret = await sessionSecret(db);

const person = async (name, role, areas = '', people = 0) =>
  db.getRow('users', await db.insert('users', { name, username: name, role, areas, people_admin: people }));
const gestor = await person('vasco', 'admin', 'conformidade,frota,rh', 1);
const admin = await person('nuno', 'admin');
const equipa = await person('tiago', 'equipa');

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
const access = async uid => { const u = await db.getRow('users', uid); return [u.role, u.areas, u.people_admin]; };
const NO_ACCESS = 'Esta conta não tem acesso a esta parte da aplicação.';
let bruno, igor; // contas criadas no primeiro teste

test('só quem gere as pessoas vê e cria contas, com os acessos de cada área', async () => {
  for (const u of [admin, equipa]) {
    assert.deepEqual(Object.values(await call('GET', '/api/users', u)), [403, { error: NO_ACCESS }]);
    assert.equal((await call('POST', '/api/users', u, { name: 'Hugo Teste', maintenance: 'equipa' })).status, 403);
  }
  const list = await call('GET', '/api/users', gestor);
  assert.equal(list.status, 200);
  const n = list.data.users.find(u => u.id === admin.id);
  assert.deepEqual([n.role, n.maintenance, n.areas, n.people], ['admin', true, [], false]);

  const r1 = await call('POST', '/api/users', gestor, { name: 'Bruno Teste', maintenance: 'nenhum', areas: ['conformidade'] });
  assert.equal(r1.status, 201);
  assert.equal(r1.data.username, 'bruno');
  assert.deepEqual(await access(r1.data.id), ['nenhum', 'conformidade', 0]);
  bruno = await db.getRow('users', r1.data.id);
  // As áreas ficam sempre pela mesma ordem; só «true» dá a gestão das pessoas.
  const r2 = await call('POST', '/api/users', gestor, { name: 'Igor Teste', maintenance: 'equipa', areas: ['rh', 'frota'], people: true });
  assert.deepEqual(await access(r2.data.id), ['equipa', 'frota,rh', 1]);
  igor = await db.getRow('users', r2.data.id);
  const r3 = await call('POST', '/api/users', gestor, { name: 'Rui Teste', people: 'true' });
  assert.deepEqual(await access(r3.data.id), ['equipa', '', 0]); // sem nada escolhido: a equipa da manutenção

  const refused = [
    [{ name: 'Hugo Teste', maintenance: 'nenhum', areas: [] }, 'Escolha pelo menos uma área para esta pessoa.'],
    [{ name: 'Hugo Teste', maintenance: 'nenhum' }, 'Escolha pelo menos uma área para esta pessoa.'],
    [{ name: 'Hugo Teste', maintenance: 'equipa', areas: ['xyz'] }, 'Pedido inválido.'],
    [{ name: 'Hugo Teste', maintenance: 'equipa', areas: 'frota' }, 'Pedido inválido.'],
    [{ name: 'Hugo Teste', maintenance: 'chefe' }, 'Valor inválido em acesso à manutenção.'],
    // Uma página aberta antes da atualização pede para recarregar em vez de criar uma conta com o acesso errado.
    [{ name: 'Hugo Teste', access: 'alojamentos', lodging: true }, 'A aplicação foi atualizada. Recarregue a página e tente outra vez.'],
  ];
  for (const [b, error] of refused) assert.deepEqual(Object.values(await call('POST', '/api/users', gestor, b)), [400, { error }], JSON.stringify(b));
  assert.equal(await db.first(`SELECT 1 FROM users WHERE name = 'Hugo Teste'`), null);
});

test('cada área abre só para quem a tem, e as mudanças contam logo', async () => {
  const status = async (u, path) => (await call('GET', path, u)).status;
  // Só a conformidade e os seguros.
  assert.equal(await status(bruno, '/api/alojamentos'), 200);
  assert.equal(await status(bruno, '/api/seguros/definicoes'), 200);
  for (const p of ['/api/frota/overview', '/api/rh', '/api/tasks/list', '/api/users']) assert.equal(await status(bruno, p), 403, p);
  // A lista das casas (página Alojamentos) é também da conformidade; a página de cada casa na manutenção não.
  assert.equal(await status(bruno, '/api/houses'), 200);
  const casa = await db.insert('houses', { name: 'Casa do Teste' });
  assert.equal(await status(bruno, `/api/houses/${casa}`), 403);
  const me = (await call('GET', '/api/me', bruno)).data.user;
  assert.deepEqual([me.maintenance, me.areas, me.people], [false, ['conformidade'], false]);
  // A equipa da manutenção com a frota e os RH, que também gere as pessoas.
  for (const p of ['/api/frota/overview', '/api/rh', '/api/tasks/list', '/api/users']) assert.equal(await status(igor, p), 200, p);
  assert.equal(await status(igor, '/api/alojamentos'), 403);
  // A administração da manutenção não entra nas outras áreas.
  for (const p of ['/api/frota/overview', '/api/rh', '/api/alojamentos']) assert.equal(await status(admin, p), 403, p);

  // Sem a frota, a frota fecha logo no pedido seguinte (a sessão é a mesma).
  assert.equal((await call('PUT', `/api/users/${igor.id}`, gestor, { name: 'Igor Teste', maintenance: 'equipa', areas: ['rh'], people: true })).status, 200);
  assert.equal(await status(igor, '/api/frota/overview'), 403);
  assert.equal(await status(igor, '/api/rh'), 200);
});

test('o que não vier no pedido fica como estava', async () => {
  const put = b => call('PUT', `/api/users/${igor.id}`, gestor, { name: 'Igor Teste', ...b });
  assert.equal((await put({})).status, 200);
  assert.deepEqual(await access(igor.id), ['equipa', 'rh', 1]);
  assert.equal((await put({ maintenance: 'admin' })).status, 200);
  assert.deepEqual(await access(igor.id), ['admin', 'rh', 1]);
  assert.equal((await put({ areas: ['conformidade', 'rh'] })).status, 200);
  assert.deepEqual(await access(igor.id), ['admin', 'conformidade,rh', 1]);
  assert.equal((await put({ people: false })).status, 200);
  assert.deepEqual(await access(igor.id), ['admin', 'conformidade,rh', 0]);
  assert.equal((await call('GET', '/api/users', igor)).status, 403);
  // Uma página antiga não muda os acessos.
  assert.equal((await put({ access: 'equipa', lodging: false })).status, 400);
  assert.deepEqual(await access(igor.id), ['admin', 'conformidade,rh', 0]);
});

test('ninguém se tranca fora', async () => {
  const self = b => call('PUT', `/api/users/${gestor.id}`, gestor, { name: 'Vasco', ...b });
  assert.deepEqual(Object.values(await self({ people: false })), [400, { error: 'Não pode tirar a gestão das pessoas à sua própria conta.' }]);
  assert.deepEqual(Object.values(await self({ active: false })), [400, { error: 'Não pode desativar a sua própria conta.' }]);
  // Fica sempre pelo menos uma conta ativa com a administração da manutenção.
  for (const u of [admin, igor]) assert.equal((await call('PUT', `/api/users/${u.id}`, gestor, { name: u.name, maintenance: 'equipa' })).status, 200);
  assert.deepEqual(Object.values(await self({ maintenance: 'equipa' })), [400, { error: 'Tem de existir pelo menos uma conta ativa com a administração da manutenção.' }]);
  assert.deepEqual(await access(gestor.id), ['admin', 'conformidade,frota,rh', 1]);
  // Mudar outras coisas na própria conta continua a dar.
  assert.equal((await self({ color: 'roxo' })).status, 200);
  assert.equal((await db.getRow('users', gestor.id)).color, 'roxo');
});
