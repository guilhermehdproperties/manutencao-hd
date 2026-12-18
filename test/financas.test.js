// Finanças: contas de cada mês (casas com renda e casas à comissão) e servidor inteiro numa base de dados de teste
// (só quem tem a área entra; contratos com várias casas; uma casa nunca está com renda e à comissão no mesmo mês;
// a manutenção vem dos orçamentos pagos no mês). Os nomes das casas são inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import worker from '../worker/index.js';
import { covers, overlaps, periodText, monthLabel, rentRows, rentTotals, commissionRows, commissionTotals, hdShare, rentCsv, commissionCsv,
  rentNotices, parsePayDay, noticeLabel, rentPeriod, contractRent, seasonGroups, monthsText, sameRent } from '../public/js/financas/regras.js';
import { financeReminders, sendTestEmail } from '../worker/financas/avisos.js';

/* ---------- regras ---------- */

const H = [{ id: 1, name: 'Casa do Vale' }, { id: 2, name: 'Casa do Rio' }, { id: 3, name: 'Casa da Ponte' }];

test('meses: o primeiro e o último contam; sem último, continua', () => {
  const x = { from_ym: '2026-03', to_ym: '2026-07' };
  assert.deepEqual(['2026-02', '2026-03', '2026-07', '2026-08'].map(ym => covers(x, ym)), [false, true, true, false]);
  assert.equal(covers({ from_ym: '2026-03', to_ym: null }, '2030-01'), true);
  assert.equal(overlaps(x, { from_ym: '2026-07', to_ym: null }), true);
  assert.equal(overlaps(x, { from_ym: '2026-08', to_ym: null }), false);
  assert.equal(overlaps({ from_ym: '2026-01', to_ym: null }, { from_ym: '2020-01', to_ym: '2025-12' }), false);
  assert.equal(periodText({ from_ym: '2026-01', to_ym: null }), 'desde janeiro de 2026');
  assert.equal(periodText(x), 'de março a julho de 2026');
  assert.equal(periodText({ from_ym: '2025-11', to_ym: '2026-02' }), 'de novembro de 2025 a fevereiro de 2026');
  assert.equal(monthLabel('2026-12'), 'dezembro de 2026');
});

const fixed = (from_ym, rent, season = null) => [{ from_ym, rent, season }];

test('casas com renda: a renda do contrato ou a escrita só para o mês, manutenção dos orçamentos pagos e quanto sobra', () => {
  const d = {
    houses: H,
    contracts: [
      { id: 10, name: 'Bloco Teste', from_ym: '2026-01', to_ym: null, house_ids: [1, 2], rents: fixed('2026-01', 1000) },
      { id: 11, name: 'Casa da Ponte', from_ym: '2026-01', to_ym: null, house_ids: [3], rents: [] }, // sem renda indicada
      { id: 12, name: 'Antigo', from_ym: '2025-01', to_ym: '2025-12', house_ids: [], rents: fixed('2025-01', 500) }, // já acabou
    ],
    months: [{ contract_id: 10, ym: '2026-05', revenue: 3000.1, rent: 1100, electricity: 80.2, water: null, telecom: 30, gas: null, cleaning: 120 }],
    quotes: [
      { id: 1, house_id: 1, amount: 100, final_amount: 90.15, paid_at: '2026-05-10' }, // conta o valor final
      { id: 2, house_id: 2, amount: 50, final_amount: null, paid_at: '2026-05-02' },
      { id: 3, house_id: 3, amount: 0.1, final_amount: null, paid_at: '2026-05-20' },
    ],
  };
  const rows = rentRows(d, '2026-05');
  assert.deepEqual(rows.map(r => r.name), ['Bloco Teste', 'Casa da Ponte']); // o contrato que acabou não aparece
  const [a, b] = rows;
  assert.deepEqual(a.houses.map(h => h.name), ['Casa do Rio', 'Casa do Vale']);
  assert.equal(a.rent, 1100); // a renda escrita só para esse mês
  assert.equal(a.rentKind, 'mes');
  assert.equal(a.maintenance, 140.15);
  assert.deepEqual(a.quotes.map(q => q.id), [2, 1]); // pela data do pagamento
  assert.equal(a.costs, 1470.35); // 1100 + 80,20 + 30 + 140,15 + 120, sem os erros de arredondamento das contas com vírgula
  assert.equal(a.left, 1529.75);
  assert.equal(a.filled, true);
  // Sem renda indicada e sem nada guardado: a renda e a faturação faltam; a manutenção conta na mesma.
  assert.deepEqual([b.rent, b.revenue, b.maintenance, b.costs, b.left, b.filled], [null, null, 0.1, 0.1, -0.1, false]);
  // Noutro mês, a renda do contrato.
  const june = rentRows(d, '2026-06')[0];
  assert.deepEqual([june.rent, june.rentKind, june.left], [1000, 'fixa', -1000]);
  const t = rentTotals(rows);
  assert.deepEqual([t.count, t.filled, t.revenue, t.rent, t.maintenance, t.costs, t.left], [2, 1, 3000.1, 1100, 140.25, 1470.45, 1529.75]); // a sobra só dos preenchidos
  // Um contrato fora dos seus meses aparece só se tiver valores guardados nesse mês.
  assert.equal(rentRows({ ...d, months: [{ contract_id: 12, ym: '2026-05', revenue: 10 }] }, '2026-05').length, 3);
});

