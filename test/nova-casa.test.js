// Casas acrescentadas e alteradas nos alojamentos, numa base de dados de teste: entram na mesma lista da manutenção,
// com as mesmas regras (nome único, zona escrita como as que já existem), e ficam no histórico dos alojamentos,
// venham dos alojamentos ou da manutenção.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';
import { buildHouses } from '../public/js/alojamentos/regras.js';
import { renderDashboard, renderRecord } from '../public/js/alojamentos/views.js';

const env = { DB: fakeD1() };
const db = await openDb(env);

const person = async (name, role, full = 0, lodging = 0) => db.getRow('users', await db.insert('users', { name, username: name, role, full_access: full, lodging_access: lodging }));
const equipa = await person('alex', 'equipa');
const admin = await person('isabel', 'admin');
const adminAl = await person('jorge', 'admin', 0, 1);
const total = await person('guilherme', 'admin', 1);
const diana = await person('diana', 'alojamentos', 0, 1);

await db.insert('houses', { name: 'Vila Sol', zone: 'Vilamoura', active: 1 });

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
const create = (user, b) => call('POST', '/api/alojamentos/casas', user, b);
const edit = (hid, user, b) => call('PUT', `/api/alojamentos/casas/${hid}`, user, b);
const houseRow = hid => db.first('SELECT name, zone, address, notes, active, al_number, al_notes FROM houses WHERE id = ?', hid);
const logOf = hid => db.all('SELECT item, kind, from_value, to_value, user_id, batch FROM house_check_log WHERE house_id = ? ORDER BY id', hid);
const plain = s => String(s).replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/\s+/g, ' ');

let nova; // a casa acrescentada pela Diana

test('nova casa nos alojamentos: entra na lista da manutenção, já com o número de registo e as notas', async () => {
  const r = await create(diana, { name: '  Casa Nova ', zone: 'vilamoura', address: 'Rua das Flores, 3', al_number: '12345 AL', al_notes: 'Licença em nome do proprietário' });
  assert.equal(r.status, 201);
  nova = r.data.id;
  assert.deepEqual(await houseRow(nova), {
    name: 'Casa Nova', zone: 'Vilamoura', address: 'Rua das Flores, 3', notes: null, active: 1,
    al_number: '12345/AL', al_notes: 'Licença em nome do proprietário',
  });
  // A mesma casa na manutenção.
  assert.ok((await call('GET', '/api/houses', admin)).data.houses.some(h => h.id === nova && h.name === 'Casa Nova'));
  assert.ok((await call('GET', '/api/me', equipa)).data.houses.some(h => h.id === nova));
  // No histórico: quem a acrescentou, com o nome.
  assert.deepEqual((await logOf(nova)).map(l => [l.item, l.kind, l.from_value, l.to_value, l.user_id]), [[null, 'criada', null, 'Casa Nova', diana.id]]);

  // Só com o nome também se cria.
  const so = await create(diana, { name: 'Casa Só Nome' });
  assert.equal(so.status, 201);
  assert.deepEqual(await houseRow(so.data.id), { name: 'Casa Só Nome', zone: null, address: null, notes: null, active: 1, al_number: null, al_notes: null });
});

test('o nome é obrigatório e não se repete (nem com outras maiúsculas, nem com uma casa da manutenção)', async () => {
  const before = (await db.first('SELECT COUNT(*) AS n FROM houses')).n;
  for (const name of ['casa nova', 'VILA SOL']) {
    assert.deepEqual(Object.values(await create(diana, { name })), [409, { error: 'Já existe uma casa com este nome.' }], name);
  }
  assert.deepEqual(Object.values(await create(diana, { name: '   ' })), [400, { error: 'Indique o nome da casa.' }]);
  assert.equal((await create(diana, {})).status, 400);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM houses')).n, before);
  assert.equal(await db.first(`SELECT 1 FROM house_check_log WHERE kind = 'criada' AND to_value IN ('casa nova', 'VILA SOL')`), null);
});

test('só quem tem acesso aos alojamentos acrescenta e altera casas aqui', async () => {
  for (const user of [equipa, admin]) {
    assert.equal((await create(user, { name: `Casa de ${user.name}` })).status, 403, user.name);
    assert.equal((await edit(nova, user, { name: 'Outro nome' })).status, 403, user.name);
  }
  for (const user of [adminAl, total]) assert.equal((await create(user, { name: `Casa de ${user.name}` })).status, 201, user.name);
  assert.equal((await edit(99999, diana, { name: 'Outra' })).status, 404);
});

