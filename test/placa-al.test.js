// Tamanho da placa AL de cada casa (pequena, grande ou por indicar), numa base de dados de teste: na janela da casa,
// nas verificações (a equipa também, em várias casas de uma vez), no histórico, no painel, na ficha, na página da
// Placa AL e na folha para o Excel. Só nomes inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { api } from '../worker/api.js';
import { buildHouses, plateText } from '../public/js/alojamentos/regras.js';
import { renderDashboard, renderRecord, housesCsv, emptyHousesFilter } from '../public/js/alojamentos/views.js';
import { renderItemPage, filterIds, emptyItemFilter, checkRow } from '../public/js/alojamentos/marcar.js';
import { ITEM } from '../public/js/alojamentos/regras.js';

const env = { DB: fakeD1() };
const db = await openDb(env);

const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const vasco = await person('vasco', 'equipa');
const tiago = await person('tiago', 'admin');
const nuno = await person('nuno', 'nenhum', 'conformidade');

const house = (name, active = 1) => db.insert('houses', { name, active });
const vale = await house('Casa do Vale'), rio = await house('Casa do Rio'), ponte = await house('Casa da Ponte', 0);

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
const edit = (hid, user, b) => call('PUT', `/api/houses/${hid}`, user, b);
const checks = (user, b) => call('PUT', '/api/verificacoes', user, b);
const plateOf = async hid => (await db.first('SELECT al_plate FROM houses WHERE id = ?', hid)).al_plate;
const logOf = hid => db.all('SELECT item, kind, from_value, to_value, user_id, batch FROM house_check_log WHERE house_id = ? ORDER BY id', hid);
const plain = s => String(s).replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/\s+/g, ' ');

test('na janela da casa: pequena, grande ou por indicar; só muda o que vem, e fica no histórico', async () => {
  // A coluna nova acrescenta-se sozinha às bases de dados que já existem; as casas começam por indicar.
  assert.ok((await db.all('PRAGMA table_info(houses)')).some(c => c.name === 'al_plate'));
  assert.equal(await plateOf(vale), null);

  assert.equal((await edit(vale, nuno, { al_plate: 'grande' })).status, 200);
  assert.equal(await plateOf(vale), 'grande');
  const bad = await edit(vale, nuno, { al_plate: 'media' });
  assert.deepEqual([bad.status, bad.data.error], [400, 'Valor inválido em tamanho da placa AL.']);
  // Páginas abertas antes desta versão (sem o campo) não mexem no tamanho.
  assert.equal((await edit(vale, nuno, { name: 'Casa do Vale', notes: 'Chave no cofre.' })).status, 200);
  assert.equal(await plateOf(vale), 'grande');
  // A administração da manutenção também altera as casas; vazio volta a «por indicar».
  assert.equal((await edit(vale, tiago, { al_plate: '' })).status, 200);
  assert.equal(await plateOf(vale), null);
  assert.deepEqual((await logOf(vale)).filter(l => l.kind === 'placa').map(l => [l.item, l.from_value, l.to_value, l.user_id]),
    [[null, null, 'grande', nuno.id], [null, 'grande', null, tiago.id]]);

  // Casa nova já com o tamanho.
  const r = await call('POST', '/api/houses', nuno, { name: 'Casa do Moinho', al_plate: 'pequena' });
  assert.equal(r.status, 201);
  assert.equal(await plateOf(r.data.id), 'pequena');
});

