import test from 'node:test';
import assert from 'node:assert/strict';
import {
  policyState, houseCover, replacedIds, dueNotice, dueNotices, noticeKey, noticeText, nextPeriod, costsByYear, allPeriods,
} from '../public/js/seguros/regras.js';

const TODAY = '2026-12-04';
const policy = (id, extra = {}) => ({
  id, house_id: 1, type: 'multirriscos', type_other: null, status: 'ativa', auto_renew: 1,
  start_date: '2026-06-01', end_date: '2027-05-31', premium: 300, payer: 'hd', ...extra,
});

test('estado de uma apólice', () => {
  assert.equal(policyState(policy(1), TODAY), 'em_vigor');
  assert.equal(policyState(policy(1, { end_date: '2026-12-19' }), TODAY), 'a_renovar'); // 15 dias
  assert.equal(policyState(policy(1, { end_date: '2026-12-20' }), TODAY), 'em_vigor'); // 16 dias
  assert.equal(policyState(policy(1, { end_date: '2026-12-04' }), TODAY), 'a_renovar'); // acaba hoje
  assert.equal(policyState(policy(1, { end_date: '2026-12-03' }), TODAY), 'por_registar');
  assert.equal(policyState(policy(1, { end_date: '2026-12-03', auto_renew: 0 }), TODAY), 'expirada');
  assert.equal(policyState(policy(1, { start_date: '2027-01-01', end_date: '2027-12-31' }), TODAY), 'futura');
  assert.equal(policyState(policy(1, { status: 'terminada' }), TODAY), 'terminada');
  assert.equal(policyState(policy(1), TODAY, true), 'substituida');
});

test('seguro obrigatório de cada casa', () => {
  assert.equal(houseCover(1, [], TODAY).status, 'sem');
  assert.equal(houseCover(1, [policy(1)], TODAY).status, 'ok');
  assert.equal(houseCover(2, [policy(1)], TODAY).status, 'sem'); // a apólice é de outra casa
  assert.equal(houseCover(1, [policy(1, { type: 'outro', type_other: 'Acidentes pessoais' })], TODAY).status, 'sem'); // não é o obrigatório
  assert.equal(houseCover(1, [policy(1, { end_date: '2026-12-10' })], TODAY).status, 'a_renovar');
  assert.equal(houseCover(1, [policy(1, { end_date: '2026-11-30' })], TODAY).status, 'por_registar');
  assert.equal(houseCover(1, [policy(1, { end_date: '2026-11-30', auto_renew: 0 })], TODAY).status, 'sem');
  assert.equal(houseCover(1, [policy(1, { status: 'terminada' })], TODAY).status, 'sem');
  // Só uma apólice que ainda não começou: hoje a casa está sem seguro.
  assert.equal(houseCover(1, [policy(1, { start_date: '2026-12-10', end_date: '2027-12-09' })], TODAY).status, 'sem');
  // A atual acaba daqui a 6 dias, mas a seguinte já está registada: a casa fica coberta.
  const r = houseCover(1, [policy(1, { end_date: '2026-12-10' }), policy(2, { start_date: '2026-12-11', end_date: '2027-12-10' })], TODAY);
  assert.deepEqual([r.status, r.policy.id], ['ok', 2]);
});

test('apólice substituída por outra da mesma casa e do mesmo seguro', () => {
  const list = [
    policy(1, { end_date: '2026-12-10' }),
    policy(2, { start_date: '2026-12-11', end_date: '2027-12-10' }),
    policy(3, { type: 'outro', type_other: 'Acidentes pessoais', end_date: '2026-12-10' }),
    policy(4, { house_id: 2, end_date: '2026-12-10' }),
  ];
  assert.deepEqual([...replacedIds(list)], [1]);
  assert.deepEqual([...replacedIds([...list, policy(5, { type: 'outro', type_other: ' acidentes PESSOAIS', end_date: '2027-12-10' })])], [1, 3]);
});

