import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/js/rules.js';

test('somar meses respeita o fim do mês', () => {
  assert.equal(R.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(R.addMonths('2024-02-29', 12), '2025-02-28');
  assert.equal(R.addYears('2026-11-01', 1), '2027-11-01');
});

test('IPO de ligeiro de passageiros: 4 anos, de 2 em 2 até aos 8, depois anual', () => {
  const reg = '2022-11-18';
  assert.equal(R.nextIpo(reg, 'ligeiro_passageiros', '2026-10-28'), '2026-11-18');
  assert.equal(R.nextIpo(reg, 'ligeiro_passageiros', '2026-11-18'), '2028-11-18');
  assert.equal(R.nextIpo(reg, 'ligeiro_passageiros', '2028-11-18'), '2030-11-18');
  assert.equal(R.nextIpo(reg, 'ligeiro_passageiros', '2030-11-18'), '2031-11-18');
});

test('IPO de ligeiro de mercadorias: 2 anos, depois anual', () => {
  assert.equal(R.nextIpo('2021-03-15', 'ligeiro_mercadorias', '2021-03-15'), '2023-03-15');
  assert.equal(R.nextIpo('2021-03-15', 'ligeiro_mercadorias', '2026-10-27'), '2027-03-15');
  assert.equal(R.nextIpo('2021-03-15', 'motociclo', '2026-10-27'), null);
});

test('IUC até ao fim do mês da matrícula; elétricos isentos', () => {
  assert.equal(R.nextIuc('2021-03-15', '2026-10-27'), '2027-03-31');
  assert.equal(R.nextIuc('2018-10-12', '2026-10-27'), '2026-10-31');
  assert.equal(R.nextIuc('2016-02-10', '2027-01-01'), '2027-02-28');
  assert.ok(R.iucExempt('Elétrico'));
  assert.ok(!R.iucExempt('Híbrido'));
});

test('próximo prazo depois de feito', () => {
  const v = { first_registration: '2021-03-15', category: 'ligeiro_mercadorias' };
  assert.deepEqual(R.nextDeadline({ type: 'seguro', due_date: '2026-11-01', repeat_months: 12 }, v, '2026-10-20', 68000), { due_date: '2027-11-01', due_km: null });
  assert.deepEqual(R.nextDeadline({ type: 'ipo', due_date: '2027-03-15' }, v, '2027-03-01', 70000), { due_date: '2028-03-15', due_km: null });
  assert.deepEqual(R.nextDeadline({ type: 'iuc', due_date: '2027-03-31' }, v, '2027-03-02', 70000), { due_date: '2028-03-31', due_km: null });
  assert.deepEqual(R.nextDeadline({ type: 'revisao', due_date: '2027-03-10', repeat_months: 12, repeat_km: 20000 }, v, '2027-02-01', 78500), { due_date: '2028-02-01', due_km: 98500 });
  assert.equal(R.nextDeadline({ type: 'renting', due_date: '2027-05-31' }, v, '2027-05-31', 1), null);
});