test('renda de cada contrato: igual todos os meses, com meses de época e com mudanças ao longo do tempo', () => {
  // Atualização em abril e verão com outra renda todos os anos (de junho a setembro).
  const c = { rents: [{ from_ym: '2026-01', rent: 2000, season: null }, { from_ym: '2026-04', rent: 2044.8, season: { 6: 3650.4, 7: 3650.4, 8: 3650.4, 9: 3650.4 } }] };
  const months = ['2025-12', '2026-03', '2026-04', '2026-06', '2026-09', '2026-10', '2027-07'];
  assert.deepEqual(months.map(ym => contractRent(c, ym).rent), [2000, 2000, 2044.8, 3650.4, 3650.4, 2044.8, 3650.4]); // antes da primeira, a primeira
  assert.deepEqual(['2026-07', '2026-10'].map(ym => contractRent(c, ym).seasonal), [true, false]);
  assert.equal(rentPeriod(c, '2026-05').from_ym, '2026-04');
  assert.equal(rentPeriod({ rents: [] }, '2026-05'), null);
  assert.deepEqual(contractRent({ rents: [] }, '2026-05'), { rent: null, seasonal: false });
  // Só paga em alguns meses (0 nos outros), todos os anos.
  const twice = { rents: fixed('2026-03', 0, { 3: 2500, 9: 2500 }) };
  assert.deepEqual(['2026-03', '2026-05', '2026-09', '2027-03'].map(ym => contractRent(twice, ym).rent), [2500, 0, 2500, 2500]);
  // Os meses de época por escrito.
  assert.deepEqual(seasonGroups(c.rents[1].season), [{ months: [6, 7, 8, 9], value: 3650.4 }]);
  assert.deepEqual(seasonGroups({ 6: 7500.5, 7: 9000, 8: 9000 }).map(g => monthsText(g.months)), ['junho', 'julho e agosto']);
  assert.deepEqual([monthsText([3, 9]), monthsText([6, 7, 8, 9]), monthsText([1, 3, 5])], ['março e setembro', 'de junho a setembro', 'janeiro, março e maio']);
  assert.deepEqual(seasonGroups(null), []);
  // Rendas iguais ao cêntimo (sem época é o mesmo que uma época vazia).
  assert.equal(sameRent({ rent: 1000, season: null }, { rent: 1000.001, season: {} }), true);
  assert.equal(sameRent({ rent: 1000, season: null }, { rent: 1000, season: { 8: 1500 } }), false);
  assert.equal(sameRent(null, { rent: null, season: null }), true);
  // Um mês com o valor da época continua a ser época; outro valor fica só nesse mês.
  const row = ym => rentRows({ houses: H, quotes: [], contracts: [{ id: 1, name: 'Verão', from_ym: '2026-01', to_ym: null, house_ids: [1], ...c }],
    months: [{ contract_id: 1, ym: '2026-07', rent: 3650.4 }, { contract_id: 1, ym: '2026-10', rent: 5000 }] }, ym)[0];
  assert.deepEqual(['2026-06', '2026-07', '2026-10', '2026-11'].map(ym => [row(ym).rent, row(ym).rentKind]), [[3650.4, 'epoca'], [3650.4, 'epoca'], [5000, 'mes'], [2044.8, 'fixa']]);
});

test('casas à comissão: percentagem do mês ou a da casa, parte da HD Properties e despesas diversas', () => {
  assert.equal(hdShare(1000, 25), 250);
  assert.equal(hdShare(333.33, 30), 100); // 99,999 arredonda a 100,00
  assert.equal(hdShare(null, 25), 0);
  const d = {
    houses: H,
    list: [
      { house_id: 1, percent: 25, from_ym: '2026-01', to_ym: null },
      { house_id: 2, percent: 30, from_ym: '2026-06', to_ym: null }, // só a partir de junho
      { house_id: 3, percent: 20, from_ym: '2026-01', to_ym: '2026-03' }, // até março, mas com valores em maio
    ],
    months: [
      { house_id: 1, ym: '2026-05', revenue: 2000, percent: 20, cleaning: 150.5 }, // percentagem desse mês
      { house_id: 3, ym: '2026-05', revenue: 500, percent: null, cleaning: null },
    ],
    extras: [
      { id: 1, house_id: 1, ym: '2026-05', description: 'Lâmpadas', amount: 12.3 },
      { id: 2, house_id: 1, ym: '2026-05', description: 'Toalhas', amount: 40 },
    ],
    quotes: [{ id: 9, house_id: 1, amount: 75, final_amount: null, paid_at: '2026-05-03' }],
  };
  const rows = commissionRows(d, '2026-05');
  assert.deepEqual(rows.map(r => r.name), ['Casa da Ponte', 'Casa do Vale']);
  const [p, v] = rows;
  assert.deepEqual([v.percent, v.revenue, v.hd, v.cleaning, v.maintenance, v.extrasTotal, v.costs, v.filled], [20, 2000, 400, 150.5, 75, 52.3, 277.8, true]);
  assert.deepEqual([p.percent, p.hd], [20, 100]); // sem percentagem guardada nesse mês: a da casa
  const t = commissionTotals(rows);
  assert.deepEqual([t.count, t.filled, t.revenue, t.hd, t.cleaning, t.maintenance, t.extrasTotal, t.costs], [2, 2, 2500, 500, 150.5, 75, 52.3, 277.8]);
  // Em junho entra a Casa do Rio (ainda sem valores); a Casa da Ponte já não está.
  assert.deepEqual(commissionRows(d, '2026-06').map(r => [r.name, r.percent, r.filled]), [['Casa do Rio', 30, false], ['Casa do Vale', 25, false]]);
});

