// Seguradoras: o mesmo nome escrito de outra forma é a mesma seguradora. Nas Casas vê-se a seguradora de cada casa,
// e pode-se filtrar e pesquisar por ela; o servidor guarda a seguradora com a grafia que já existe nas apólices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';
import { cleanInsurer, insurerKey, insurersOf } from '../public/js/seguros/regras.js';
import { buildHouses } from '../public/js/alojamentos/regras.js';
import { filterRows, emptyHousesFilter, renderHousesPage, houseResults, housesCsv, NO_INSURER } from '../public/js/alojamentos/views.js';

test('a mesma seguradora escrita de outra forma', () => {
  assert.equal(cleanInsurer('  Caixa   Agrícola '), 'Caixa Agrícola');
  assert.equal(cleanInsurer(null), '');
  assert.equal(insurerKey(' AÇOREANA '), 'acoreana');
  assert.equal(insurerKey('Açoreana'), insurerKey('acoreana'));
  assert.notEqual(insurerKey('Allianz'), insurerKey('Ageas'));
  // Da que tem mais apólices para a que tem menos; cada uma com a grafia mais usada. As vazias não contam.
  const list = insurersOf([
    { insurer: 'Tranquilidade' }, { insurer: 'TRANQUILIDADE ' }, { insurer: ' Tranquilidade' },
    { insurer: 'Victoria' }, { insurer: 'Allianz' }, { insurer: '' }, { insurer: '  ' }, { insurer: null },
  ]);
  assert.deepEqual(list, [{ name: 'Tranquilidade', n: 3 }, { name: 'Allianz', n: 1 }, { name: 'Victoria', n: 1 }]);
  assert.deepEqual(insurersOf([]), []);
});

/* ---------- servidor e ecrã das Casas, numa base de dados de teste ---------- */

const env = { DB: fakeD1() };
const db = await openDb(env);
const person = async (name, role, full = 0, lodging = 0) => db.getRow('users', await db.insert('users', { name, username: name, role, full_access: full, lodging_access: lodging }));
const total = await person('guilherme', 'admin', 1);
const diana = await person('diana', 'alojamentos', 0, 1);

const house = async (name, zone, al_number = null) => db.insert('houses', { name, zone, al_number, active: 1 });
const vilaSol = await house('Vila Sol', 'Vilamoura', '111/AL');
const casaAzul = await house('Casa Azul', 'Lisboa');
const monteVerde = await house('Monte Verde', 'Lisboa');
const quintaNova = await house('Quinta Nova', 'Lisboa');
const praia = await house('Casa da Praia', 'Quarteira');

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
const policy = (house_id, insurer) => ({ house_id, insurer, start_date: '2026-01-01', end_date: '2030-12-31', payer: 'hd' });
const insurerOf = async pid => (await db.first('SELECT insurer FROM insurance_policies WHERE id = ?', pid)).insurer;

let azul;
test('o servidor guarda a seguradora com a grafia que já existe', async () => {
  const sol = (await call('POST', '/api/seguros', total, policy(vilaSol, 'Tranquilidade'))).data.id;
  assert.equal(await insurerOf(sol), 'Tranquilidade');
  azul = (await call('POST', '/api/seguros', diana, policy(casaAzul, '  TRANQUILIDADE '))).data.id;
  assert.equal(await insurerOf(azul), 'Tranquilidade');
  // Seguradora nova: só tira os espaços a mais. Sem seguradora: fica por indicar.
  const praiaId = (await call('POST', '/api/seguros', diana, policy(praia, ' Caixa   Agrícola'))).data.id;
  assert.equal(await insurerOf(praiaId), 'Caixa Agrícola');
  const verde = (await call('POST', '/api/seguros', total, policy(monteVerde, ''))).data.id;
  assert.equal(await insurerOf(verde), '');
  // Ao alterar uma apólice, o mesmo.
  assert.equal((await call('PUT', `/api/seguros/${praiaId}`, diana, policy(praia, 'caixa agricola'))).status, 200);
  assert.equal(await insurerOf(praiaId), 'Caixa Agrícola');
});

test('nas Casas: filtrar e pesquisar pela seguradora', async () => {
  const d = (await call('GET', '/api/alojamentos', diana)).data;
  const rows = buildHouses(d);
  const names = f => filterRows(rows, { ...emptyHousesFilter(), ...f }).map(r => r.h.name);
  assert.equal(names({}).length, 5);
  assert.deepEqual(names({ seguradora: 'tranquilidade' }), ['Casa Azul', 'Vila Sol']);
  assert.deepEqual(names({ seguradora: insurerKey('Caixa Agrícola') }), ['Casa da Praia']);
  // «Seguradora por indicar»: casas com apólice sem seguradora (a Quinta Nova não tem apólice).
  assert.deepEqual(names({ seguradora: NO_INSURER }), ['Monte Verde']);
  assert.deepEqual(names({ q: 'tranq' }), ['Casa Azul', 'Vila Sol']);
  assert.deepEqual(names({ q: 'AGRICOLA' }), ['Casa da Praia']);
  assert.deepEqual(names({ zone: 'Lisboa', seguradora: 'tranquilidade' }), ['Casa Azul']);
  assert.ok(names({}).includes('Quinta Nova') && quintaNova);
});

test('nas Casas: a seguradora de cada casa e a lista das seguradoras', async () => {
  const d = (await call('GET', '/api/alojamentos', diana)).data;
  const rows = buildHouses(d);
  const f = emptyHousesFilter();
  globalThis.matchMedia = () => ({ matches: true }); // computador
  const page = String(renderHousesPage(rows, f));
  assert.match(page, /id="aSeguradora"/);
  assert.match(page, /<option value="" selected>Todas as seguradoras<\/option>/);
  assert.match(page, /<option value="tranquilidade">Tranquilidade \(2\)<\/option>/);
  assert.match(page, /<option value="caixa agricola">Caixa Agrícola \(1\)<\/option>/);
  assert.match(page, new RegExp(`<option value="${NO_INSURER}">Seguradora por indicar \\(1\\)</option>`));
  assert.match(page, /placeholder="Pesquisar por casa, registo ou seguradora"/);

  // Uma seguradora que já não existe deixa de estar escolhida.
  const gone = { ...emptyHousesFilter(), seguradora: 'generali' };
  renderHousesPage(rows, gone);
  assert.equal(gone.seguradora, '');

  for (const wide of [true, false]) {
    globalThis.matchMedia = () => ({ matches: wide });
    const all = String(houseResults(rows, f));
    assert.match(all, /<b class="ins-co">Tranquilidade<\/b>/, `ecrã largo: ${wide}`);
    assert.match(all, /<span class="ins-co none">Seguradora por indicar<\/span>/);
    assert.equal(all.match(/class="ins-co/g).length, 4); // a Quinta Nova não tem apólice
    const found = String(houseResults(rows, { ...f, q: 'tranq' }));
    assert.match(found, /<b class="ins-co"><mark>Tranq<\/mark>uilidade<\/b>/);
    const one = String(houseResults(rows, { ...f, seguradora: 'tranquilidade' }));
    assert.match(one, /2 de 5 casas/);
    assert.match(one, /Limpar filtros/);
  }
  delete globalThis.matchMedia;

  // A folha para o Excel segue o filtro e já tem a coluna da seguradora.
  const csv = housesCsv(rows, { ...f, seguradora: 'tranquilidade' }).split('\r\n');
  assert.equal(csv.length, 3);
  assert.ok(csv.slice(1).every(l => l.includes('"Tranquilidade"')));
  assert.ok(azul);
});
