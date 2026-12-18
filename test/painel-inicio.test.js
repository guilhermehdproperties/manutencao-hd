// Painel das Finanças (gastos de todos os tipos, num mês ou no ano), vista do ano das casas com renda e à comissão, e
// página inicial (#inicio): o resumo de cada área, só das áreas de cada pessoa. Nomes e valores inventados; as datas
// do servidor contam a partir de hoje.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import worker from '../worker/index.js';
import { todayLisbon, addDays, addMonths } from '../public/js/dates.js';
import {
  yearMonths, spanText, rentYearRows, commissionYearRows, yearCounts, rentCsv, commissionCsv, financeMonths, financeSummary, payDate,
} from '../public/js/financas/regras.js';

/* ---------- regras ---------- */

const H = [{ id: 1, name: 'Casa do Vale' }, { id: 2, name: 'Casa do Rio' }, { id: 3, name: 'Casa da Ponte' }];
const fixed = (from_ym, rent) => [{ from_ym, rent, season: null }];

test('meses de um ano: todos nos anos que passaram, até ao mês atual neste ano, nenhum nos seguintes', () => {
  assert.equal(yearMonths('2025', '2026-12-18').length, 12);
  assert.deepEqual(yearMonths('2026', '2026-03-05'), ['2026-01', '2026-02', '2026-03']);
  assert.deepEqual(yearMonths('2027', '2026-12-18'), []);
  assert.equal(spanText(['2026-01', '2026-02', '2026-03']), 'de janeiro a março de 2026');
  assert.equal(spanText(['2026-05']), 'maio de 2026');
  assert.equal(spanText([]), '');
});

test('ano de cada contrato: a faturação e a sobra só dos meses com faturação; os custos de todos os meses', () => {
  const d = {
    houses: H,
    contracts: [
      { id: 10, name: 'Bloco Teste', from_ym: '2026-01', to_ym: null, house_ids: [1, 2], rents: fixed('2026-01', 1000) },
      { id: 11, name: 'Casa da Ponte', from_ym: '2026-05', to_ym: null, house_ids: [3], rents: [] }, // só a partir de maio, sem renda
    ],
    months: [
      { contract_id: 10, ym: '2026-04', revenue: 2400, electricity: 50 },
      { contract_id: 10, ym: '2026-05', revenue: 3000.1, rent: 1100, cleaning: 120 },
    ],
    quotes: [{ id: 1, house_id: 1, amount: 80, final_amount: null, paid_at: '2026-06-10' }],
  };
  const months = ['2026-04', '2026-05', '2026-06'];
  const [bloco, ponte] = rentYearRows(d, months);
  assert.deepEqual([bloco.name, bloco.months, bloco.filledMonths, bloco.filled, bloco.complete], ['Bloco Teste', 3, 2, true, false]);
  assert.equal(bloco.revenue, 5400.1);
  assert.equal(bloco.rent, 3100); // 1000 + 1100 (só desse mês) + 1000
  assert.deepEqual([bloco.electricity, bloco.water, bloco.cleaning, bloco.maintenance], [50, null, 120, 80]); // o que nunca se escreveu fica vazio
  assert.equal(bloco.costs, 3350);
  assert.equal(bloco.left, 3130.1); // 5400,10 - (1000 + 50) - (1100 + 120): abril e maio; junho ainda sem faturação
  // O contrato que só começa em maio conta 2 meses, sem renda indicada.
  assert.deepEqual([ponte.months, ponte.filledMonths, ponte.revenue, ponte.rent, ponte.rentMissing], [2, 0, null, 0, 2]);
  assert.deepEqual(yearCounts([bloco, ponte]), { months: 5, filledMonths: 2, complete: 0 });
  // Na folha do Excel do ano, duas colunas a mais: os meses e os meses com faturação.
  const csv = rentCsv([bloco, ponte], { year: true }).replace('\ufeff', '').split('\r\n');
  assert.match(csv[0], /^"Contrato";"Casas";"Meses";"Meses com faturação";"Faturação"/);
  assert.match(csv[1], /^"Bloco Teste";"Casa do Rio, Casa do Vale";"3";"2";"5400,10"/);
});

