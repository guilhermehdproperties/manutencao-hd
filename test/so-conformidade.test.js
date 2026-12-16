// Conta só com a Conformidade e seguros numa base de dados de teste, com o servidor inteiro (como na Cloudflare, com a sessão
// da pessoa): entra na conformidade, nas verificações, nos seguros e na página Alojamentos (a lista das casas), e em mais
// nada (manutenção, frota, RH, pessoas); não recebe tarefas nem os avisos das tarefas; quem gere as pessoas dá-lhe ou
// tira-lhe a manutenção.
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

const person = async (name, role, areas = '', people = 0) =>
  db.getRow('users', await db.insert('users', { name, username: name, role, areas, people_admin: people }));
const gestor = await person('vasco', 'admin', 'conformidade,frota,rh', 1);
const admin = await person('nuno', 'admin');
const tiago = await person('tiago', 'equipa');
const bruno = await person('bruno', 'nenhum', 'conformidade');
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

test('entra na conformidade, nas verificações e nos seguros', async () => {
  assert.equal((await call('GET', '/api/alojamentos', bruno)).status, 200);
  const ficha = await call('GET', `/api/alojamentos/casas/${mar}`, bruno);
  assert.equal(ficha.status, 200);
  assert.equal(ficha.data.maintenance, null); // sem o que está em curso na manutenção
  assert.deepEqual((await call('GET', `/api/alojamentos/casas/${mar}`, gestor)).data.maintenance, { open_tasks: 0, open_quotes: 0 });
  assert.equal((await call('PUT', `/api/houses/${mar}`, bruno, { al_number: '123/AL' })).status, 200);
  assert.equal((await call('GET', '/api/verificacoes', bruno)).status, 200);
  assert.equal((await call('PUT', '/api/verificacoes', bruno, { item: 'registo_al', houses: [mar], status: 'ok' })).status, 200);
  assert.equal((await call('POST', `/api/alojamentos/casas/${mar}/tudo-ok`, bruno, {})).data.changed, 14); // «Tudo OK»
  assert.equal((await call('GET', '/api/seguros/definicoes', bruno)).status, 200);
  assert.equal((await call('GET', '/ficheiros/seguros/999', bruno)).status, 404); // pode abrir (este documento é que não existe)
  assert.equal((await call('POST', '/api/push/test', bruno)).status, 200);
  const me = await call('GET', '/api/me', bruno);
  assert.equal(me.status, 200);
  assert.deepEqual([me.data.user.maintenance, me.data.user.areas, me.data.user.people], [false, ['conformidade'], false]);
  assert.deepEqual([me.data.houses, me.data.suppliers], [[], []]); // as casas e os fornecedores são dos ecrãs da manutenção
  assert.equal((await call('GET', '/api/me', admin)).data.houses.length, 1);
});

test('na página Alojamentos vê, acrescenta e altera as casas (a mesma lista da manutenção)', async () => {
  assert.ok((await call('GET', '/api/houses', bruno)).data.houses.some(x => x.id === mar && x.policy_id === null && !('open_tasks' in x)));
  const r = await call('POST', '/api/houses', bruno, { name: 'Casa do Bruno', zone: 'Vilamoura', al_number: '777' });
  assert.equal(r.status, 201);
  assert.equal((await call('PUT', `/api/houses/${r.data.id}`, bruno, { name: 'Casa do Bruno 2', zone: 'Vilamoura', al_number: '777/AL' })).status, 200);
  const h = (await call('GET', `/api/alojamentos/casas/${r.data.id}`, bruno)).data.house;
  assert.deepEqual([h.name, h.zone, h.al_number], ['Casa do Bruno 2', 'Vilamoura', '777/AL']);
  // A manutenção vê a casa nova, com o nome novo.
  assert.ok((await call('GET', '/api/houses', admin)).data.houses.some(x => x.id === r.data.id && x.name === 'Casa do Bruno 2'));
});