test('nas verificações: a equipa escolhe o tamanho em várias casas de uma vez; só fica o que muda', async () => {
  const r = await checks(vasco, { item: 'placa_al', houses: [vale, rio], plate: 'pequena' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { changed: 2, rows: [], houses: [{ id: vale, al_plate: 'pequena' }, { id: rio, al_plate: 'pequena' }] });
  assert.deepEqual([await plateOf(vale), await plateOf(rio)], ['pequena', 'pequena']);
  const [a] = (await logOf(vale)).slice(-1), [b] = (await logOf(rio)).slice(-1);
  assert.deepEqual([a.item, a.kind, a.from_value, a.to_value, a.user_id], ['placa_al', 'placa', null, 'pequena', vasco.id]);
  assert.equal(a.batch, b.batch); // uma só ação

  // Outra vez o mesmo: nada muda e nada fica no histórico.
  const n = (await logOf(rio)).length;
  assert.deepEqual((await checks(vasco, { item: 'placa_al', houses: [vale, rio], plate: 'pequena' })).data, { changed: 0, rows: [], houses: [] });
  assert.equal((await logOf(rio)).length, n);

  // Estado e tamanho de uma vez (janela do quadro das casas).
  const both = await checks(nuno, { item: 'placa_al', houses: [rio], status: 'ok', note: '', plate: 'grande' });
  assert.deepEqual([both.data.changed, both.data.rows.map(x => x.status), both.data.houses], [1, ['ok'], [{ id: rio, al_plate: 'grande' }]]);
  assert.deepEqual((await logOf(rio)).slice(-2).map(l => [l.kind, l.to_value]), [['estado', 'ok'], ['placa', 'grande']]);

  // O tamanho só vem com a Placa AL, só pequena ou grande, e só em casas em uso.
  for (const [body, status, error] of [
    [{ item: 'extintor', houses: [rio], plate: 'grande' }, 400, 'Pedido inválido.'],
    [{ item: 'placa_al', houses: [rio], plate: 'enorme' }, 400, 'Valor inválido em tamanho da placa.'],
    [{ item: 'placa_al', houses: [ponte], plate: 'grande' }, 400, 'Uma das casas foi arquivada ou apagada entretanto. Atualize a página.'],
    [{ item: 'placa_al', houses: [rio] }, 400, 'Pedido inválido.'],
  ]) {
    const x = await checks(vasco, body);
    assert.deepEqual([x.status, x.data.error], [status, error], JSON.stringify(body));
  }
  assert.equal(await plateOf(rio), 'grande');

  // As listas das páginas trazem o tamanho.
  assert.equal((await call('GET', '/api/verificacoes', vasco)).data.houses.find(h => h.id === rio).al_plate, 'grande');
  assert.equal((await call('GET', '/api/alojamentos', nuno)).data.houses.find(h => h.id === rio).al_plate, 'grande');
  assert.equal((await call('GET', '/api/houses', tiago)).data.houses.find(h => h.id === rio).al_plate, 'grande');
  assert.equal((await call('GET', `/api/houses/${rio}`, vasco)).data.house.al_plate, 'grande');
});

test('nos ecrãs: ficha, painel, página da Placa AL e folha para o Excel', async () => {
  const d = (await call('GET', '/api/alojamentos', nuno)).data;
  const rows = buildHouses(d);

  const rec = plain(renderRecord(d, (await call('GET', `/api/alojamentos/casas/${rio}`, nuno)).data));
  for (const line of ['Placa grande', 'Mudar o tamanho', 'Tamanho da placa AL: por indicar → Pequena', 'Tamanho da placa AL: Pequena → Grande']) {
    assert.ok(rec.includes(line), line);
  }
  assert.ok(plain(renderRecord(d, (await call('GET', `/api/alojamentos/casas/${vale}`, nuno)).data)).includes('Placa pequena'));
  assert.ok(plain(renderDashboard(d, rows)).includes('vasco marcou o tamanho da placa AL: Pequena · 2 casas'));

  // Página da Placa AL: filtro do tamanho (com o número de casas) e o tamanho em cada casa; nos outros itens, nada disto.
  const f = { ...emptyItemFilter(), plate: 'pequena' };
  const ids = filterIds(rows, 'placa_al', f);
  assert.deepEqual(ids.map(hid => rows.find(r => r.h.id === hid).h.name), ['Casa do Moinho', 'Casa do Vale']);
  assert.equal(filterIds(rows, 'extintor', f).length, rows.length);
  const page = plain(renderItemPage({ item: 'placa_al', rows, full: true, base: 'alojamentos/verificar', f, sel: new Set(), ids }));
  for (const t of ['Todos os tamanhos', 'Placa pequena (2)', 'Placa grande (1)', 'Tamanho por indicar (0)']) assert.ok(page.includes(t), t);
  const other = String(renderItemPage({ item: 'extintor', rows, full: true, base: 'alojamentos/verificar', f: emptyItemFilter(), sel: new Set(), ids: filterIds(rows, 'extintor', emptyItemFilter()) }));
  assert.ok(!other.includes('vPlate') && !other.includes('a-plate'));
  const h = rows.find(r => r.h.id === rio).h;
  assert.ok(String(checkRow(h, ITEM.placa_al, null)).includes('data-action="a-plate"'));
  assert.ok(!String(checkRow(h, ITEM.extintor, null)).includes('a-plate'));
  assert.equal(plateText(null), 'Tamanho por indicar');

  // Folha para o Excel: o tamanho logo a seguir à Placa AL.
  const [head, ...lines] = housesCsv(rows, emptyHousesFilter()).replace(/^\uFEFF/, '').split('\r\n').map(l => l.split(';').map(c => c.replace(/^"|"$/g, '')));
  const col = head.indexOf('Tamanho da placa AL');
  assert.equal(head[col - 1], 'Placa AL');
  assert.deepEqual(lines.map(l => [l[0], l[col - 1], l[col]]), [
    ['Casa do Moinho', 'por verificar', 'Pequena'], ['Casa do Rio', 'OK', 'Grande'], ['Casa do Vale', 'por verificar', 'Pequena'],
  ]);
});
