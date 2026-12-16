// Verificações dos alojamentos numa base de dados de teste: quem marca o quê, muitas casas de uma vez,
// só se grava o que muda, histórico, e o que cada pessoa recebe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';

const env = { DB: fakeD1() };
const db = await openDb(env);

const person = async (name, role, areas = '') => ({ id: await db.insert('users', { name, username: name, role, areas }), name, role, areas, active: 1 });
const equipa = await person('alex', 'equipa');
const admin = await person('isabel', 'admin');
const total = await person('guilherme', 'admin', 'conformidade,frota,rh');

const house = (name, active = 1) => db.insert('houses', { name, active });
const mar = await house('Casa do Mar'), serra = await house('Casa da Serra'), velha = await house('Casa Velha', 0);
const many = [];
for (let i = 1; i <= 60; i++) many.push(await house(`Apartamento ${i}`));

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
const put = (user, b) => call('PUT', '/api/verificacoes', user, b);
const rows = () => db.all('SELECT house_id, item, status, note FROM house_checks ORDER BY house_id, item');
const log = () => db.all('SELECT house_id, item, kind, from_value, to_value, user_id, batch FROM house_check_log ORDER BY id');

test('a equipa marca o que está na casa, em várias casas de uma vez', async () => {
  const r = await put(equipa, { item: 'extintor', houses: [mar, serra], status: 'ok' });
  assert.equal(r.status, 200);
  assert.equal(r.data.changed, 2);
  assert.deepEqual(r.data.rows.map(x => [x.house_id, x.status, x.updated_by]), [[mar, 'ok', equipa.id], [serra, 'ok', equipa.id]]);
  assert.deepEqual(await rows(), [{ house_id: mar, item: 'extintor', status: 'ok', note: null }, { house_id: serra, item: 'extintor', status: 'ok', note: null }]);
  const l = await log();
  assert.equal(l.length, 2);
  assert.equal(l[0].batch, l[1].batch); // a mesma ação
  assert.deepEqual([l[0].kind, l[0].from_value, l[0].to_value, l[0].user_id], ['estado', null, 'ok', equipa.id]);
});

test('o que não muda não se grava nem fica no histórico', async () => {
  const r = await put(equipa, { item: 'extintor', houses: [mar, serra], status: 'ok' });
  assert.equal(r.data.changed, 0);
  assert.equal((await log()).length, 2);
});

test('a documentação e o seguro só com a conformidade; o seguro só se marca em falta', async () => {
  for (const user of [equipa, admin]) {
    const r = await put(user, { item: 'registo_al', houses: [mar], status: 'ok' });
    assert.equal(r.status, 403);
  }
  assert.equal((await put(total, { item: 'registo_al', houses: [mar], status: 'ok' })).status, 200);
  assert.equal((await put(total, { item: 'seguro', houses: [mar], status: 'ok' })).status, 400);
  assert.equal((await put(total, { item: 'seguro', houses: [mar], status: 'falta' })).status, 200);
  assert.equal((await put(total, { item: 'inventado', houses: [mar], status: 'ok' })).status, 400);
  assert.equal((await put(equipa, { item: 'extintor', houses: [mar], status: 'perdido' })).status, 400);
});

test('casas arquivadas ou que não existem são recusadas, e nada fica a meio', async () => {
  const r = await put(total, { item: 'manta', houses: [mar, velha], status: 'ok' });
  assert.equal(r.status, 400);
  assert.equal((await put(total, { item: 'manta', houses: [99999], status: 'ok' })).status, 400);
  assert.equal((await put(total, { item: 'manta', houses: [], status: 'ok' })).status, 400);
  assert.equal((await put(total, { item: 'manta', houses: [mar] })).status, 400); // nem estado nem nota
  assert.equal((await rows()).filter(x => x.item === 'manta').length, 0);
});