test('folhas para o Excel: vírgula decimal, totais e as despesas diversas descritas', () => {
  const d = {
    houses: H,
    contracts: [{ id: 10, name: 'Bloco "Teste"', from_ym: '2026-01', to_ym: null, house_ids: [1, 2], rents: fixed('2026-01', 1000) }],
    months: [{ contract_id: 10, ym: '2026-05', revenue: 2500.5, rent: 1000, electricity: 50 }],
    quotes: [],
  };
  const rent = rentCsv(rentRows(d, '2026-05')).replace('\ufeff', '').split('\r\n');
  assert.equal(rent[0], '"Contrato";"Casas";"Faturação";"Renda";"Comissões das plataformas";"Luz";"Água";"Telecomunicações";"Gás";"Manutenção";"Limpeza";"Sobra"');
  assert.equal(rent[1], '"Bloco ""Teste""";"Casa do Rio, Casa do Vale";"2500,50";"1000,00";"";"50,00";"";"";"";"0,00";"";"1450,50"');
  assert.equal(rent[2], '"Total";"";"2500,50";"1000,00";"0,00";"50,00";"0,00";"0,00";"0,00";"0,00";"0,00";"1450,50"');
  const c = {
    houses: H, list: [{ house_id: 2, percent: 22.5, from_ym: '2026-01', to_ym: null }],
    months: [{ house_id: 2, ym: '2026-05', revenue: 1000, percent: 22.5, cleaning: 60 }],
    extras: [{ id: 1, house_id: 2, ym: '2026-05', description: 'Pilhas', amount: 4.5 }], quotes: [],
  };
  const com = commissionCsv(commissionRows(c, '2026-05')).replace('\ufeff', '').split('\r\n');
  assert.equal(com[1], '"Casa do Rio";"1000,00";"";"22,5";"225,00";"60,00";"0,00";"4,50";"Pilhas: 4,50 €"');
});

test('lembrete das rendas: nos dias de aviso antes do dia de pagamento; depois do dia, nada', () => {
  assert.deepEqual(rentNotices('2026-12-07', [1]), [{ ym: '2026-12', due: '2026-12-08', step: 1 }]);
  assert.deepEqual(rentNotices('2026-12-06', [1]), []);
  assert.deepEqual(rentNotices('2026-12-08', [1]), []);
  assert.deepEqual(rentNotices('2026-12-08', [1, 0]), [{ ym: '2026-12', due: '2026-12-08', step: 0 }]);
  assert.deepEqual(rentNotices('2026-12-09', [0, 1, 3]), []); // o dia já passou
  // Com muitos dias de aviso, o lembrete do mês seguinte sai ainda neste mês.
  assert.deepEqual(rentNotices('2026-12-29', [10]), [{ ym: '2027-01', due: '2027-01-08', step: 10 }]);
  assert.deepEqual(rentNotices('2027-02-27', [1], 28), [{ ym: '2027-02', due: '2027-02-28', step: 1 }]);
  assert.deepEqual(['8', ' 28 ', '29', '0', '8,5', '', null].map(parsePayDay), [8, 28, null, null, null, null, null]);
  assert.equal(noticeLabel('2027-01-08', 1), 'Rendas de janeiro de 2027 · 1 dia antes (até 08/01/2027)');
  assert.equal(noticeLabel('2027-01-08', 0), 'Rendas de janeiro de 2027 · no próprio dia (até 08/01/2027)');
});

/* ---------- servidor ---------- */

const HOOK = 'https://hook.make.test/financas';
const env = { DB: fakeD1(), MAKE_WEBHOOK_URL: HOOK, MAKE_KEY: 'chave-de-teste' };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const fin = await person('vasco', 'nenhum', 'financas');
const admin = await person('nuno', 'admin', 'conformidade,frota,rh');
const equipa = await person('tiago', 'equipa');
const house = async name => db.insert('houses', { name });
const [vale, rio, ponte, moinho, serra] = [await house('Casa do Vale'), await house('Casa do Rio'), await house('Casa da Ponte'), await house('Casa do Moinho'), await house('Casa da Serra')];

async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const error = async (...a) => (await call(...a)).data.error;

