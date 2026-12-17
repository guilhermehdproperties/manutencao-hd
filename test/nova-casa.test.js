// Casas acrescentadas, alteradas e arquivadas na página Alojamentos, numa base de dados de teste: uma só lista para a
// manutenção, a conformidade e os seguros, com as mesmas regras (nome único, zona escrita como as que já existem), e tudo
// no histórico da casa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';
import { buildHouses } from '../public/js/alojamentos/regras.js';
import { renderDashboard, renderRecord } from '../public/js/alojamentos/views.js';

const env = { DB: fakeD1() };
const db = await openDb(env);

const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const equipa = await person('alex', 'equipa');
const admin = await person('isabel', 'admin');
const adminAl = await person('jorge', 'admin', 'conformidade');
const total = await person('guilherme', 'admin', 'conformidade,frota,rh');
const diana = await person('diana', 'nenhum', 'conformidade');

const sol = await db.insert('houses', { name: 'Vila Sol', zone: 'Vilamoura', active: 1 });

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
const create = (user, b) => call('POST', '/api/houses', user, b);
const edit = (hid, user, b) => call('PUT', `/api/houses/${hid}`, user, b);
const list = async user => (await call('GET', '/api/houses', user)).data.houses;
const houseRow = hid => db.first('SELECT name, zone, address, notes, active, al_number FROM houses WHERE id = ?', hid);
const logOf = hid => db.all('SELECT item, kind, from_value, to_value, user_id, batch FROM house_check_log WHERE house_id = ? ORDER BY id', hid);
const plain = s => String(s).replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/\s+/g, ' ');

let nova; // a casa acrescentada pela Diana

test('casa nova: com a zona, a morada, o número de registo e as notas, na lista de todas as áreas e no histórico', async () => {
  const r = await create(diana, { name: '  Casa Nova ', zone: 'vilamoura', address: 'Rua das Flores, 3', al_number: '12345 AL', notes: 'Licença em nome do proprietário' });
  assert.equal(r.status, 201);
  nova = r.data.id;
  assert.deepEqual(await houseRow(nova), {
    name: 'Casa Nova', zone: 'Vilamoura', address: 'Rua das Flores, 3', notes: 'Licença em nome do proprietário', active: 1, al_number: '12345/AL',
  });
  // A mesma casa para a manutenção (lista e escolha nas tarefas) e para a conformidade.
  assert.ok((await list(admin)).some(h => h.id === nova && h.name === 'Casa Nova'));
  assert.ok((await call('GET', '/api/me', equipa)).data.houses.some(h => h.id === nova));
  assert.ok((await call('GET', '/api/alojamentos', diana)).data.houses.some(h => h.id === nova && h.notes === 'Licença em nome do proprietário'));
  // No histórico: quem a acrescentou, com o nome.
  assert.deepEqual((await logOf(nova)).map(l => [l.item, l.kind, l.from_value, l.to_value, l.user_id]), [[null, 'criada', null, 'Casa Nova', diana.id]]);

  // Só com o nome também se cria.
  const so = await create(diana, { name: 'Casa Só Nome' });
  assert.equal(so.status, 201);
  assert.deepEqual(await houseRow(so.data.id), { name: 'Casa Só Nome', zone: null, address: null, notes: null, active: 1, al_number: null });
});

test('o nome é obrigatório e não se repete (nem com outras maiúsculas)', async () => {
  const before = (await db.first('SELECT COUNT(*) AS n FROM houses')).n;
  for (const name of ['casa nova', 'VILA SOL']) {
    assert.deepEqual(Object.values(await create(diana, { name })), [409, { error: 'Já existe uma casa com este nome.' }], name);
  }
  assert.deepEqual(Object.values(await create(diana, { name: '   ' })), [400, { error: 'Indique o nome da casa.' }]);
  assert.equal((await create(diana, {})).status, 400);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM houses')).n, before);
  assert.equal(await db.first(`SELECT 1 FROM house_check_log WHERE kind = 'criada' AND to_value IN ('casa nova', 'VILA SOL')`), null);
});