test('avisos: 15 e 3 dias antes; depois do fim, uma vez por semana', () => {
  const at = end => dueNotice(policy(1, { end_date: end }), TODAY);
  assert.equal(at('2026-12-20'), null); // 16 dias
  assert.deepEqual(at('2026-12-19'), { step: 15, left: 15 });
  assert.deepEqual(at('2026-12-14'), { step: 15, left: 10 }); // se falhou no dia, sai depois (uma só vez)
  assert.deepEqual(at('2026-12-07'), { step: 3, left: 3 });
  assert.deepEqual(at('2026-12-04'), { step: 3, left: 0 });
  assert.deepEqual(at('2026-12-03'), { step: -1, left: -1 });
  assert.deepEqual(at('2026-11-27'), { step: -1, left: -7 });
  assert.deepEqual(at('2026-11-26'), { step: -2, left: -8 });
  assert.deepEqual(at('2026-11-20'), { step: -2, left: -14 });
  assert.deepEqual(at('2026-11-19'), { step: -3, left: -15 });
});

test('avisos de hoje: sem as terminadas, as substituídas e as que ainda não começaram', () => {
  const list = [
    policy(1, { end_date: '2026-12-07' }),
    policy(2, { end_date: '2026-12-06', status: 'terminada' }),
    policy(3, { house_id: 3, end_date: '2026-12-05' }),
    policy(4, { house_id: 3, start_date: '2026-12-06', end_date: '2027-12-05' }),
    policy(5, { house_id: 4, end_date: '2026-11-01', auto_renew: 0 }),
    policy(6, { house_id: 5, start_date: '2026-12-20', end_date: '2026-12-10' }),
  ];
  const due = dueNotices(list, TODAY);
  assert.deepEqual(due.map(n => [n.p.id, n.step, n.key]), [[5, -5, noticeKey(5, '2026-11-01', -5)], [1, 3, '1|2026-12-07|3']]);
});

test('frases dos avisos', () => {
  const p = policy(1, { end_date: '2026-12-07' });
  assert.equal(noticeText(p, 3, 'Casa da Praia'), 'Casa da Praia: o seguro multirriscos renova-se daqui a 3 dias (07/12/2026). Confirme o novo prémio e registe a renovação.');
  assert.equal(noticeText({ ...p, auto_renew: 0 }, 1, 'Casa da Praia'), 'Casa da Praia: o seguro multirriscos acaba daqui a 1 dia (07/12/2026). É preciso renová-lo.');
  assert.equal(noticeText({ ...p, auto_renew: 0 }, -8, 'Casa da Praia'), 'Casa da Praia: o seguro multirriscos acabou a 07/12/2026 e ainda não foi renovado.');
  assert.equal(noticeText({ ...p, type: 'outro', type_other: 'Acidentes pessoais' }, -1, 'T2 Lagos'), 'T2 Lagos: a renovação do seguro «Acidentes pessoais» (07/12/2026) ainda não foi registada.');
});

test('período seguinte de uma renovação', () => {
  assert.deepEqual(nextPeriod({ end_date: '2027-02-28' }), { start_date: '2027-03-01', end_date: '2028-02-29' });
  assert.deepEqual(nextPeriod({ end_date: '2026-12-31' }), { start_date: '2027-01-01', end_date: '2027-12-31' });
});

test('custos por ano: o prémio conta no ano em que o período começa', () => {
  const policies = [policy(1, { start_date: '2026-06-01', premium: 300.1 }), policy(2, { house_id: 2, start_date: '2026-01-15', premium: 199.95, payer: 'proprietario' }), policy(3, { premium: null })];
  const renewals = [{ policy_id: 1, start_date: '2025-06-01', end_date: '2026-05-31', premium: 280.2, payer: 'hd' }];
  const periods = allPeriods(policies, renewals);
  assert.equal(periods.find(p => p.start_date === '2025-06-01').house_id, 1);
  assert.deepEqual(costsByYear(periods), [
    { year: 2026, hd: 300.1, proprietario: 199.95, total: 500.05, count: 2 },
    { year: 2025, hd: 280.2, proprietario: 0, total: 280.2, count: 1 },
  ]);
});