test('a nota muda sem mexer no estado; sem estado nem nota, a linha sai', async () => {
  await put(equipa, { item: 'manta', houses: [mar], status: 'falta' });
  const r = await put(equipa, { item: 'manta', houses: [mar], note: 'Pedi ao fornecedor' });
  assert.equal(r.data.rows[0].status, 'falta');
  assert.deepEqual((await rows()).find(x => x.item === 'manta'), { house_id: mar, item: 'manta', status: 'falta', note: 'Pedi ao fornecedor' });
  const l = await log();
  assert.deepEqual(l.slice(-1).map(x => [x.kind, x.to_value]), [['nota', 'Pedi ao fornecedor']]);
  await put(equipa, { item: 'manta', houses: [mar], status: null });
  assert.equal((await rows()).find(x => x.item === 'manta').status, null);
  await put(equipa, { item: 'manta', houses: [mar], note: '' });
  assert.equal((await rows()).find(x => x.item === 'manta'), undefined);
});

test('60 casas de uma vez (várias consultas, por causa do limite da D1)', async () => {
  const r = await put(equipa, { item: 'sinal_112', houses: many, status: 'falta', note: 'Comprar sinal' });
  assert.equal(r.status, 200);
  assert.equal(r.data.changed, 60);
  assert.equal((await rows()).filter(x => x.item === 'sinal_112' && x.status === 'falta' && x.note === 'Comprar sinal').length, 60);
  const l = (await log()).filter(x => x.item === 'sinal_112');
  assert.equal(l.length, 120); // estado e nota de cada casa
  assert.equal(new Set(l.map(x => x.batch)).size, 1);
});

test('cada pessoa recebe o que pode ver', async () => {
  const team = await call('GET', '/api/verificacoes', equipa);
  assert.equal(team.status, 200);
  assert.ok(team.data.houses.every(h => h.active));
  assert.ok(!team.data.houses.some(h => h.id === velha));
  assert.ok(team.data.checks.every(c => !['registo_al', 'seguro'].includes(c.item)));
  assert.ok(team.data.checks.some(c => c.item === 'extintor'));

  assert.equal((await call('GET', '/api/alojamentos', equipa)).status, 403);
  assert.equal((await call('GET', '/api/alojamentos', admin)).status, 403);
  const all = await call('GET', '/api/alojamentos', total);
  assert.equal(all.status, 200);
  assert.ok(all.data.checks.some(c => c.item === 'registo_al'));
  // Últimas mudanças: uma linha por ação, a mais recente primeiro.
  assert.equal(all.data.recent[0].houses, 60);
  assert.equal(all.data.recent[0].item, 'sinal_112');

  // A página da casa (manutenção) traz o que está na casa, para toda a gente.
  const page = await call('GET', `/api/houses/${mar}`, equipa);
  assert.ok(page.data.checks.some(c => c.item === 'extintor' && c.status === 'ok'));
  assert.ok(!page.data.checks.some(c => c.item === 'registo_al'));
});

test('número de registo e notas da casa, com histórico', async () => {
  assert.equal((await call('PUT', `/api/houses/${mar}`, equipa, { al_number: '1/AL' })).status, 403);
  const r = await call('PUT', `/api/houses/${mar}`, total, { al_number: '12345 al', notes: 'Licença em nome do proprietário' });
  assert.equal(r.status, 200);
  const h = await db.getRow('houses', mar);
  assert.equal(h.al_number, '12345/AL');
  assert.equal(h.notes, 'Licença em nome do proprietário');
  const card = await call('GET', `/api/alojamentos/casas/${mar}`, total);
  assert.deepEqual(card.data.log.slice(0, 2).map(x => x.kind).sort(), ['notas', 'numero']);
  assert.equal(card.data.log[0].user_name, 'guilherme');
});

test('uma casa arquivada sai das verificações, com as marcas e o histórico guardados', async () => {
  const before = (await rows()).filter(r => r.house_id === serra).length;
  assert.ok(before > 0);
  assert.equal((await call('PUT', `/api/houses/${serra}`, admin, { active: false })).status, 200);
  assert.equal((await db.getRow('houses', serra)).active, 0);
  assert.ok(!(await call('GET', '/api/verificacoes', equipa)).data.houses.some(h => h.id === serra));
  assert.equal((await rows()).filter(r => r.house_id === serra).length, before);
});