test('acrescentam, alteram e arquivam a administração da manutenção e quem tem a conformidade; a equipa só vê a lista', async () => {
  for (const user of [admin, adminAl, total]) assert.equal((await create(user, { name: `Casa de ${user.name}` })).status, 201, user.name);
  const refused = 'Só a administração da manutenção e quem tem acesso à conformidade podem acrescentar, alterar ou arquivar casas.';
  assert.deepEqual(Object.values(await create(equipa, { name: 'Casa da Equipa' })), [403, { error: refused }]);
  assert.equal((await edit(nova, equipa, { name: 'Outro nome' })).status, 403);
  assert.equal((await edit(nova, equipa, { active: false })).status, 403);
  assert.equal((await houseRow(nova)).name, 'Casa Nova');
  assert.ok((await list(equipa)).some(h => h.id === nova));
  assert.equal((await edit(99999, diana, { name: 'Outra' })).status, 404);
  // A página de cada casa na manutenção não é da conformidade.
  assert.equal((await call('GET', `/api/houses/${nova}`, diana)).status, 403);
  assert.equal((await call('GET', `/api/houses/${nova}`, equipa)).status, 200);
  // Páginas abertas antes da página Alojamentos pedem para recarregar.
  const reload = [400, { error: 'A aplicação foi atualizada. Recarregue a página e tente outra vez.' }];
  assert.deepEqual(Object.values(await call('POST', '/api/alojamentos/casas', diana, { name: 'Casa Antiga' })), reload);
  assert.deepEqual(Object.values(await call('PUT', `/api/alojamentos/casas/${nova}`, diana, { al_number: '1', al_notes: '' })), reload);
  assert.equal(await db.first(`SELECT 1 FROM houses WHERE name = 'Casa Antiga'`), null);
});

test('dados da casa: o que muda fica no histórico (uma só ação) e o que não vier fica como estava', async () => {
  const r = await edit(nova, diana, { name: 'Casa Nova do Mar', zone: 'Quarteira', address: '', al_number: '12345/AL', notes: 'Licença em nome do proprietário' });
  assert.equal(r.status, 200);
  assert.deepEqual(await houseRow(nova), {
    name: 'Casa Nova do Mar', zone: 'Quarteira', address: null, notes: 'Licença em nome do proprietário', active: 1, al_number: '12345/AL',
  });
  const l = (await logOf(nova)).slice(1);
  assert.deepEqual(l.map(x => [x.kind, x.from_value, x.to_value, x.user_id]), [
    ['nome', 'Casa Nova', 'Casa Nova do Mar', diana.id], ['zona', 'Vilamoura', 'Quarteira', diana.id], ['morada', 'Rua das Flores, 3', null, diana.id],
  ]);
  assert.equal(new Set(l.map(x => x.batch)).size, 1);
  assert.equal((await call('GET', `/api/houses/${nova}`, admin)).data.house.name, 'Casa Nova do Mar');

  // Igual ao que já estava: nada fica no histórico.
  await edit(nova, diana, { name: 'Casa Nova do Mar', zone: 'quarteira', address: '', al_number: '12345 AL', notes: 'Licença em nome do proprietário' });
  assert.equal((await logOf(nova)).length, 4);

  // Nome de outra casa: recusado, e nada muda.
  assert.deepEqual(Object.values(await edit(nova, diana, { name: 'vila sol', zone: 'Albufeira' })), [409, { error: 'Já existe uma casa com este nome.' }]);
  assert.equal((await edit(nova, diana, { name: '' })).status, 400);
  assert.deepEqual([(await houseRow(nova)).name, (await houseRow(nova)).zone], ['Casa Nova do Mar', 'Quarteira']);
  assert.equal((await logOf(nova)).length, 4);

  // Uma página antiga da manutenção (sem o número de registo): o número fica; as notas mudam e ficam no histórico.
  await edit(nova, admin, { name: 'Casa Nova do Mar', zone: 'Quarteira', address: '', notes: '', active: true });
  assert.deepEqual([(await houseRow(nova)).al_number, (await houseRow(nova)).notes], ['12345/AL', null]);
  // Só o número: o resto fica como estava («999» fica «999/AL»).
  await edit(nova, adminAl, { al_number: '999' });
  const h = await houseRow(nova);
  assert.deepEqual([h.name, h.zone, h.al_number, h.notes, h.active], ['Casa Nova do Mar', 'Quarteira', '999/AL', null, 1]);
  assert.deepEqual((await logOf(nova)).slice(4).map(x => [x.kind, x.to_value, x.user_id]), [['notas', null, admin.id], ['numero', '999/AL', adminAl.id]]);
});

