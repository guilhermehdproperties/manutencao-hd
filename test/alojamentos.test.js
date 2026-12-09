// Alojamentos: seguro de cada casa, estado da casa, «Tudo OK», progresso de cada item e número de registo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ITEMS, ITEM, TEAM_ITEMS, ALL_OK_ITEMS, itemsFor, canMark, insuranceOf, houseState, buildHouses, itemProgress, cleanAlNumber, repeatedNumbers, problemText,
  toMarkOk,
} from '../public/js/alojamentos/regras.js';

const today = '2026-12-07';
const policy = (id, house_id, extra = {}) => ({ id, house_id, type: 'multirriscos', status: 'ativa', auto_renew: 1, start_date: '2026-03-01', end_date: '2027-02-28', ...extra });
const checks = obj => new Map(Object.entries(obj).map(([k, status]) => [k, { status }]));
const allOk = (extra = {}) => checks({ ...Object.fromEntries(ITEMS.filter(i => i.key !== 'seguro').map(i => [i.key, 'ok'])), ...extra });

test('itens pela ordem do Excel: a equipa só vê e marca o que está na casa', () => {
  assert.equal(ITEMS.length, 16);
  assert.deepEqual(ITEMS.slice(0, 5).map(i => i.key), ['registo_al', 'seguro', 'livro_reclamacoes', 'livro_online', 'siba']);
  assert.equal(TEAM_ITEMS.length, 11);
  assert.ok(TEAM_ITEMS.includes('extintor') && !TEAM_ITEMS.includes('seguro') && !TEAM_ITEMS.includes('registo_al'));
  assert.equal(itemsFor(false).length, 11);
  assert.equal(itemsFor(true).length, 16);
  assert.equal(canMark(false, 'extintor'), true);
  assert.equal(canMark(false, 'registo_al'), false);
  assert.equal(canMark(true, 'registo_al'), true);
  assert.equal(canMark(true, 'nao_existe'), false);
  // Urgentes: seguro, registo, livro de reclamações, extintor, manta e primeiros socorros.
  assert.deepEqual(ITEMS.filter(i => i.urgent).map(i => i.key), ['registo_al', 'seguro', 'livro_reclamacoes', 'extintor', 'manta', 'primeiros_socorros']);
  // O seguro só se marca como "em falta"; o resto do estado vem das apólices.
  assert.deepEqual(ITEM.seguro.manual, ['falta']);
  assert.deepEqual(ITEM.extintor.manual, ['ok', 'falta', 'corrigir', 'na']);
});

test('seguro de cada casa: vem das apólices; sem apólice, em falta ou por verificar', () => {
  const P = [
    policy(1, 1), // válido
    policy(2, 2, { end_date: '2026-12-15' }), // acaba daqui a 8 dias
    policy(3, 3, { end_date: '2026-11-30' }), // renova-se sozinha e passou o fim
    policy(4, 4, { end_date: '2026-11-30', auto_renew: 0 }), // acabou
    policy(5, 5, { status: 'terminada' }), // só tinha uma, terminada
    policy(6, 6, { start_date: '2027-01-10', end_date: '2028-01-09' }), // ainda não começou
    policy(7, 7, { type: 'outro', type_other: 'Acidentes' }), // outro seguro não conta
  ];
  const st = (h, mark) => insuranceOf(h, P, mark, today).state;
  assert.equal(st(1), 'valido');
  assert.equal(st(2), 'a_acabar');
  assert.equal(st(3), 'por_registar');
  assert.equal(st(4), 'expirado');
  assert.equal(st(5), 'falta');
  assert.equal(st(6), 'falta');
  assert.equal(st(7), 'por_verificar');
  assert.equal(st(8), 'por_verificar');
  assert.equal(st(8, { status: 'falta' }), 'falta');
  // Com apólice válida, a marca "em falta" já não conta.
  assert.equal(st(1, { status: 'falta' }), 'valido');
  assert.equal(insuranceOf(1, P, null, today).policy.id, 1);
});