test('só quem tem a área Finanças entra nela (nem a administração da manutenção)', async () => {
  for (const u of [admin, equipa]) {
    assert.equal((await call('GET', '/api/financas/rendas', u)).status, 403, u.username);
    assert.equal((await call('GET', '/api/financas/comissao?mes=2026-05', u)).status, 403, u.username);
    assert.equal((await call('POST', '/api/financas/contratos', u, { name: 'X', from_ym: '2026-01', house_ids: [vale] })).status, 403, u.username);
    assert.equal((await call('PUT', `/api/financas/comissao/${vale}/2026-05`, u, { revenue: 1 })).status, 403, u.username);
  }
  const r = await call('GET', '/api/financas/rendas?mes=2026-05', fin);
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.ym, r.data.contracts, r.data.months, r.data.quotes], ['2026-05', [], [], []]);
  assert.equal(r.data.houses.length, 5);
  assert.equal((await call('GET', '/api/financas/rendas', fin)).data.ym, r.data.today.slice(0, 7)); // sem mês: o atual
  assert.equal((await call('GET', '/api/financas/rendas?mes=2026-13', fin)).status, 400);
});

let bloco;

test('contratos de renda: nome, casas e meses obrigatórios; cada casa num só contrato', async () => {
  assert.match(await error('POST', '/api/financas/contratos', fin, { from_ym: '2026-01', house_ids: [vale] }), /nome do contrato/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', from_ym: '2026-01', house_ids: [] }), /pelo menos uma casa/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', house_ids: [vale] }), /primeiro mês/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', from_ym: '2026-05', to_ym: '2026-04', house_ids: [vale] }), /último mês não pode ser antes/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', from_ym: '2026-01', house_ids: [9999] }), /já não existe/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', from_ym: '2026-01', rent: -5, house_ids: [vale] }), /renda mensal/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', from_ym: '2026-01', rent: 5, season: { 7: 'muito' }, house_ids: [vale] }), /renda de julho/);
  const r = await call('POST', '/api/financas/contratos', fin, { name: ' Bloco   Teste ', rent: '1000', from_ym: '2026-01', house_ids: [vale, rio, vale] });
  assert.equal(r.status, 200);
  bloco = r.data.id;
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'bloco teste', from_ym: '2026-01', house_ids: [ponte] }), /Já existe um contrato com este nome/);
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Outro', from_ym: '2026-01', house_ids: [ponte, rio] }), /«Casa do Rio» já está no contrato «Bloco Teste»/);
  const d = (await call('GET', '/api/financas/rendas?mes=2026-05', fin)).data;
  assert.deepEqual(d.contracts.map(c => [c.name, c.rents, c.from_ym, c.to_ym, c.house_ids.sort()]), [['Bloco Teste', fixed('2026-01', 1000), '2026-01', null, [vale, rio].sort()]]);
  // Alterar: as casas passam a ser as novas (a Casa do Vale sai e fica livre para outro contrato).
  const put = await call('PUT', `/api/financas/contratos/${bloco}`, fin, { name: 'Bloco Teste', rent: 1000, from_ym: '2026-01', house_ids: [rio, moinho] });
  assert.deepEqual([put.status, put.data.rent_changed], [200, false]); // a renda é a mesma: nada muda nela
  const again = (await call('GET', '/api/financas/rendas?mes=2026-05', fin)).data.contracts[0];
  assert.deepEqual(again.house_ids.sort(), [rio, moinho].sort());
  assert.deepEqual(again.rents, fixed('2026-01', 1000));
  assert.equal((await call('PUT', '/api/financas/contratos/9999', fin, { name: 'X', from_ym: '2026-01', house_ids: [vale] })).status, 404);
});

test('valores de um mês: só nos meses do contrato; tudo vazio apaga o que estava guardado', async () => {
  assert.match(await error('PUT', `/api/financas/rendas/${bloco}/2025-12`, fin, { revenue: 10 }), /não tem dezembro de 2025 nos seus meses/);
  assert.match(await error('PUT', `/api/financas/rendas/${bloco}/2026-5`, fin, { revenue: 10 }), /Mês inválido/);
  assert.match(await error('PUT', `/api/financas/rendas/${bloco}/2026-05`, fin, { revenue: 'muito' }), /faturação/);
  const v = { revenue: 3200.5, rent: 1000, electricity: 85.3, water: 20, telecom: 30, gas: null, cleaning: 150, notes: 'Fatura da luz em atraso' };
  assert.equal((await call('PUT', `/api/financas/rendas/${bloco}/2026-05`, fin, v)).status, 200);
  assert.equal((await call('PUT', `/api/financas/rendas/${bloco}/2026-05`, fin, { ...v, revenue: 3300 })).status, 200); // alterar
  const d = (await call('GET', '/api/financas/rendas?mes=2026-05', fin)).data;
  assert.equal(d.months.length, 1);
  assert.deepEqual([d.months[0].revenue, d.months[0].electricity, d.months[0].gas, d.months[0].notes, d.months[0].updated_by], [3300, 85.3, null, v.notes, fin.id]);
  assert.equal((await call('GET', '/api/financas/rendas?mes=2026-06', fin)).data.months.length, 0);
  // Limpar um mês: deixa de ter valores guardados.
  await call('PUT', `/api/financas/rendas/${bloco}/2026-06`, fin, { revenue: 1 });
  const cleared = await call('PUT', `/api/financas/rendas/${bloco}/2026-06`, fin, {});
  assert.equal(cleared.data.cleared, true);
  assert.equal((await call('GET', '/api/financas/rendas?mes=2026-06', fin)).data.months.length, 0);
});