test('dados da casa: o nome, a zona e a morada mudam também na manutenção e ficam no histórico (uma só ação)', async () => {
  const r = await edit(nova, diana, { name: 'Casa Nova do Mar', zone: 'Quarteira', address: '', al_number: '12345/AL', al_notes: 'Licença em nome do proprietário' });
  assert.equal(r.status, 200);
  assert.deepEqual(await houseRow(nova), {
    name: 'Casa Nova do Mar', zone: 'Quarteira', address: null, notes: null, active: 1, al_number: '12345/AL', al_notes: 'Licença em nome do proprietário',
  });
  const l = (await logOf(nova)).slice(1);
  assert.deepEqual(l.map(x => [x.kind, x.from_value, x.to_value, x.user_id]), [
    ['nome', 'Casa Nova', 'Casa Nova do Mar', diana.id], ['zona', 'Vilamoura', 'Quarteira', diana.id], ['morada', 'Rua das Flores, 3', null, diana.id],
  ]);
  assert.equal(new Set(l.map(x => x.batch)).size, 1);
  assert.equal((await call('GET', `/api/houses/${nova}`, admin)).data.house.name, 'Casa Nova do Mar');

  // Igual ao que já estava: nada fica no histórico.
  await edit(nova, diana, { name: 'Casa Nova do Mar', zone: 'quarteira', address: '', al_number: '12345 AL', al_notes: 'Licença em nome do proprietário' });
  assert.equal((await logOf(nova)).length, 4);

  // Nome de outra casa: recusado, e nada muda.
  assert.deepEqual(Object.values(await edit(nova, diana, { name: 'vila sol', zone: 'Albufeira' })), [409, { error: 'Já existe uma casa com este nome.' }]);
  assert.equal((await edit(nova, diana, { name: '' })).status, 400);
  assert.deepEqual([(await houseRow(nova)).name, (await houseRow(nova)).zone], ['Casa Nova do Mar', 'Quarteira']);
  assert.equal((await logOf(nova)).length, 4);

  // Uma página antiga ainda aberta (só o número e as notas): o nome, a zona e a morada ficam como estavam.
  await edit(nova, diana, { al_number: '999', al_notes: '' });
  const h = await houseRow(nova);
  assert.deepEqual([h.name, h.zone, h.al_number, h.al_notes], ['Casa Nova do Mar', 'Quarteira', '999/AL', null]); // «999» fica «999/AL»
  assert.deepEqual((await logOf(nova)).slice(4).map(x => [x.kind, x.to_value]), [['numero', '999/AL'], ['notas', null]]);
});

test('na manutenção: as casas novas e o nome, a zona e a morada que mudam também ficam no histórico', async () => {
  const r = await call('POST', '/api/houses', equipa, { name: 'Casa da Equipa', zone: 'VILAMOURA' });
  assert.equal(r.status, 201);
  const hid = r.data.id;
  assert.equal((await houseRow(hid)).zone, 'Vilamoura');
  assert.deepEqual((await logOf(hid)).map(l => [l.kind, l.to_value, l.user_id]), [['criada', 'Casa da Equipa', equipa.id]]);

  // As notas da manutenção não são do alojamento: não entram no histórico.
  await call('PUT', `/api/houses/${hid}`, admin, { name: 'Casa da Equipa 2', zone: 'Vilamoura', address: 'Rua Nova', notes: 'Chave no vizinho', active: true });
  assert.deepEqual((await logOf(hid)).slice(1).map(l => [l.kind, l.from_value, l.to_value, l.user_id]), [
    ['nome', 'Casa da Equipa', 'Casa da Equipa 2', admin.id], ['morada', null, 'Rua Nova', admin.id],
  ]);
  await call('PUT', `/api/houses/${hid}`, admin, { name: 'Casa da Equipa 2', zone: 'Vilamoura', address: 'Rua Nova', notes: 'Outra nota', active: true });
  assert.equal((await logOf(hid)).length, 3);
  // Nome repetido na manutenção: recusado, sem nada no histórico.
  assert.equal((await call('PUT', `/api/houses/${hid}`, admin, { name: 'Vila Sol', active: true })).status, 409);
  assert.equal((await logOf(hid)).length, 3);
  assert.equal((await houseRow(hid)).name, 'Casa da Equipa 2');
});

test('no painel e na ficha: «acrescentou a casa» e as mudanças dos dados da casa', async () => {
  const d = (await call('GET', '/api/alojamentos', diana)).data;
  const dash = plain(renderDashboard(d, buildHouses(d)));
  assert.match(dash, /isabel alterou os dados da casa · Casa da Equipa 2/);
  assert.match(dash, /alex acrescentou a casa · Casa da Equipa 2/);
  assert.match(dash, /diana acrescentou a casa · Casa Nova do Mar/);

  const rec = plain(renderRecord(d, (await call('GET', `/api/alojamentos/casas/${nova}`, diana)).data));
  for (const line of ['Casa acrescentada', 'Nome: Casa Nova → Casa Nova do Mar', 'Zona: Quarteira', 'Morada: apagada', 'Nº de registo: 999/AL', 'Notas do alojamento: apagadas']) {
    assert.ok(rec.includes(line), line);
  }
});
