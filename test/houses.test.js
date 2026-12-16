import test from 'node:test';
import assert from 'node:assert/strict';
import { sortHouses, zonesOf, filterHouses, filterActive, emptyHouseFilter, cleanZone, NO_ZONE } from '../public/js/houses.js';

const house = (id, name, extra = {}) => ({ id, name, address: null, zone: null, active: 1, open_tasks: 0, open_quotes: 0, ...extra });

test('ordem alfabética portuguesa: números por ordem, acentos e maiúsculas não contam', () => {
  const names = sortHouses([
    house(1, 'Atlântico Sul 10'), house(2, 'Atlântico Sul 2'), house(3, 'CASA OLIVA - Olhão 6p/3q'),
    house(4, 'Casa da Praça'), house(5, 'Álamo'), house(6, 'Alva'), house(7, 'Atlântico Sul 9'),
  ]).map(h => h.name);
  assert.deepEqual(names, ['Álamo', 'Alva', 'Atlântico Sul 2', 'Atlântico Sul 9', 'Atlântico Sul 10', 'Casa da Praça', 'CASA OLIVA - Olhão 6p/3q']);
});

test('zonas com o número de casas, juntando a mesma zona escrita de outra forma', () => {
  const zones = zonesOf([
    house(1, 'A', { zone: 'Vilamoura' }), house(2, 'B', { zone: ' vilamoura ' }), house(3, 'C', { zone: 'Quarteira' }),
    house(4, 'D', { zone: 'Olhão' }), house(5, 'E'), house(6, 'F', { zone: '  ' }),
  ]);
  assert.deepEqual(zones, [{ zone: 'Olhão', n: 1 }, { zone: 'Quarteira', n: 1 }, { zone: 'Vilamoura', n: 2 }]);
  assert.equal(cleanZone('  Vila   Real  '), 'Vila Real');
});

test('filtros da página Alojamentos', () => {
  const houses = [
    house(1, 'Alva', { zone: 'Vilamoura', open_tasks: 2 }),
    house(2, 'Golfinho', { zone: 'Quarteira', open_quotes: 1, address: 'Rua do Mar 5' }),
    house(3, 'Dunas', { al_number: '98765/AL' }),
    house(4, 'Forte Novo', { zone: 'Quarteira', open_tasks: 1, open_quotes: 3 }),
    house(5, 'Antiga', { zone: 'Vilamoura', active: 0, open_tasks: 1 }),
  ];
  const names = f => filterHouses(houses, { ...emptyHouseFilter(), ...f }).map(h => h.name);
  // Sem filtros: todas as ativas, por ordem alfabética (a arquivada fica escondida).
  assert.deepEqual(names({}), ['Alva', 'Dunas', 'Forte Novo', 'Golfinho']);
  // Pesquisa pelo nome, pela morada, pela zona ou pelo número de registo, sem ligar a acentos nem maiúsculas.
  assert.deepEqual(names({ q: 'golf' }), ['Golfinho']);
  assert.deepEqual(names({ q: 'rua do mar' }), ['Golfinho']);
  assert.deepEqual(names({ q: 'QUARTEIRA' }), ['Forte Novo', 'Golfinho']);
  assert.deepEqual(names({ q: 'vilamóura' }), ['Alva']);
  assert.deepEqual(names({ q: '98765' }), ['Dunas']);
  assert.deepEqual(names({ q: '98765/al' }), ['Dunas']);
  // Zona, sem zona e a mesma zona escrita de outra forma.
  assert.deepEqual(names({ zone: 'Quarteira' }), ['Forte Novo', 'Golfinho']);
  assert.deepEqual(names({ zone: 'quarteira ' }), ['Forte Novo', 'Golfinho']);
  assert.deepEqual(names({ zone: NO_ZONE }), ['Dunas']);
  // Com tarefas por fazer e com orçamentos em curso (podem juntar-se).
  assert.deepEqual(names({ tasks: true }), ['Alva', 'Forte Novo']);
  assert.deepEqual(names({ quotes: true }), ['Forte Novo', 'Golfinho']);
  assert.deepEqual(names({ tasks: true, quotes: true, zone: 'Quarteira' }), ['Forte Novo']);
  // Arquivadas: só aparecem quando se pedem.
  assert.deepEqual(names({ archived: true }), ['Antiga']);
  assert.equal(filterActive(emptyHouseFilter()), false);
  assert.equal(filterActive({ ...emptyHouseFilter(), q: '  ' }), false);
  assert.equal(filterActive({ ...emptyHouseFilter(), zone: NO_ZONE }), true);
});