test('manutenção: os orçamentos pagos nesse mês das casas do contrato (com o valor final)', async () => {
  const quote = (house_id, amount, final_amount, status, paid_at) => db.insert('quotes', { house_id, supplier: 'Fornecedor Teste', description: 'Reparação', amount, final_amount, quote_date: '2026-04-01', status, paid_at });
  await quote(rio, 100, 120, 'pago', '2026-05-31');
  await quote(moinho, 50, null, 'pago', '2026-05-01');
  await quote(rio, 70, null, 'pago', '2026-06-01'); // outro mês
  await quote(moinho, 40, null, 'feito', null); // ainda não pago
  await quote(serra, 999, null, 'pago', '2026-05-15'); // casa sem contrato
  const d = (await call('GET', '/api/financas/rendas?mes=2026-05', fin)).data;
  assert.deepEqual(d.quotes.map(q => [q.house_id, q.amount, q.final_amount, q.supplier_name]), [[moinho, 50, null, 'Fornecedor Teste'], [rio, 100, 120, 'Fornecedor Teste']]);
  const [row] = rentRows(d, '2026-05');
  assert.equal(row.maintenance, 170);
  assert.equal(row.left, 3300 - (1000 + 85.3 + 20 + 30 + 170 + 150));
});

test('casas à comissão: percentagem entre 0 e 100, sem repetir casas e nunca com renda no mesmo mês', async () => {
  assert.match(await error('POST', '/api/financas/comissao', fin, { house_id: vale, from_ym: '2026-01' }), /percentagem/);
  assert.match(await error('POST', '/api/financas/comissao', fin, { house_id: vale, percent: 0, from_ym: '2026-01' }), /maior do que zero/);
  assert.match(await error('POST', '/api/financas/comissao', fin, { house_id: vale, percent: 120, from_ym: '2026-01' }), /percentagem/);
  assert.match(await error('POST', '/api/financas/comissao', fin, { house_id: rio, percent: 25, from_ym: '2026-01' }), /contrato de renda «Bloco Teste»/);
  assert.equal((await call('POST', '/api/financas/comissao', fin, { house_id: vale, percent: '25', from_ym: '2026-01' })).status, 200);
  assert.match(await error('POST', '/api/financas/comissao', fin, { house_id: vale, percent: 30, from_ym: '2026-01' }), /«Casa do Vale» já está nas casas à comissão/);
  // Ao contrário: um contrato não pode levar uma casa que está à comissão nesses meses…
  assert.match(await error('POST', '/api/financas/contratos', fin, { name: 'Vale', from_ym: '2026-03', house_ids: [vale] }), /«Casa do Vale» está nas casas à comissão nesses meses/);
  // …mas pode, se ela deixou de estar à comissão antes.
  assert.equal((await call('POST', '/api/financas/comissao', fin, { house_id: ponte, percent: 20, from_ym: '2026-01', to_ym: '2026-06' })).status, 200);
  const r = await call('POST', '/api/financas/contratos', fin, { name: 'Ponte', rent: 700, from_ym: '2026-07', house_ids: [ponte] });
  assert.equal(r.status, 200);
  assert.match(await error('PUT', `/api/financas/comissao/${ponte}`, fin, { percent: 20, from_ym: '2026-01', to_ym: null }), /contrato de renda «Ponte»/);
  assert.equal((await call('DELETE', `/api/financas/contratos/${r.data.id}`, fin)).status, 200); // sem valores: apaga-se
  const d = (await call('GET', '/api/financas/comissao?mes=2026-05', fin)).data;
  assert.deepEqual(d.list.map(h => [h.house_id, h.percent, h.from_ym, h.to_ym]).sort(), [[vale, 25, '2026-01', null], [ponte, 20, '2026-01', '2026-06']].sort());
  assert.deepEqual(d.rented.map(x => x.house_id).sort(), [rio, moinho].sort());
});

test('valores de uma casa à comissão num mês: a percentagem fica guardada e as despesas diversas substituem-se', async () => {
  assert.match(await error('PUT', `/api/financas/comissao/${vale}/2026-05`, fin, { revenue: 100, extras: [{ description: '', amount: 5 }] }), /descrição da despesa 1/);
  assert.match(await error('PUT', `/api/financas/comissao/${vale}/2026-05`, fin, { revenue: 100, extras: [{ description: 'Pilhas' }] }), /valor da despesa 1/);
  assert.match(await error('PUT', `/api/financas/comissao/${vale}/2025-12`, fin, { revenue: 100 }), /não tem dezembro de 2025/);
  assert.match(await error('PUT', `/api/financas/comissao/${serra}/2026-05`, fin, { revenue: 100 }), /já não está nas casas à comissão/);
  const ok = await call('PUT', `/api/financas/comissao/${vale}/2026-05`, fin, { revenue: 2000, cleaning: 80, extras: [{ description: 'Pilhas', amount: 4.5 }, { description: 'Toalhas', amount: '40' }] });
  assert.equal(ok.status, 200);
  await call('PUT', `/api/financas/comissao/${vale}/2026-05`, fin, { revenue: 2000, cleaning: 80, extras: [{ description: 'Toalhas', amount: 40 }] });
  // A percentagem da casa muda depois: o mês guardado fica com a que tinha.
  assert.equal((await call('PUT', `/api/financas/comissao/${vale}`, fin, { percent: 30, from_ym: '2026-01' })).status, 200);
  const d = (await call('GET', '/api/financas/comissao?mes=2026-05', fin)).data;
  assert.deepEqual(d.extras.map(e => [e.description, e.amount]), [['Toalhas', 40]]);
  const row = commissionRows(d, '2026-05').find(r => r.id === vale);
  assert.deepEqual([row.percent, row.hd, row.cleaning, row.extrasTotal], [25, 500, 80, 40]);
  // Junho, ainda sem valores: a percentagem nova.
  const june = (await call('GET', '/api/financas/comissao?mes=2026-06', fin)).data;
  assert.equal(commissionRows(june, '2026-06').find(r => r.id === vale).percent, 30);
});