test('estado da casa: urgente, pendente, por verificar ou conforme', () => {
  const ok = { state: 'valido' };
  assert.equal(houseState(allOk(), ok).state, 'conforme');
  assert.equal(houseState(allOk(), { state: 'a_acabar' }).state, 'conforme');
  // Não se aplica conta como verificado.
  assert.equal(houseState(allOk({ placa_al: 'na' }), ok).state, 'conforme');

  // Um item por verificar.
  const one = allOk();
  one.delete('sinal_112');
  const r1 = houseState(one, ok);
  assert.equal(r1.state, 'por_verificar');
  assert.deepEqual(r1.unknown, ['sinal_112']);
  assert.equal(houseState(allOk(), { state: 'por_verificar' }).state, 'por_verificar');

  // Itens não urgentes em falta ou a corrigir: pendente (mesmo com outros por verificar).
  const r2 = houseState(checks({ placa_al: 'falta', sinal_112: 'corrigir' }), { state: 'por_verificar' });
  assert.equal(r2.state, 'pendente');
  assert.deepEqual(r2.pending, [{ key: 'placa_al', status: 'falta' }, { key: 'sinal_112', status: 'corrigir' }]);
  assert.equal(houseState(allOk(), { state: 'por_registar' }).state, 'pendente');

  // Urgentes: seguro expirado ou em falta, ou um item urgente em falta ou a corrigir.
  assert.equal(houseState(allOk(), { state: 'expirado' }).state, 'urgente');
  assert.equal(houseState(allOk(), { state: 'falta' }).state, 'urgente');
  for (const key of ['registo_al', 'livro_reclamacoes', 'extintor', 'manta', 'primeiros_socorros']) {
    assert.equal(houseState(allOk({ [key]: 'falta' }), ok).state, 'urgente', key);
    assert.equal(houseState(allOk({ [key]: 'corrigir' }), ok).state, 'urgente', key);
  }
  const r3 = houseState(allOk({ extintor: 'falta', placa_al: 'falta' }), { state: 'expirado' });
  assert.deepEqual(r3.urgent.map(problemText), ['Seguro expirado', 'Extintor em falta']);
  assert.deepEqual(r3.pending.map(problemText), ['Placa AL em falta']);
});

test('«Tudo OK»: tudo menos o seguro; o que está OK ou «não se aplica» fica', () => {
  assert.equal(ALL_OK_ITEMS.length, 15);
  assert.ok(!ALL_OK_ITEMS.includes('seguro'));
  assert.deepEqual(toMarkOk(new Map()), ALL_OK_ITEMS); // tudo por verificar
  assert.deepEqual(toMarkOk(allOk()), []);
  assert.deepEqual(toMarkOk(allOk({ placa_al: 'na', extintor: 'falta', siba: 'corrigir', seguro: 'falta' })), ['siba', 'extintor']);
  // Uma linha só com nota (sem estado) conta como por verificar.
  const noted = allOk();
  noted.set('manta', { status: null, note: 'Pedi' });
  assert.deepEqual(toMarkOk(noted), ['manta']);
  // Depois de «Tudo OK», a casa fica conforme se o seguro estiver válido (o «não se aplica» conta como verificado).
  const after = allOk({ placa_al: 'na' });
  assert.equal(houseState(after, { state: 'valido' }).state, 'conforme');
  assert.equal(houseState(after, { state: 'por_verificar' }).state, 'por_verificar');
});

test('todas as casas: só as que estão em uso, com o progresso de cada item', () => {
  const d = {
    today,
    houses: [{ id: 1, name: 'A', active: 1 }, { id: 2, name: 'B', active: 1 }, { id: 3, name: 'C', active: 0 }],
    policies: [policy(1, 1), policy(2, 2, { end_date: '2026-11-01', auto_renew: 0 })],
    checks: [
      { house_id: 1, item: 'extintor', status: 'ok' }, { house_id: 2, item: 'extintor', status: 'falta' },
      { house_id: 3, item: 'extintor', status: 'falta' }, { house_id: 1, item: 'manta', status: null, note: 'Pedi' },
    ],
  };
  const rows = buildHouses(d);
  assert.deepEqual(rows.map(r => r.h.name), ['A', 'B']);
  assert.equal(rows[0].state, 'por_verificar');
  assert.equal(rows[1].state, 'urgente');
  assert.deepEqual(itemProgress(rows, 'extintor'), { ok: 1, falta: 1, corrigir: 0, na: 0, none: 0, total: 2, done: 2 });
  assert.deepEqual(itemProgress(rows, 'manta'), { ok: 0, falta: 0, corrigir: 0, na: 0, none: 2, total: 2, done: 0 });
  assert.deepEqual(itemProgress(rows, 'seguro'), { ok: 1, falta: 1, corrigir: 0, na: 0, none: 0, total: 2, done: 2 });
});

test('número de registo: escrito sempre da mesma forma, e os repetidos', () => {
  assert.equal(cleanAlNumber('12345/AL'), '12345/AL');
  assert.equal(cleanAlNumber(' 12345/al '), '12345/AL');
  assert.equal(cleanAlNumber('104829 AL'), '104829/AL');
  assert.equal(cleanAlNumber('128762.0'), '128762/AL');
  assert.equal(cleanAlNumber('128762'), '128762/AL');
  assert.equal(cleanAlNumber(''), null);
  assert.equal(cleanAlNumber(null), null);
  assert.equal(cleanAlNumber('Em licenciamento'), 'Em licenciamento');
  const rep = repeatedNumbers([
    { id: 1, active: 1, al_number: '100/AL' }, { id: 2, active: 1, al_number: '100/AL' },
    { id: 3, active: 0, al_number: '200/AL' }, { id: 4, active: 1, al_number: '200/AL' }, { id: 5, active: 1, al_number: null },
  ]);
  assert.deepEqual([...rep.values()].map(l => l.map(h => h.id)), [[1, 2]]);
});
