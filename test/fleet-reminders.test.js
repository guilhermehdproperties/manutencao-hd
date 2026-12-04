import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueItems, upcomingItems, sentKey } from '../worker/fleet/reminders.js';

const s = { days_before: [2, 1], km_threshold: 1000 };
const rows = [
  { id: 1, vehicle_id: 1, plate: 'AL-09-RS', type: 'seguro', due_date: '2026-11-01', due_km: null, vkm: 78500 },
  { id: 2, vehicle_id: 1, plate: 'AL-09-RS', type: 'revisao', due_date: null, due_km: 79200, vkm: 78500 },
  { id: 3, vehicle_id: 1, plate: 'AL-09-RS', type: 'iuc', due_date: '2026-11-30', due_km: null, vkm: 78500 },
];
const pick = list => list.map(i => [i.r.id, i.key, i.offset]);

test('aviso de 2 dias e depois de 1 dia antes da data', () => {
  assert.deepEqual(pick(dueItems(rows, s, '2026-10-29')), [[2, 'km:79200', 0]]);
  assert.deepEqual(pick(dueItems(rows, s, '2026-10-30')), [[1, 'data:2026-11-01', 2], [2, 'km:79200', 0]]);
  assert.deepEqual(pick(dueItems(rows, s, '2026-10-31')), [[1, 'data:2026-11-01', 1], [2, 'km:79200', 0]]);
});

test('no próprio dia mantém o aviso de 1 dia (já enviado, por isso não repete)', () => {
  assert.deepEqual(pick(dueItems(rows, s, '2026-11-01')).filter(x => x[0] === 1), [[1, 'data:2026-11-01', 1]]);
});

test('depois da data não há avisos por email', () => {
  assert.equal(dueItems(rows, s, '2026-11-02').filter(i => i.r.id === 1).length, 0);
});

test('se o servidor esteve parado, só conta o aviso mais recente', () => {
  assert.deepEqual(pick(dueItems(rows, s, '2026-11-29')).filter(x => x[0] === 3), [[3, 'data:2026-11-30', 1]]);
});

test('prazo por km: aviso a 1000 km do limite, nada antes', () => {
  const far = [{ ...rows[1], vkm: 78000 }];
  assert.equal(dueItems(far, s, '2026-10-29').length, 0);
  assert.equal(dueItems(far, { ...s, km_threshold: 0 }, '2026-10-29').length, 0);
});

test('próximos envios, sem os que já saíram hoje', () => {
  const up = upcomingItems(rows, s, '2026-10-30', new Set([sentKey(1, 'data:2026-11-01', 2)]));
  assert.deepEqual(up.map(u => [u.deadline_id, u.date, u.offset]), [[1, '2026-10-31', 1], [3, '2026-11-28', 2], [3, '2026-11-29', 1]]);
});