test('renda do contrato: muda a partir do mês escolhido, com meses de época; um mês com a renda do contrato não fica como diferente', async () => {
  const base = { name: 'Ponte', from_ym: '2026-07', house_ids: [ponte] };
  const id = (await call('POST', '/api/financas/contratos', fin, { ...base, rent: 700, season: { 8: 900 } })).data.id;
  const rentIn = async ym => {
    const r = rentRows((await call('GET', `/api/financas/rendas?mes=${ym}`, fin)).data, ym).find(x => x.c.id === id);
    return [r.rent, r.rentKind];
  };
  assert.deepEqual([await rentIn('2026-07'), await rentIn('2026-08')], [[700, 'fixa'], [900, 'epoca']]);
  // Atualização a partir de outubro: os meses antes ficam com a renda que tinham.
  let r = await call('PUT', `/api/financas/contratos/${id}`, fin, { ...base, rent: 715.68, season: { 8: 920.16 }, rent_from: '2026-10' });
  assert.deepEqual([r.status, r.data.rent_changed], [200, true]);
  assert.deepEqual([await rentIn('2026-09'), await rentIn('2026-10'), await rentIn('2027-08')], [[700, 'fixa'], [715.68, 'fixa'], [920.16, 'epoca']]);
  // Guardar sem mudar a renda não acrescenta nada; corrigir a mesma mudança substitui-a.
  r = await call('PUT', `/api/financas/contratos/${id}`, fin, { ...base, rent: 715.68, season: { 8: 920.16 }, rent_from: '2026-12' });
  assert.equal(r.data.rent_changed, false);
  r = await call('PUT', `/api/financas/contratos/${id}`, fin, { ...base, rent: 715.7, season: { 8: 920.16 }, rent_from: '2026-10' });
  assert.equal(r.data.rent_changed, true);
  assert.match(await error('PUT', `/api/financas/contratos/${id}`, fin, { ...base, rent: 1, rent_from: '2026-13' }), /Mês inválido/);
  const rents = await db.all('SELECT from_ym, rent, season FROM fin_contract_rents WHERE contract_id = ? ORDER BY from_ym', id);
  assert.deepEqual(rents.map(x => [x.from_ym, x.rent, x.season]), [['2026-07', 700, '{"8":900}'], ['2026-10', 715.7, '{"8":920.16}']]);
  // Num mês, a mesma renda do contrato não fica guardada como diferente; outro valor fica só nesse mês.
  await call('PUT', `/api/financas/rendas/${id}/2026-11`, fin, { rent: 715.7, electricity: 30 });
  await call('PUT', `/api/financas/rendas/${id}/2026-12`, fin, { rent: 650 });
  const saved = await db.all('SELECT ym, rent, electricity FROM fin_rent_months WHERE contract_id = ? ORDER BY ym', id);
  assert.deepEqual(saved.map(x => [x.ym, x.rent, x.electricity]), [['2026-11', null, 30], ['2026-12', 650, null]]);
  assert.deepEqual([await rentIn('2026-11'), await rentIn('2026-12')], [[715.7, 'fixa'], [650, 'mes']]);
  // Sem os meses guardados, apaga-se (e as rendas vão com o contrato).
  for (const ym of ['2026-11', '2026-12']) await call('PUT', `/api/financas/rendas/${id}/${ym}`, fin, {});
  assert.equal((await call('DELETE', `/api/financas/contratos/${id}`, fin)).status, 200);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fin_contract_rents WHERE contract_id = ?', id)).n, 0);
});

test('apagar: só o que foi criado por engano (sem valores guardados)', async () => {
  assert.match(await error('DELETE', `/api/financas/contratos/${bloco}`, fin), /já tem valores guardados \(1 mês\)/);
  assert.match(await error('DELETE', `/api/financas/comissao/${vale}`, fin), /já tem valores guardados \(1 mês\)/);
  // Só com despesas diversas também conta.
  await call('PUT', `/api/financas/comissao/${ponte}/2026-02`, fin, { extras: [{ description: 'Pilhas', amount: 3 }] });
  assert.match(await error('DELETE', `/api/financas/comissao/${ponte}`, fin), /já tem valores guardados/);
  await call('PUT', `/api/financas/comissao/${ponte}/2026-02`, fin, {});
  assert.equal((await call('DELETE', `/api/financas/comissao/${ponte}`, fin)).status, 200);
  assert.equal((await call('DELETE', `/api/financas/comissao/${ponte}`, fin)).status, 404);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fin_extras WHERE house_id = ?', ponte)).n, 0);
});

