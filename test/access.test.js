import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasMaintenance, hasArea, areasOf, isAdmin, managesPeople, mustArea, mustAdmin, mustManagePeople, editsHouses, mustEditHouses, canOpen, publicUser } from '../worker/roles.js';

// Contas de exemplo: a manutenção (administração, equipa ou nenhuma), as outras áreas e a gestão das pessoas.
const equipa = { id: 4, role: 'equipa', areas: '', people_admin: 0, active: 1 };
const admin = { id: 2, role: 'admin', areas: '', people_admin: 0, active: 1 };
const tudo = { id: 1, role: 'admin', areas: 'conformidade,frota,rh', people_admin: 1, active: 1 };
const conformidade = { id: 5, role: 'nenhum', areas: 'conformidade', people_admin: 0, active: 1 };
const equipaFrota = { id: 6, role: 'equipa', areas: 'frota', people_admin: 0, active: 1 };
const soRh = { id: 7, role: 'nenhum', areas: 'rh', people_admin: 0, active: 1 };

test('manutenção: administração, equipa ou sem acesso', () => {
  assert.equal(hasMaintenance(admin), true);
  assert.equal(hasMaintenance(equipa), true);
  assert.equal(hasMaintenance(conformidade), false);
  assert.equal(hasMaintenance({ ...equipa, role: 'alojamentos' }), false); // um valor antigo não dá a manutenção
  assert.equal(hasArea(equipa, 'manutencao'), true);
  assert.equal(hasArea(conformidade, 'manutencao'), false);
  assert.equal(isAdmin(admin), true);
  assert.equal(isAdmin(equipa), false);
  assert.throws(() => mustAdmin(equipa), e => e.status === 403);
  assert.doesNotThrow(() => mustAdmin(admin));
});

test('as outras áreas vêm da lista da conta e só contam as que existem', () => {
  assert.deepEqual(areasOf(tudo), ['conformidade', 'frota', 'rh']);
  assert.deepEqual(areasOf({ areas: 'frota,xyz,,constructor,__proto__,rh' }), ['frota', 'rh']);
  assert.deepEqual(areasOf({}), []);
  assert.deepEqual(areasOf(null), []);
  assert.equal(hasArea(equipaFrota, 'frota'), true);
  assert.equal(hasArea(equipaFrota, 'rh'), false);
  assert.throws(() => mustArea(equipaFrota, 'rh'), e => e.status === 403 && /Recursos Humanos/.test(e.message));
  assert.throws(() => mustArea(equipa, 'conformidade'), e => e.status === 403 && /conformidade/.test(e.message));
  assert.doesNotThrow(() => mustArea(tudo, 'conformidade'));
  // A administração da manutenção não abre as outras áreas.
  assert.throws(() => mustArea(admin, 'frota'), e => e.status === 403);
});

test('gerir as pessoas é uma marca à parte das áreas', () => {
  assert.equal(managesPeople(tudo), true);
  assert.equal(managesPeople(admin), false);
  assert.throws(() => mustManagePeople(admin), e => e.status === 403);
  assert.doesNotThrow(() => mustManagePeople({ ...equipa, people_admin: 1 }));
});

test('o que cada conta pode pedir ao servidor', () => {
  const open = (u, list) => list.forEach(p => assert.equal(canOpen(u, p), true, `conta ${u.id}: ${p}`));
  const shut = (u, list) => list.forEach(p => assert.equal(canOpen(u, p), false, `conta ${u.id}: ${p}`));
  const always = ['/api/me', '/api/me/password', '/api/push/subscribe', '/api/push/unsubscribe', '/api/push/test'];
  const maintenance = ['/api/tasks', '/api/tasks/list', '/api/quotes', '/api/suppliers',
    '/api/spending', '/api/report', '/ficheiros/7', '/api/me/x', '/api/alojamentosx', '/api/segurosx', '/api/housesx', '/api/houses/3/x'];
  // Página Alojamentos (a lista das casas): para quem tem a manutenção ou a conformidade.
  const houses = ['/api/houses', '/api/houses/3'];
  const lodging = ['/api/alojamentos', '/api/alojamentos/casas/3', '/api/seguros', '/api/seguros/3/renovacoes', '/ficheiros/seguros/7'];
  const fleet = ['/api/frota/overview', '/api/frota', '/ficheiros/frota/7'];
  const hr = ['/api/rh', '/api/rh/trabalhadores'];
  const people = ['/api/users', '/api/users/3/invite'];

  open(tudo, [...always, ...maintenance, ...houses, ...lodging, ...fleet, ...hr, ...people, '/api/verificacoes']);
  open(conformidade, [...always, ...houses, ...lodging, '/api/verificacoes']);
  shut(conformidade, [...maintenance, ...fleet, ...hr, ...people]);
  open(equipaFrota, [...always, ...maintenance, ...houses, ...fleet, '/api/verificacoes']);
  shut(equipaFrota, [...lodging, ...hr, ...people]);
  open(soRh, [...always, ...hr]);
  shut(soRh, [...maintenance, ...houses, ...lodging, ...fleet, ...people, '/api/verificacoes']);
  shut({ ...soRh, areas: 'frota' }, houses);
  // A administração da manutenção não vê as pessoas; quem gere as pessoas vê-as, mesmo sem mais nada.
  shut(admin, people);
  open({ ...soRh, people_admin: 1 }, people);
  // Caminhos parecidos não enganam a regra (o «frotas» não é a frota: fica com a manutenção).
  assert.equal(canOpen(conformidade, '/api/frotas'), false);
  assert.equal(canOpen(equipa, '/api/frotas'), true);
  assert.equal(canOpen(equipa, '/api/usersx'), true);
  assert.equal(canOpen(soRh, '/api/rhx'), false);
});

test('casas: acrescentam, alteram e arquivam a administração da manutenção e quem tem a conformidade', () => {
  assert.equal(editsHouses(admin), true);
  assert.equal(editsHouses(conformidade), true);
  assert.equal(editsHouses({ ...equipa, areas: 'conformidade' }), true);
  assert.equal(editsHouses(equipa), false);
  assert.equal(editsHouses(equipaFrota), false);
  assert.equal(editsHouses(soRh), false);
  assert.throws(() => mustEditHouses(equipa), e => e.status === 403 && /conformidade/.test(e.message));
  assert.doesNotThrow(() => mustEditHouses(admin));
});

test('a aplicação recebe só o que precisa sobre a conta', () => {
  const u = publicUser({ ...tudo, name: 'Teste', username: 'teste', color: 'azul', pass: 'x', session_version: 3 });
  assert.deepEqual(u, { id: 1, name: 'Teste', username: 'teste', role: 'admin', color: 'azul', active: true, maintenance: true,
    areas: ['conformidade', 'frota', 'rh'], people: true });
  const c = publicUser({ ...conformidade, name: 'Duarte', username: 'duarte', color: 'rosa' });
  assert.equal(c.maintenance, false);
  assert.deepEqual(c.areas, ['conformidade']);
  assert.equal(c.people, false);
});
