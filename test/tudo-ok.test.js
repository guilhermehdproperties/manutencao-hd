// «Tudo OK» numa casa, numa base de dados de teste: o que passa a OK e o que fica como está, o histórico (uma só ação),
// quem pode usar e as casas arquivadas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';
import { ALL_OK_ITEMS } from '../public/js/alojamentos/regras.js';

const env = { DB: fakeD1() };
const db = await openDb(env);

const person = async (name, role, full = 0, lodging = 0) => db.getRow('users', await db.insert('users', { name, username: name, role, full_access: full, lodging_access: lodging }));
const equipa = await person('alex', 'equipa');
const admin = await person('isabel', 'admin');
const total = await person('guilherme', 'admin', 1);
const diana = await person('diana', 'alojamentos', 0, 1);

const house = (name, active = 1) => db.insert('houses', { name, active });
const mar = await house('Casa do Mar'), serra = await house('Casa da Serra'), velha = await house('Casa Velha', 0);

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
const allOk = (hid, user, b = {}) => call('POST', `/api/alojamentos/casas/${hid}/tudo-ok`, user, b);
const mark = (hid, item, b) => call('PUT', '/api/verificacoes', total, { item, houses: [hid], ...b });
const checksOf = async hid => Object.fromEntries((await db.all('SELECT item, status, note FROM house_checks WHERE house_id = ?', hid)).map(r => [r.item, [r.status, r.note]]));
const logOf = hid => db.all('SELECT item, kind, from_value, to_value, user_id, batch FROM house_check_log WHERE house_id = ? ORDER BY id', hid);

test('passam a OK os por verificar, em falta e a corrigir; o «não se aplica», as notas e o seguro ficam', async () => {
  await mark(mar, 'registo_al', { status: 'ok' });
  await mark(mar, 'placa_al', { status: 'na' });
  await mark(mar, 'extintor', { status: 'falta', note: 'Comprar na próxima ida' });
  await mark(mar, 'siba', { status: 'corrigir' });
  await mark(mar, 'manta', { note: 'Pedi ao proprietário' }); // só a nota: continua por verificar
  await mark(mar, 'seguro', { status: 'falta' });
  const before = (await logOf(mar)).length;

  const r = await allOk(mar, diana);
  assert.equal(r.status, 200);
  assert.equal(r.data.changed, 13); // 15 itens, menos o que já estava OK e o «não se aplica»
  assert.ok(r.data.rows.every(x => x.house_id === mar && x.status === 'ok' && x.updated_by === diana.id));

  const c = await checksOf(mar);
  assert.ok(ALL_OK_ITEMS.every(k => ['ok', 'na'].includes(c[k][0])), 'todos os itens verificados');
  assert.deepEqual(c.placa_al, ['na', null]);
  assert.deepEqual(c.extintor, ['ok', 'Comprar na próxima ida']);
  assert.deepEqual(c.manta, ['ok', 'Pedi ao proprietário']);
  assert.deepEqual(c.seguro, ['falta', null]); // o seguro vem das apólices

  // Histórico: uma linha por item, todas da mesma ação, com o estado de antes.
  const l = (await logOf(mar)).slice(before);
  assert.equal(l.length, 13);
  assert.equal(new Set(l.map(x => x.batch)).size, 1);
  assert.ok(l.every(x => x.kind === 'estado' && x.to_value === 'ok' && x.user_id === diana.id));
  const from = Object.fromEntries(l.map(x => [x.item, x.from_value]));
  assert.deepEqual([from.extintor, from.siba, from.manta, from.sinal_112], ['falta', 'corrigir', null, null]);
  assert.ok(!('registo_al' in from) && !('placa_al' in from) && !('seguro' in from));

  // Outra vez: nada muda e nada fica no histórico.
  const again = await allOk(mar, diana);
  assert.deepEqual([again.status, again.data.changed], [200, 0]);
  assert.equal((await logOf(mar)).length, before + 13);
});

test('com a lista da pergunta, só mudam esses itens', async () => {
  const r = await allOk(serra, total, { items: ['extintor', 'manta'] });
  assert.deepEqual([r.status, r.data.changed], [200, 2]);
  assert.deepEqual(Object.keys(await checksOf(serra)).sort(), ['extintor', 'manta']);
  assert.equal((await allOk(serra, total, { items: [] })).data.changed, 0);
  // Um item que entretanto alguém marcou «não se aplica» fica assim.
  await mark(serra, 'sinal_112', { status: 'na' });
  assert.equal((await allOk(serra, total, { items: ['sinal_112', 'placa_al'] })).data.changed, 1);
  assert.deepEqual((await checksOf(serra)).sinal_112, ['na', null]);
  // O seguro e itens que não existem não se pedem assim.
  for (const items of [['seguro'], ['inventado'], 'extintor', null]) {
    assert.equal((await allOk(serra, total, { items })).status, 400, JSON.stringify(items));
  }
});

test('só com acesso aos alojamentos; casas arquivadas ou que não existem são recusadas', async () => {
  for (const user of [equipa, admin]) assert.equal((await allOk(serra, user)).status, 403, user.name);
  const archived = await allOk(velha, total);
  assert.deepEqual([archived.status, archived.data.error], [400, 'Esta casa foi arquivada entretanto. Atualize a página.']);
  assert.equal((await allOk(99999, total)).status, 404);
  assert.equal((await allOk('abc', total)).status, 400);
  assert.equal(await db.first('SELECT 1 FROM house_checks WHERE house_id = ?', velha), null);
});

test('nas últimas alterações e na ficha, conta como uma só ação', async () => {
  const r = await allOk(serra, total);
  assert.equal(r.data.changed, 11); // os 15, menos o extintor, a manta, a placa AL (já OK) e o sinal 112 («não se aplica»)
  const d = (await call('GET', '/api/alojamentos', total)).data;
  const last = d.recent[0];
  assert.deepEqual([last.houses, last.house_id, last.kind, last.kind_max, last.to_value, last.to_value_max], [1, serra, 'estado', 'estado', 'ok', 'ok']);
  assert.notEqual(last.item, last.item_max); // vários itens
  const ficha = (await call('GET', `/api/alojamentos/casas/${serra}`, total)).data;
  assert.equal(ficha.log.filter(x => x.batch === ficha.log[0].batch).length, 11);
});