test('não entra na manutenção, na frota, nos RH nem nas pessoas (nem nos documentos dos orçamentos)', async () => {
  const blocked = [
    ['GET', '/api/tasks?from=2026-12-01&to=2026-12-31'], ['GET', '/api/tasks/list'], ['POST', '/api/tasks', { title: 'Teste', due_date: '2026-12-10' }],
    ['GET', '/api/quotes'], ['GET', '/api/suppliers'], ['GET', '/api/spending?year=2026'], ['GET', '/api/report'],
    ['GET', '/api/users'], ['POST', '/api/users', { name: 'Outra Pessoa', maintenance: 'equipa' }],
    ['GET', '/api/frota/overview'], ['GET', '/api/frota/history'], ['GET', '/api/rh'],
  ];
  for (const [method, path, b] of blocked) {
    const r = await call(method, path, bruno, b);
    assert.deepEqual([r.status, r.data.error], [403, 'Esta conta não tem acesso a esta parte da aplicação.'], `${method} ${path}`);
  }
  // A página de cada casa na manutenção também não.
  assert.deepEqual(Object.values(await call('GET', `/api/houses/${mar}`, bruno)), [403, { error: 'Esta conta não tem acesso à manutenção.' }]);
  assert.deepEqual(Object.values(await call('GET', '/ficheiros/1', bruno)), [403, 'Sem acesso.']);
  assert.deepEqual(Object.values(await call('GET', '/ficheiros/frota/1', bruno)), [403, 'Sem acesso.']);
  assert.equal(await db.first(`SELECT 1 FROM users WHERE name = 'Outra Pessoa'`), null);
  // As outras contas continuam a entrar na manutenção.
  assert.equal((await call('GET', '/api/houses', tiago)).status, 200);
  assert.equal((await call('GET', '/api/quotes', tiago)).status, 200);
});

test('não recebe tarefas nem os avisos das tarefas para todos', async () => {
  const today = todayLisbon();
  const no = await call('POST', '/api/tasks', admin, { title: 'Pintar o muro', due_date: today, assignee_id: bruno.id });
  assert.deepEqual([no.status, no.data.error], [400, 'Escolha para quem é a tarefa.']);
  const all = await call('POST', '/api/tasks', admin, { title: 'Limpar a piscina', due_date: today, assignee_id: 'todos' });
  assert.equal(all.status, 201);
  // O aviso das tarefas do dia (às 8h) vai para a equipa, não para quem não tem a manutenção.
  await morningReminders(db, env, new Date(`${today}T10:00:00Z`));
  const told = (await db.all(`SELECT DISTINCT user_id FROM notify_log WHERE task_id = ?`, all.data.id)).map(r => r.user_id);
  assert.deepEqual(told, [tiago.id]);
});

test('quem gere as pessoas dá-lhe a manutenção e tira-lha', async () => {
  const put = b => call('PUT', `/api/users/${bruno.id}`, gestor, { name: 'Bruno', ...b });
  assert.equal((await put({ maintenance: 'equipa' })).status, 200);
  assert.equal((await call('GET', '/api/quotes', bruno)).status, 200); // já entra na manutenção
  assert.equal((await call('GET', '/api/alojamentos', bruno)).status, 200); // e continua na conformidade
  // Uma tarefa de hoje que ficou com a pessoa (como se lhe tivesse sido dada antes).
  const today = todayLisbon();
  const regar = await db.insert('tasks', { title: 'Regar o jardim', due_date: today, assignee_id: bruno.id });
  assert.equal((await put({ maintenance: 'nenhum' })).status, 200);
  assert.equal((await call('GET', '/api/quotes', bruno)).status, 403);
  // Sem a manutenção, já não recebe o aviso das tarefas que ainda tinha (não as pode abrir).
  await morningReminders(db, env, new Date(`${today}T10:00:00Z`));
  assert.deepEqual(await db.all('SELECT user_id FROM notify_log WHERE task_id = ?', regar), []);
  // Sem a manutenção, tem de ficar com alguma área.
  assert.deepEqual(Object.values(await put({ maintenance: 'nenhum', areas: [] })), [400, { error: 'Escolha pelo menos uma área para esta pessoa.' }]);
  assert.equal((await call('GET', '/api/alojamentos', bruno)).status, 200);
});