test('arquivar e voltar a usar: fica no histórico, e a casa continua na lista', async () => {
  const n = (await logOf(nova)).length;
  assert.equal((await edit(nova, adminAl, { active: false })).status, 200);
  assert.equal((await houseRow(nova)).active, 0);
  await edit(nova, adminAl, { active: false }); // já estava arquivada: nada de novo
  assert.equal((await edit(nova, diana, { active: true })).status, 200);
  assert.equal((await houseRow(nova)).active, 1);
  assert.deepEqual((await logOf(nova)).slice(n).map(x => [x.kind, x.user_id]), [['arquivada', adminAl.id], ['reativada', diana.id]]);
  // Arquivada continua na lista (em «Arquivadas»), com o que já tinha.
  await edit(sol, admin, { active: false });
  assert.deepEqual((await list(equipa)).find(h => h.id === sol), {
    id: sol, name: 'Vila Sol', zone: 'Vilamoura', address: null, notes: null, al_number: null, al_plate: null, active: 0, open_tasks: 0, quotes: 0, open_quotes: 0,
  });
  await edit(sol, admin, { active: true });

  // As casas não se apagam.
  assert.equal(api.match('DELETE', `/api/houses/${nova}`), null);
});

test('na lista: a manutenção recebe as tarefas e os orçamentos; a conformidade, a apólice do seguro em uso', async () => {
  // Uma apólice antiga, a que está em uso e outro seguro (que não é o obrigatório).
  await db.insert('insurance_policies', { house_id: nova, insurer: 'Seguradora Teste', start_date: '2024-01-01', end_date: '2025-01-01', auto_renew: 0 });
  const cur = await db.insert('insurance_policies', { house_id: nova, insurer: 'Seguradora Teste', start_date: '2026-01-01', end_date: '2099-01-01' });
  await db.insert('insurance_policies', { house_id: nova, type: 'outro', type_other: 'Recheio', insurer: 'Outra', start_date: '2026-01-01', end_date: '2100-01-01' });
  const byId = async user => new Map((await list(user)).map(h => [h.id, h]));
  const d = await byId(diana);
  assert.equal(d.get(nova).policy_id, cur);
  assert.equal(d.get(sol).policy_id, null);
  assert.equal('open_tasks' in d.get(nova), false);
  const e = (await byId(equipa)).get(nova);
  assert.equal('policy_id' in e, false);
  assert.equal(e.open_tasks, 0);
  const t = (await byId(total)).get(nova);
  assert.deepEqual([t.policy_id, t.open_tasks, t.open_quotes], [cur, 0, 0]);
});

test('no painel e na ficha: «acrescentou a casa», as mudanças dos dados, arquivar e voltar a usar', async () => {
  const d = (await call('GET', '/api/alojamentos', diana)).data;
  const dash = plain(renderDashboard(d, buildHouses(d)));
  for (const line of ['jorge arquivou a casa · Casa Nova do Mar', 'diana voltou a usar a casa · Casa Nova do Mar', 'isabel arquivou a casa · Vila Sol',
    'isabel voltou a usar a casa · Vila Sol', 'jorge alterou os dados da casa · Casa Nova do Mar', 'diana acrescentou a casa · Casa Nova do Mar']) {
    assert.ok(dash.includes(line), line);
  }

  const rec = plain(renderRecord(d, (await call('GET', `/api/alojamentos/casas/${nova}`, diana)).data));
  for (const line of ['Casa acrescentada', 'Nome: Casa Nova → Casa Nova do Mar', 'Zona: Quarteira', 'Morada: apagada', 'Nº de registo: 999/AL',
    'Notas: apagadas', 'Casa arquivada', 'Casa reativada']) {
    assert.ok(rec.includes(line), line);
  }
});