test('ano de cada casa à comissão: a parte da HD Properties de cada mês, com a percentagem desse mês', () => {
  const d = {
    houses: H,
    list: [{ house_id: 1, percent: 25, from_ym: '2026-01', to_ym: null }],
    months: [
      { house_id: 1, ym: '2026-01', revenue: 1000, percent: null },
      { house_id: 1, ym: '2026-02', revenue: 2000, percent: 20 },
    ],
    extras: [{ id: 1, house_id: 1, ym: '2026-02', description: 'Toalhas', amount: 40 }],
    quotes: [],
  };
  const [vale] = commissionYearRows(d, ['2026-01', '2026-02', '2026-03']);
  assert.deepEqual([vale.months, vale.filledMonths, vale.revenue, vale.hd, vale.percent, vale.percentRange, vale.extrasTotal], [3, 2, 3000, 650, null, [20, 25], 40]);
  const one = commissionYearRows(d, ['2026-01'])[0];
  assert.deepEqual([one.percent, one.percentRange, one.hd], [25, null, 250]);
  const csv = commissionCsv([vale], { year: true }).replace('\ufeff', '').split('\r\n');
  assert.match(csv[0], /^"Casa";"Meses";"Meses com faturação";"Faturação"/);
});

test('painel: os gastos de cada tipo por mês (também os da frota e dos seguros) e o resumo do período', () => {
  const d = {
    houses: H,
    rent: { contracts: [{ id: 10, name: 'Bloco Teste', from_ym: '2026-01', to_ym: null, house_ids: [1, 2], rents: fixed('2026-01', 1000) }],
      months: [{ contract_id: 10, ym: '2026-02', revenue: 2000, electricity: 60.5 }], quotes: [] },
    commission: { list: [{ house_id: 3, percent: 20, from_ym: '2026-01', to_ym: null }], months: [{ house_id: 3, ym: '2026-01', revenue: 900, cleaning: 45 }],
      extras: [{ id: 1, house_id: 3, ym: '2026-02', description: 'Lâmpadas', amount: 12.3 }], quotes: [] },
    fleet: [{ ym: '2026-01', type: 'fuel', total: 150.25 }, { ym: '2026-02', type: 'fleet', total: 300 }, { ym: '2026-02', type: 'fuel', total: 20 }],
    insurance: [{ ym: '2026-02', total: 410 }],
  };
  const [jan, feb] = financeMonths(d, ['2026-01', '2026-02']);
  assert.deepEqual([jan.types.rent, jan.types.cleaning, jan.types.fuel, jan.types.insurance, jan.total], [1000, 45, 150.25, 0, 1195.25]);
  assert.deepEqual([feb.types.electricity, feb.types.extras, feb.types.fleet, feb.types.fuel, feb.types.insurance, feb.total], [60.5, 12.3, 300, 20, 410, 1802.8]);
  const s = financeSummary([jan, feb]);
  assert.equal(s.total, 2998.05);
  assert.deepEqual(s.types.slice(0, 3).map(t => [t.key, t.total]), [['rent', 2000], ['insurance', 410], ['fleet', 300]]);
  assert.equal(s.types.find(t => t.key === 'water').total, 0);
  // Contratos e casas com algum mês sem a faturação escrita (o contrato em janeiro; a casa em fevereiro).
  assert.deepEqual([s.rent.count, s.rent.missing, s.rent.revenue, s.commission.count, s.commission.missing, s.commission.hd], [1, 1, 2000, 1, 1, 180]);
});

/* ---------- servidor ---------- */

const env = { DB: fakeD1() };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const fin = await person('vasco', 'nenhum', 'financas');
const admin = await person('nuno', 'admin', 'conformidade,frota,rh');
const equipa = await person('tiago', 'equipa');
const ninguem = await person('rui', 'nenhum');
const house = async name => db.insert('houses', { name });
const [vale, rio, ponte] = [await house('Casa do Vale'), await house('Casa do Rio'), await house('Casa da Ponte')];

async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