/* ---------- lembrete do pagamento das rendas ---------- */

let make = { status: 200, text: 'ok' };
const mails = [];
globalThis.fetch = async (url, opts = {}) => {
  if (String(url) !== HOOK) throw new Error(`Pedido inesperado: ${url}`);
  mails.push(JSON.parse(opts.body));
  return new Response(make.text, { status: make.status });
};
const stamp = d => d.toISOString().slice(0, 19).replace('T', ' ');

// Uma verificação de hora a hora (de dezembro a março, a hora de Lisboa é a UTC).
async function check(iso, e = env) {
  const now = new Date(iso);
  const last = (await db.first('SELECT COALESCE(MAX(id), 0) AS n FROM fin_log')).n;
  mails.length = 0;
  const r = await financeReminders(db, e, { now });
  await db.run('UPDATE fin_log SET sent_at = ? WHERE id > ?', stamp(now), last);
  return { r, mails: [...mails] };
}
const settings = b => call('PUT', '/api/financas/definicoes', fin, b);

let serraRent; // contrato sem renda indicada

test('lembrete das rendas: sai na véspera do dia 8, a partir das 8h, uma só vez, para a contabilidade', async () => {
  await db.run(`INSERT INTO settings (key, value) VALUES ('app_url', 'https://gestao.exemplo.pt/')`);
  serraRent = (await call('POST', '/api/financas/contratos', fin, { name: 'Serra', from_ym: '2026-01', house_ids: [serra] })).data.id; // sem renda indicada
  let c = await check('2026-12-06T09:00:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ sent: 0, failed: 0 }, 0]);
  c = await check('2026-12-07T07:59:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ skipped: 'antes das 8h' }, 0]);

  c = await check('2026-12-07T08:00:00Z');
  assert.deepEqual(c.r, { sent: 1, failed: 0 });
  assert.equal(c.mails.length, 1);
  const m = c.mails[0];
  assert.deepEqual([m.key, m.to, m.subject], ['chave-de-teste', 'contabilidade@hdproperties.pt', 'Rendas de dezembro de 2026: pagar até 08/12/2026 (amanhã)']);
  assert.match(m.html, /<b>Bloco Teste<\/b><br><span[^>]*>2 casas<\/span>/);
  assert.match(m.html, /1000,00/);
  assert.match(m.html, /<b>Serra<\/b><\/td>\s*<td[^>]*><span[^>]*>Por indicar<\/span>/);
  assert.match(m.html, /1 contrato ainda não tem a renda deste mês indicada/);
  assert.match(m.html, />Total<\/td><td[^>]*>1000,00/);
  assert.match(m.html, /href="https:\/\/gestao\.exemplo\.pt\/#financas\/rendas\/2026-12"/);

  for (const iso of ['2026-12-07T09:00:00Z', '2026-12-07T23:00:00Z', '2026-12-08T08:00:00Z', '2026-12-09T08:00:00Z']) {
    c = await check(iso);
    assert.deepEqual([c.r, c.mails.length], [{ sent: 0, failed: 0 }, 0], iso); // já saiu; no dia e depois, nada
  }

  // Em janeiro, a renda que se escreveu nesse mês para o contrato sem renda indicada.
  assert.equal((await call('PUT', `/api/financas/rendas/${serraRent}/2027-01`, fin, { rent: 850 })).status, 200);
  c = await check('2027-01-07T08:00:00Z');
  assert.equal(c.mails[0].subject, 'Rendas de janeiro de 2027: pagar até 08/01/2027 (amanhã)');
  assert.match(c.mails[0].html, /850,00/);
  assert.match(c.mails[0].html, />Total<\/td><td[^>]*>1850,00/);
  assert.doesNotMatch(c.mails[0].html, /Por indicar/);

  const d = (await call('GET', '/api/financas/definicoes', fin)).data;
  assert.deepEqual(d.settings, {
    recipients: 'contabilidade@hdproperties.pt', days_before: [1], send_hour: 8, last_run: '2027-01-07T08:00:00.000Z', email_configured: true, pay_day: 8,
  });
  assert.deepEqual(d.log.map(l => [l.due_date, l.step, l.channel, l.status, l.detail]), [
    ['2027-01-08', 1, 'email', 'enviado', 'contabilidade@hdproperties.pt'],
    ['2026-12-08', 1, 'email', 'enviado', 'contabilidade@hdproperties.pt'],
  ]);
});

test('lembrete das rendas: definições na página Avisos (só quem tem as Finanças; dia de pagamento de 1 a 28)', async () => {
  assert.equal((await call('GET', '/api/financas/definicoes', admin)).status, 403);
  assert.equal((await call('PUT', '/api/financas/definicoes', admin, { pay_day: '10' })).status, 403);
  assert.equal((await call('POST', '/api/financas/definicoes/teste', equipa)).status, 403);
  for (const v of ['31', '0', 'dez']) assert.match((await settings({ pay_day: v })).data.error, /número de 1 a 28/, v);
  assert.match((await settings({ days_before: 'amanhã' })).data.error, /dias de aviso/);
  assert.match((await settings({ send_hour: '25' })).data.error, /hora entre 0 e 23/);
  // Nada mudou com os erros.
  assert.equal((await call('GET', '/api/financas/definicoes', fin)).data.settings.pay_day, 8);
  const r = await settings({ recipients: 'contabilidade@hdproperties.pt; rendas@exemplo.pt', days_before: '3, 1', send_hour: '9', pay_day: '8' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.settings.recipients, r.data.settings.days_before, r.data.settings.send_hour, r.data.settings.pay_day],
    ['contabilidade@hdproperties.pt, rendas@exemplo.pt', [3, 1], 9, 8]);
  const c = await check('2027-02-05T08:30:00Z'); // antes da nova hora
  assert.deepEqual(c.r, { skipped: 'antes das 9h' });
});

test('lembrete das rendas: um email que falha volta a ser tentado (no máximo 5 vezes em 24 horas)', async () => {
  make = { status: 500, text: 'erro' };
  let c = await check('2027-02-05T09:00:00Z'); // 3 dias antes
  assert.deepEqual(c.r, { sent: 0, failed: 1 });
  for (const h of ['10', '11', '12', '13']) await check(`2027-02-05T${h}:00:00Z`);
  c = await check('2027-02-05T14:00:00Z');
  assert.deepEqual([c.r, c.mails.length], [{ sent: 0, failed: 0 }, 0]); // já falhou 5 vezes: espera
  make = { status: 200, text: 'ok' };
  c = await check('2027-02-07T09:00:00Z'); // o aviso de 1 dia antes é outro
  assert.deepEqual(c.r, { sent: 1, failed: 0 });
  assert.deepEqual(c.mails.map(m => m.to), ['contabilidade@hdproperties.pt', 'rendas@exemplo.pt']); // um email para cada endereço
  const log = await db.all(`SELECT step, status, COUNT(*) AS n FROM fin_log WHERE due_date = '2027-02-08' GROUP BY step, status ORDER BY step`);
  assert.deepEqual(log.map(l => [l.step, l.status, l.n]), [[1, 'enviado', 1], [3, 'erro', 5]]);
});

test('lembrete das rendas: no próprio dia e com outro dia de pagamento; um contrato com renda 0 nesse mês não aparece', async () => {
  assert.equal((await settings({ days_before: '0', pay_day: '10', send_hour: '8' })).status, 200);
  assert.equal((await call('PUT', `/api/financas/rendas/${serraRent}/2027-03`, fin, { rent: 0 })).status, 200);
  let c = await check('2027-03-09T08:00:00Z');
  assert.equal(c.mails.length, 0);
  c = await check('2027-03-10T08:00:00Z');
  assert.equal(c.mails[0].subject, 'Rendas de março de 2027: pagar até 10/03/2027 (hoje)');
  assert.match(c.mails[0].html, /Bloco Teste/);
  assert.doesNotMatch(c.mails[0].html, /Serra|Por indicar/);
  assert.match(c.mails[0].html, /pagam-se até dia 10 \(hoje\)/);
  assert.match(c.mails[0].html, /As rendas pagam-se até dia 10 de cada mês e este lembrete sai no próprio dia\./);
});

test('lembrete das rendas: sem contratos nesse mês ou sem o envio de email configurado, não sai nada nem fica registado', async () => {
  const before = (await db.first('SELECT COUNT(*) AS n FROM fin_log')).n;
  assert.equal((await settings({ days_before: '1', pay_day: '8', recipients: 'contabilidade@hdproperties.pt' })).status, 200);
  let c = await check('2025-12-07T08:00:00Z'); // os contratos começam em janeiro de 2026
  assert.deepEqual([c.r, c.mails.length], [{ sent: 0, failed: 0 }, 0]);
  c = await check('2027-04-07T09:00:00Z', { DB: env.DB }); // em abril, Lisboa está uma hora à frente
  assert.deepEqual([c.r, c.mails.length], [{ sent: 0, failed: 0, skipped: 'email por configurar' }, 0]);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fin_log')).n, before);
});

test('email de teste: o próximo pagamento, com «[Teste]» no assunto; o que falha fica registado', async () => {
  mails.length = 0;
  assert.equal((await call('POST', '/api/financas/definicoes/teste', fin)).status, 200);
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /^\[Teste\] Rendas de \S+ de \d{4}: pagar até \d\d\/\d\d\/\d{4} \(/);
  assert.match(mails[0].html, /Bloco Teste/);
  make = { status: 500, text: 'erro no cenário' };
  assert.equal(await error('POST', '/api/financas/definicoes/teste', fin), 'Não foi possível enviar: O Make não confirmou o envio (500: erro no cenário).');
  make = { status: 200, text: 'ok' };
  await assert.rejects(sendTestEmail(db, { DB: env.DB }, 'https://teste.local'), /ainda não está configurado/);
  const log = (await call('GET', '/api/financas/definicoes', fin)).data.log;
  assert.deepEqual(log.slice(0, 2).map(l => [l.due_date, l.step, l.status, l.detail]), [
    ['teste', 0, 'erro', 'O Make não confirmou o envio (500: erro no cenário).'],
    ['teste', 0, 'enviado', 'contabilidade@hdproperties.pt'],
  ]);
});
