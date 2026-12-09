import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessOf, hasFull, mustFull, hasLodging, mustLodging, publicUser } from '../worker/roles.js';

const equipa = { id: 4, role: 'equipa', full_access: 0, active: 1 };
const admin = { id: 2, role: 'admin', full_access: 0, active: 1 };
const total = { id: 1, role: 'admin', full_access: 1, active: 1 };
const alojamentos = { id: 5, role: 'equipa', full_access: 0, lodging_access: 1, active: 1 };

test('tipos de acesso: equipa, administração da manutenção e acesso total', () => {
  assert.equal(accessOf(equipa), 'equipa');
  assert.equal(accessOf(admin), 'admin');
  assert.equal(accessOf(total), 'total');
  // A marca de acesso total numa conta da equipa não vale nada: o acesso total é sempre também administração.
  assert.equal(accessOf({ ...equipa, full_access: 1 }), 'equipa');
  assert.equal(hasFull({ ...equipa, full_access: 1 }), false);
});

test('só o acesso total entra na frota (e nos seguros)', () => {
  assert.equal(hasFull(total), true);
  assert.equal(hasFull(admin), false);
  assert.throws(() => mustFull(admin), e => e.status === 403);
  assert.throws(() => mustFull(equipa), e => e.status === 403);
  assert.doesNotThrow(() => mustFull(total));
});

test('a aplicação recebe o acesso total como verdadeiro ou falso, sem dados a mais', () => {
  const u = publicUser({ ...total, name: 'Teste', username: 'teste', color: 'azul', password_hash: 'x', salt: 'y' });
  assert.equal(u.full_access, true);
  assert.equal(publicUser(admin).full_access, false);
  assert.equal('password_hash' in u, false);
  assert.equal('salt' in u, false);
});

test('o acesso aos alojamentos abre os alojamentos (e os seguros), mas não a frota', () => {
  assert.equal(hasLodging(alojamentos), true);
  assert.equal(hasLodging({ ...admin, lodging_access: 1 }), true);
  assert.equal(hasLodging(total), true); // o acesso total inclui os alojamentos
  assert.equal(hasLodging(admin), false);
  assert.equal(hasLodging(equipa), false);
  assert.doesNotThrow(() => mustLodging(alojamentos));
  assert.throws(() => mustLodging(admin), e => e.status === 403);
  assert.equal(hasFull(alojamentos), false);
  assert.throws(() => mustFull(alojamentos), e => e.status === 403);
  assert.equal(accessOf(alojamentos), 'equipa');
  const u = publicUser({ ...alojamentos, name: 'Diana', username: 'diana', color: 'rosa' });
  assert.equal(u.lodging, true);
  assert.equal(u.full_access, false);
  assert.equal(publicUser(admin).lodging, false);
  assert.equal(publicUser(total).lodging, true);
});