test('vista do ano e painel: só com a área Finanças; o ano tem de ser válido', async () => {
  for (const u of [admin, equipa]) {
    assert.equal((await call('GET', '/api/financas/painel?ano=2025', u)).status, 403, u.username);
    assert.equal((await call('GET', '/api/financas/rendas?ano=2025', u)).status, 403, u.username);
  }
  for (const path of ['/api/financas/painel?ano=25', '/api/financas/rendas?ano=2025-01', '/api/financas/comissao?ano=ano']) {
    assert.equal((await call('GET', path, fin)).status, 400, path);
  }
  const c = await call('POST', '/api/financas/contratos', fin, { name: 'Bloco Ano', rent: 800, from_ym: '2025-01', to_ym: '2025-12', house_ids: [vale] });
  assert.equal(c.status, 200);
  for (const ym of ['2025-03', '2025-11']) assert.equal((await call('PUT', `/api/financas/rendas/${c.data.id}/${ym}`, fin, { revenue: 1500 })).status, 200);
  const year = (await call('GET', '/api/financas/rendas?ano=2025', fin)).data;
  assert.deepEqual([year.year, year.ym, year.months.map(m => m.ym).sort()], ['2025', undefined, ['2025-03', '2025-11']]);
  assert.deepEqual((await call('GET', '/api/financas/rendas?mes=2025-03', fin)).data.months.map(m => m.ym), ['2025-03']);
  const rows = rentYearRows({ ...year, houses: year.houses }, yearMonths(year.year, year.today));
  assert.deepEqual(rows.map(r => [r.name, r.months, r.filledMonths, r.revenue, r.rent]), [['Bloco Ano', 12, 2, 3000, 9600]]);
  const p = await call('GET', '/api/financas/painel?ano=2025', fin);
  assert.equal(p.status, 200);
  assert.deepEqual(Object.keys(p.data).sort(), ['commission', 'fleet', 'houses', 'insurance', 'rent', 'today', 'year']);
  assert.equal(financeSummary(financeMonths(p.data, yearMonths('2025', p.data.today))).types.find(t => t.key === 'rent').total, 9600);
});

test('página inicial: cada pessoa recebe só o resumo das suas áreas (quem não tem nenhuma, só a data)', async () => {
  const keys = async u => { const r = await call('GET', '/api/inicio', u); assert.equal(r.status, 200, u.username); return Object.keys(r.data).sort(); };
  assert.deepEqual(await keys(ninguem), ['today']);
  assert.deepEqual(await keys(equipa), ['manutencao', 'today']);
  assert.deepEqual(await keys(fin), ['financas', 'today']);
  assert.deepEqual(await keys(admin), ['conformidade', 'frota', 'manutencao', 'rh', 'today']);
});

test('página inicial: tarefas que a pessoa vê (em atraso, hoje, esta semana) e orçamentos em curso', async () => {
  const today = todayLisbon();
  const task = (title, due_date, assignee_id = null, status = 'aberta') => db.insert('tasks', { title, due_date, assignee_id, status, house_id: rio });
  await task('Mudar o filtro', addDays(today, -3), equipa.id);
  await task('Arranjar a torneira', addDays(today, -1), admin.id); // de outra pessoa: a equipa não a vê
  await task('Regar o jardim', today); // para todos
  await task('Pintar o muro', addDays(today, 3));
  await task('Já feita', addDays(today, -5), null, 'feita');
  await task('Daqui a um mês', addDays(today, 30));
  for (const status of ['pedido', 'pedido', 'aprovado', 'pago']) await db.insert('quotes', { house_id: rio, supplier: 'Fornecedor Teste', description: 'Reparação', amount: 10, quote_date: today, status });
  const m = (await call('GET', '/api/inicio', equipa)).data.manutencao;
  assert.deepEqual([m.late, m.today, m.week], [1, 1, 1]);
  assert.deepEqual(m.next.map(t => [t.title, t.house]), [['Mudar o filtro', 'Casa do Rio'], ['Regar o jardim', 'Casa do Rio']]);
  assert.deepEqual(m.quotes, { pedido: 2, por_decidir: 0, aprovado: 1, feito: 0 });
  const a = (await call('GET', '/api/inicio', admin)).data.manutencao;
  assert.deepEqual([a.late, a.today, a.week, a.next[0].title], [2, 1, 1, 'Mudar o filtro']);
});

test('página inicial: prazos da frota (vencidos primeiro), casas a tratar e consultas de medicina do trabalho', async () => {
  const today = todayLisbon();
  const car = async (plate, km, status = 'ativo') => db.insert('vehicles', { plate, make: 'Marca', model: plate, km, status });
  const [a, b, c] = [await car('AA-00-AA', 50000), await car('BB-00-BB', 20000), await car('CC-00-CC', 1000, 'vendido')];
  const deadline = (vehicle_id, type, due_date, due_km = null, title = null) => db.insert('vehicle_deadlines', { vehicle_id, type, due_date, due_km, title });
  await deadline(a, 'iuc', addDays(today, 3)); // esta semana
  await deadline(a, 'revisao', null, 49000); // passou dos quilómetros
  await deadline(b, 'ipo', addDays(today, -2)); // vencido
  await deadline(b, 'pneus', addDays(today, 20)); // nos próximos 30 dias
  await deadline(b, 'outro', addDays(today, 200), null, 'Limpeza dos estofos'); // em dia
  await deadline(c, 'seguro', addDays(today, -10)); // carro que já não está em uso
  const f = (await call('GET', '/api/inicio', admin)).data.frota;
  assert.deepEqual([f.crit, f.warn, f.soon, f.vehicles], [2, 1, 1, 2]);
  assert.deepEqual(f.next.map(x => [x.key, x.task, x.name]), [['crit', 'Inspeção periódica (IPO)', 'Marca BB-00-BB'], ['crit', 'Revisão', 'Marca AA-00-AA'], ['warn', 'IUC', 'Marca AA-00-AA']]);
  // Conformidade: a casa com um problema urgente primeiro, com o primeiro problema por escrito.
  await db.insert('house_checks', { house_id: ponte, item: 'extintor', status: 'falta' });
  await db.insert('house_checks', { house_id: ponte, item: 'placa_al', status: 'corrigir' });
  await db.insert('house_checks', { house_id: vale, item: 'sinal_112', status: 'falta' });
  const c2 = (await call('GET', '/api/inicio', admin)).data.conformidade;
  assert.deepEqual([c2.urgente, c2.pendente, c2.total], [1, 1, 3]);
  assert.deepEqual(c2.next.map(x => [x.name, x.state, x.problem, x.more]), [['Casa da Ponte', 'urgente', 'Extintor em falta', 1], ['Casa do Vale', 'pendente', 'Sinal 112 em falta', 0]]);
  // Recursos Humanos: em falta (sem consulta), em atraso e por confirmar, por esta ordem; quem está em dia não aparece.
  const worker_ = async (name, exams = []) => {
    const id = await db.insert('hr_workers', { name, birth_year: 1990 });
    for (const [date, status] of exams) await db.insert('hr_exams', { worker_id: id, date, status });
    return id;
  };
  await worker_('Bruno Teste', [[addDays(today, -30), 'feita']]);
  await worker_('Igor Teste', [[addDays(today, -60), 'feita'], [addDays(today, -2), 'marcada']]);
  await worker_('Hugo Teste', [[addMonths(today.slice(0, 7), -40) + '-10', 'feita']]);
  await worker_('Duarte Teste');
  const r = (await call('GET', '/api/inicio', admin)).data.rh;
  assert.deepEqual([r.urgent, r.confirmar, r.active], [2, 1, 4]);
  assert.deepEqual(r.next.map(x => [x.name, x.state]), [['Duarte Teste', 'falta'], ['Hugo Teste', 'atraso'], ['Igor Teste', 'confirmar']]);
  assert.equal(r.next[2].date, addDays(today, -2));
});

test('página inicial: gastos do mês, faturação do mês anterior por preencher e o próximo pagamento das rendas', async () => {
  const today = todayLisbon(), ym = today.slice(0, 7), prev = addMonths(ym, -1);
  const a = await call('POST', '/api/financas/contratos', fin, { name: 'Contrato Um', rent: 1000, from_ym: '2020-01', house_ids: [rio] });
  await call('POST', '/api/financas/contratos', fin, { name: 'Contrato Dois', rent: 500, from_ym: '2020-01', house_ids: [ponte] });
  assert.equal((await call('PUT', `/api/financas/rendas/${a.data.id}/${prev}`, fin, { revenue: 2000 })).status, 200);
  const moinho = await house('Casa do Moinho'); // a Casa do Vale já esteve com renda (em 2025)
  assert.equal((await call('POST', '/api/financas/comissao', fin, { house_id: moinho, percent: 20, from_ym: '2020-01' })).status, 200);
  const [car] = await db.all('SELECT id FROM vehicles ORDER BY id LIMIT 1');
  await db.insert('vehicle_history', { vehicle_id: car.id, date: `${ym}-01`, category: 'reparacao', description: 'Travões', cost: 120 });
  const f = (await call('GET', '/api/inicio', fin)).data.financas;
  assert.equal(f.ym, ym);
  assert.equal(f.total, 1620);
  assert.deepEqual(f.types.map(t => [t.key, t.label, t.total]), [['rent', 'Rendas', 1500], ['fleet', 'Outras despesas da frota', 120]]);
  assert.deepEqual(f.prev, { ym: prev, rentMissing: 1, rentCount: 2, comMissing: 1, comCount: 1 });
  const due = payDate(ym) >= today ? ym : addMonths(ym, 1);
  assert.deepEqual(f.pay, { ym: due, date: payDate(due), total: 1500, count: 2, missing: 0 });
});
