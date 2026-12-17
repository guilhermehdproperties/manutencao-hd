// Combustível da frota: leitura das faturas da Radius (com faturas inventadas, arrumadas como as verdadeiras) e dos ZIP onde
// vêm, regras do consumo e dos totais, e as rotas do servidor (carregar faturas sem as repetir, cartões, ficha do veículo e painel).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import { setSetting } from '../worker/settings.js';
import worker from '../worker/index.js';
import { parseRadius, fuelOf, numberOf, fuelKind, cardParts, vehicleForCard } from '../public/js/fleet/radius.js';
import { cleanKm, consumption, fuelSummary, avgPrice, lastKm, historyMoves, cardNumber, cardLabel } from '../public/js/fleet/consumo.js';
import { filesInZip, ZipError } from '../public/js/fleet/zip.js';
import { deflateRawSync } from 'node:zlib';
import { Buffer } from 'node:buffer';

/* ---------- uma fatura inventada, com os bocados de texto nas mesmas posições das verdadeiras ---------- */

const W = 3.72; // largura média de um algarismo
const it = (str, x, y, w = str.length * 4.2) => ({ str, x, y, w });
const right = (str, edge, y) => it(str, edge - str.length * W, y, str.length * W);
const EDGE = { qty: 505.8, price: 564.4, net: 636.6, rate: 682.2, vat: 747.0, total: 806.8 };
const money = n => n.toFixed(2);

function header(y, ev = false) {
  return [
    it('Data', 24.9, y, 12.8), it('Hora', 70.5, y, 13.1),
    ...(ev ? [it('Data Fim', 100.0, y, 24.2), it('Hora Fim', 142.7, y, 24.5)] : [it('Quilómetro', 100.0, y, 31.3), it('Matrícula', 146.5, y, 26.2)]),
    it('Detalhes', 229.5, y, 23.9), it('Zona', 318.5, y, 13.3), it('Produto', 355.2, y, 22.0), it('Quantidade', 473.6, y, 32.2),
    it('Preço', 549.2, y, 15.2), it('Valor total EUR', 595.4, y, 41.2), it('IVA', 673.0, y, 9.2), it('IVA EUR', 725.1, y, 21.9), it('Montante C/IVA', 762.8, y, 44.0),
  ];
}
// Um movimento: [data, hora, km ou fim, nome no cartão, posto, zona, produto, quantidade, preço, valor, IVA, total].
function move(y, m) {
  const out = [];
  if (m.date) out.push(it(m.date, 23.4, y, 31.6), it(m.time, 69.0, y, 15.0));
  if (m.km !== undefined) out.push(it(String(m.km), 99.3, y, String(m.km).length * W)); // os km ficam encostados à esquerda
  if (m.end) out.push(it(m.end[0], 100.5, y, 31.6), it(m.end[1], 138.0, y, 15.0));
  if (m.name) out.push(it(m.name, 143.5, y));
  if (m.place) out.push(it(m.place, 229.5, y));
  if (m.zone) out.push(it(m.zone, 320.0, y));
  out.push(it(m.product, 353.6, y));
  out.push(right(money(m.qty), EDGE.qty, y), right(m.price.toFixed(4), EDGE.price, y), right(money(m.net), EDGE.net, y),
    right('23.00', EDGE.rate, y), right(money(m.vat), EDGE.vat, y), right(money(m.total), EDGE.total, y));
  return out;
}
function cardLine(y, code, c) {
  return [it(`Número do Cartão:${code ? ' ' + code : ''}`, 22.9, y), right(money(c.qty), EDGE.qty, y), it('Total do Cartão', 524.1, y, 40.2),
    right(money(c.net), EDGE.net, y), right(money(c.vat), EDGE.vat, y), right(money(c.total), EDGE.total, y)];
}
const top = (y0, number, total) => [
  it('Radius Business Solutions (Portugal) LDA', 402, y0 + 100), it('FATURA Nº', 240.5, y0 + 55), it(number, 324.5, y0 + 55),
  it('Data da Fatura', 240.5, y0 + 79), it('23/08/2026', 324.5, y0 + 79), it('Código Cliente', 240.5, y0 + 91), it('ED000000001', 324.5, y0 + 91),
  it('Resumo do Produto', 403.8, y0 + 40), it('Total de Fatura', 458.0, y0 + 30), right(money(total), EDGE.total, y0 + 30),
];

const F1 = { date: '15/08/2026', time: '13:55', km: 0, name: 'GERAL', place: 'POSTO DO VALE', zone: 'EDC BP', product: 'Gasolina', qty: 34.68, price: 1.5723, net: 54.53, vat: 12.54, total: 67.07 };
const F2 = { date: '18/08/2026', time: '08:07', km: 120500, name: 'AA00BB', place: 'POSTO DO RIO', zone: 'EDC BP', product: 'Diesel Superior', qty: 41.32, price: 1.6416, net: 67.83, vat: 15.6, total: 83.43 };
const F3 = { date: '19/08/2026', time: '18:30', km: 121100, name: 'AA00BB', place: 'POSTO DO RIO', zone: 'EDC BP', product: 'Ad Blue', qty: 5, price: 0.8, net: 4, vat: 0.92, total: 4.92 };
const EV = { date: '17/08/2026', time: '16:45', end: ['17/08/2026', '18:01'], place: 'CARREGADOR DA PONTE', zone: 'EDC Plug Plus P', product: 'E-CHARGE FAST', qty: 71.3, price: 0.5818, net: 41.48, vat: 9.54, total: 51.02 };
const FEE = { product: 'Fee de gestão', qty: 1, price: 1, net: 1, vat: 0.23, total: 1.23 };

// Página 1: resumo com o total; página 2: taxas, um cartão de uma pessoa e o primeiro movimento do carro;
// página 3: o resto do cartão do carro (continua da página anterior) e o carregamento elétrico.
function invoicePages({ number = '9999/00000001', total = 207.67, carTotal = 88.35 } = {}) {
  return [
    [it('Resumo', 403.9, 568.5), it('Total (EUR)', 238.4, 413.7), right(money(total), 348.3, 413.8), it('FAPT ' + number, 27.6, 368.7)],
    [
      ...top(400, number, total),
      it('Detalhes da transação', 23.3, 378.9), ...header(362.5), it('EUR', 795.6, 352.6),
      ...move(338.4, FEE), ...cardLine(325.9, '', FEE),
      ...move(312.6, F1), ...cardLine(299.7, '00011-000000/GERAL', F1),
      ...move(286.8, F2),
      it('Débito SEPA credor: rodapé da página', 311.8, 113.1),
    ],
    [
      ...top(400, number, total),
      it('Detalhes da transação', 23.3, 378.9), ...header(362.5),
      ...move(338.4, F3),
      ...cardLine(325.9, '00022-000000/AA00BB', { qty: 46.32, net: 71.83, vat: 16.52, total: carTotal }),
      it('Detalhes da transação', 23.3, 300), ...header(290, true),
      ...move(270, EV), ...cardLine(257, '30001-EQUIPA TESTE', EV),
    ],
  ];
}

/* ---------- leitura das faturas ---------- */

test('números das faturas', () => {
  assert.equal(numberOf('1.5723'), 1.5723);
  assert.equal(numberOf('23,0'), 23);
  assert.equal(numberOf('23,0 %'), 23);
  assert.equal(numberOf('1,234.56'), 1234.56);
  assert.equal(numberOf('-4.10'), -4.1);
  for (const x of ['', 'EUR', '15/08/2026', '13:55', '1.2.3']) assert.equal(numberOf(x), null, x);
});

test('produtos de combustível e carregamentos (o resto fica de fora)', () => {
  assert.equal(fuelKind('Diesel Superior'), 'combustivel');
  assert.equal(fuelKind('Gasolina 98'), 'combustivel');
  assert.equal(fuelKind('Ad Blue'), 'adblue');
  assert.equal(fuelKind('E-CHARGE FAST'), 'eletricidade');
  for (const p of ['Fee de gestão', 'Relatório Contro', 'atom-e', 'Primeira mensali', '']) assert.equal(fuelKind(p), null, p);
});

test('cartões: número, nome gravado e carro da matrícula', () => {
  assert.deepEqual(cardParts('00022-000000/AA00BB'), { number: '00022-000000', name: 'AA00BB' });
  assert.deepEqual(cardParts('30001-EQUIPA TESTE'), { number: '30001', name: 'EQUIPA TESTE' });
  const vehicles = [{ id: 1, plate: 'AA-00-BB' }, { id: 2, plate: '11-CC-22' }];
  assert.equal(vehicleForCard('00022-000000/AA00BB', vehicles).id, 1);
  assert.equal(vehicleForCard('00033-000000/11-CC-22', vehicles).id, 2);
  assert.equal(vehicleForCard('00011-000000/GERAL', vehicles), null);
  assert.equal(vehicleForCard('30001-EQUIPA TESTE', vehicles), null);
  assert.equal(cardNumber({ code: '00022-000000/AA00BB' }), '00022-000000');
  assert.equal(cardNumber({ code: '30001-EQUIPA TESTE' }), '30001');
  assert.equal(cardLabel({ code: '30001-EQUIPA TESTE', name: 'Carros elétricos' }), 'Carros elétricos');
});

test('fatura: número, data, total e movimentos de cada cartão, mesmo a passar de página', () => {
  const inv = parseRadius(invoicePages());
  assert.deepEqual(inv.problems, []);
  assert.equal(inv.number, '9999/00000001');
  assert.equal(inv.date, '2026-08-23');
  assert.equal(inv.client, 'ED000000001');
  assert.equal(inv.total, 207.67);
  assert.deepEqual(inv.cards.map(c => [c.code, c.rows.length, c.total]),
    [['', 1, 1.23], ['00011-000000/GERAL', 1, 67.07], ['00022-000000/AA00BB', 2, 88.35], ['30001-EQUIPA TESTE', 1, 51.02]]);
  const [f2, f3] = inv.cards[2].rows;
  assert.deepEqual([f2.date, f2.time, f2.km, f2.place, f2.zone, f2.product, f2.qty, f2.price, f2.net, f2.vat, f2.total],
    ['2026-08-18', '08:07', 120500, 'POSTO DO RIO', 'EDC BP', 'Diesel Superior', 41.32, 1.6416, 67.83, 15.6, 83.43]);
  assert.equal(f3.product, 'Ad Blue');
  const ev = inv.cards[3].rows[0];
  assert.deepEqual([ev.date, ev.end, ev.place, ev.zone, ev.product, ev.qty, ev.km], ['2026-08-17', '17/08/2026 18:01', 'CARREGADOR DA PONTE', 'EDC Plug Plus', 'E-CHARGE FAST', 71.3, null]);
  assert.equal(inv.cards[0].rows[0].date, null); // as taxas não têm data
});

test('fatura: só o combustível e os carregamentos se gravam', () => {
  const out = fuelOf(parseRadius(invoicePages()));
  assert.equal(out.number, '9999/00000001');
  assert.equal(out.total, 207.67);
  assert.equal(out.fuel_total, 206.44);
  assert.deepEqual(out.moves.map(m => [m.card, m.kind, m.date, m.qty, m.total, m.km]), [
    ['00011-000000/GERAL', 'combustivel', '2026-08-15', 34.68, 67.07, null],
    ['00022-000000/AA00BB', 'combustivel', '2026-08-18', 41.32, 83.43, 120500],
    ['00022-000000/AA00BB', 'adblue', '2026-08-19', 5, 4.92, 121100],
    ['30001-EQUIPA TESTE', 'eletricidade', '2026-08-17', 71.3, 51.02, null],
  ]);
});

test('fatura: se as contas não batem certo, diz porquê', () => {
  const card = parseRadius(invoicePages({ carTotal: 90 }));
  assert.ok(card.problems.some(p => p.includes('00022-000000/AA00BB') && p.includes('88.35')), card.problems.join(' / '));
  const total = parseRadius(invoicePages({ total: 300 }));
  assert.ok(total.problems.some(p => p.includes('300.00')), total.problems.join(' / '));
  const empty = parseRadius([[it('Outro documento qualquer', 30, 500)]]);
  assert.ok(empty.problems.includes('Não se encontrou o número da fatura'));
});

/* ---------- consumo e totais ---------- */

const fuel = (date, qty, total, km, extra = {}) => ({ kind: 'combustivel', date, time: '10:00', qty, total, km, card_id: 1, ...extra });

test('quilómetros da bomba: os enganos ficam de fora', () => {
  const r = [fuel('2026-01-05', 40, 60, 120000), fuel('2026-01-20', 40, 60, 139994), fuel('2026-02-03', 40, 60, 120800),
    fuel('2026-02-20', 40, 60, 0), fuel('2026-03-01', 40, 60, 121500), fuel('2026-03-15', 40, 60, 168), fuel('2026-04-01', 40, 60, 122300)];
  assert.deepEqual(cleanKm(r).map(x => x.km), [120000, 120800, 121500, 122300]);
  assert.deepEqual(lastKm(r), { km: 122300, date: '2026-04-01' });
});

test('consumo médio: litros depois da primeira leitura até à última, aos 100 km', () => {
  const r = [fuel('2026-01-05', 50, 80, 100000), fuel('2026-01-20', 40, 64, 100600), fuel('2026-02-03', 45, 72, 101200),
    fuel('2026-02-20', 35, 56, 0), fuel('2026-03-01', 40, 64, 101800), { kind: 'adblue', date: '2026-03-02', qty: 5, total: 5, km: 101810, card_id: 1 }];
  const c = consumption(r);
  assert.equal(c.km, 1800);
  assert.equal(c.litres, 160); // 40 + 45 + 35 + 40 (os 50 L da primeira leitura ficam de fora; o AdBlue não conta)
  assert.equal(c.cost, 256);
  assert.equal(c.per100.toFixed(2), '8.89');
  assert.equal(c.perKm.toFixed(3), '0.142');
  // Com poucos km ou poucas leituras, não se calcula.
  assert.equal(consumption(r.slice(0, 2)), null);
  assert.equal(consumption([fuel('2026-01-05', 50, 80, 100000), fuel('2026-01-20', 40, 64, 100300), fuel('2026-01-21', 40, 64, 100400), fuel('2026-01-22', 40, 64, 100450)]), null);
});

test('resumo do ano: por carro, cartões sem carro, por mês e preço médio', () => {
  const cards = [{ id: 1, code: '00022-000000/AA00BB', vehicle_id: 7 }, { id: 2, code: '00011-000000/GERAL', vehicle_id: null }];
  const vehicles = [{ id: 7, plate: 'AA-00-BB', make: 'Marca', model: 'Modelo' }, { id: 8, plate: '11-CC-22', make: 'Outra', model: 'Carrinha' }];
  const moves = [
    fuel('2026-01-05', 40, 60, null), fuel('2026-02-05', 50, 80, null),
    fuel('2026-02-06', 30, 45, null, { card_id: 2 }),
    fuel('2026-02-07', 20, 30, null, { card_id: 2, vehicle_id: 8 }), // este abastecimento foi de outro carro
    { kind: 'eletricidade', date: '2026-03-01', qty: 70, total: 50, card_id: 2 },
    ...historyMoves([{ id: 3, vehicle_id: 8, date: '2026-03-09', description: 'Abastecimento pago à parte', cost: 25, supplier: null, km: null }]),
  ];
  const s = fuelSummary({ moves, cards, vehicles });
  assert.equal(s.total, 290);
  assert.equal(s.litres, 140);
  assert.equal(s.kwh, 70);
  assert.equal(s.count, 5);
  assert.deepEqual(s.months.slice(0, 4), [60, 155, 75, 0]);
  assert.deepEqual(s.cars.map(c => [c.vehicle.plate, c.total, c.litres, c.count, c.manual]), [['AA-00-BB', 140, 90, 2, 0], ['11-CC-22', 55, 20, 1, 1]]);
  assert.deepEqual(s.free.map(f => [f.card.code, f.total, f.litres, f.kwh]), [['00011-000000/GERAL', 95, 30, 70]]);
  assert.equal(avgPrice(moves).toFixed(4), (215 / 140).toFixed(4));
});

/* ---------- servidor ---------- */

const env = { DB: fakeD1() };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const telmo = await person('telmo', 'equipa', 'frota');
const rui = await person('rui', 'equipa', 'conformidade');
const car = await db.insert('vehicles', { plate: 'AA-00-BB', make: 'Marca', model: 'Modelo', fuel: 'Gasóleo', km: 119000 });
const van = await db.insert('vehicles', { plate: '11-CC-22', make: 'Outra', model: 'Carrinha', fuel: 'Gasóleo', km: 50000 });

async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const first = { ...fuelOf(parseRadius(invoicePages())), file_name: 'fatura-1.pdf' };
const second = {
  number: '9999/00000002', date: '2026-08-30', total: 50.23, file_name: 'fatura-2.pdf',
  moves: [{ card: '00022-000000/AA00BB', kind: 'combustivel', date: '2026-08-28', time: '09:10', place: 'POSTO DO VALE', product: 'Diesel', qty: 30, price: 1.3333, net: 40, vat: 9.2, total: 49.2, km: 121900 }],
};

test('carregar faturas: só se a frota já veio da antiga aplicação e só com acesso à frota', async () => {
  let r = await call('POST', '/api/frota/fuel/invoices', telmo, { invoices: [first] });
  assert.equal(r.status, 409);
  await setSetting(db, 'frota_importada', JSON.stringify({ at: '2026-12-01T10:00:00Z', counts: {} }));
  r = await call('POST', '/api/frota/fuel/invoices', rui, { invoices: [first], dry_run: true });
  assert.equal(r.status, 403);
  r = await call('GET', '/api/frota/fuel', rui);
  assert.equal(r.status, 403);
});

test('carregar faturas: primeiro o que vai acontecer, depois grava, e não repete', async () => {
  let r = await call('POST', '/api/frota/fuel/invoices', telmo, { invoices: [first, second], dry_run: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.invoices.map(i => [i.number, i.exists, i.moves, i.fuel_total]), [['9999/00000001', false, 4, 206.44], ['9999/00000002', false, 1, 49.2]]);
  assert.deepEqual(r.data.cards_new.map(c => [c.code, c.name, c.vehicle?.plate ?? null]),
    [['00011-000000/GERAL', 'GERAL', null], ['00022-000000/AA00BB', 'AA00BB', 'AA-00-BB'], ['30001-EQUIPA TESTE', 'EQUIPA TESTE', null]]);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fleet_fuel')).n, 0);

  r = await call('POST', '/api/frota/fuel/invoices', telmo, { invoices: [first] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.added, r.data.moves], [1, 4]);
  r = await call('POST', '/api/frota/fuel/invoices', telmo, { invoices: [first, second] });
  assert.deepEqual([r.data.added, r.data.moves], [1, 1]);
  assert.deepEqual(r.data.invoices.map(i => i.exists), [true, false]);
  assert.deepEqual(r.data.cards_new, []);
  r = await call('POST', '/api/frota/fuel/invoices', telmo, { invoices: [first, second] });
  assert.deepEqual([r.data.added, r.data.moves], [0, 0]);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fleet_fuel')).n, 5);
  const inv = await db.first(`SELECT * FROM fleet_fuel_invoices WHERE number = '9999/00000001'`);
  assert.deepEqual([inv.total, inv.fuel_total, inv.moves, inv.file_name, inv.created_by], [207.67, 206.44, 4, 'fatura-1.pdf', telmo.id]);
});

test('carregar faturas: valida o que chega', async () => {
  const bad = (patch, move = {}) => ({ invoices: [{ ...second, number: '9999/00000099', ...patch, moves: [{ ...second.moves[0], ...move }] }] });
  for (const [b, what] of [[bad({ number: '' }), 'número'], [bad({ date: '2026-13-01' }), 'data'], [bad({}, { kind: 'gas' }), 'tipo'],
    [bad({}, { total: 'muito' }), 'valor'], [bad({}, { card: '' }), 'cartão'], [{ invoices: [] }, 'vazio'], [{ invoices: [second, second] }, 'repetida']]) {
    assert.equal((await call('POST', '/api/frota/fuel/invoices', telmo, b)).status, 400, what);
  }
});

test('página Combustível, ficha do veículo e custos do painel', async () => {
  let r = await call('GET', '/api/frota/fuel?year=2026', telmo);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.cards.map(c => [c.code, c.name, c.vehicle_id, c.uses]),
    [['00011-000000/GERAL', 'GERAL', null, 1], ['00022-000000/AA00BB', 'AA00BB', car, 3], ['30001-EQUIPA TESTE', 'EQUIPA TESTE', null, 1]]);
  assert.equal(r.data.moves.length, 5);
  assert.deepEqual(r.data.invoices.map(i => i.number), ['9999/00000002', '9999/00000001']);
  assert.equal(r.data.last_invoice, '2026-08-30');
  assert.ok(r.data.years.includes('2026'));
  const s = fuelSummary({ moves: [...r.data.moves, ...historyMoves(r.data.history)], cards: r.data.cards, vehicles: [{ id: car, plate: 'AA-00-BB' }, { id: van, plate: '11-CC-22' }] });
  assert.equal(s.total, 255.64);
  assert.deepEqual(s.cars.map(c => [c.vehicle.plate, c.total]), [['AA-00-BB', 137.55]]);

  r = await call('GET', `/api/frota/vehicles/${car}`, telmo);
  assert.equal(r.data.fuel.moves.length, 3);
  assert.deepEqual(r.data.fuel.cards.map(c => c.code), ['00022-000000/AA00BB']);

  r = await call('GET', '/api/frota/overview', telmo);
  const comb = r.data.costs.byCategory.find(c => c.category === 'combustivel');
  assert.equal(Math.round(comb.total * 100), 25564);

  r = await call('GET', '/api/frota/fuel?year=2026&format=csv', telmo);
  assert.match(r.data, /Data";"Hora";"Matrícula/);
  assert.match(r.data, /"28\/08\/2026";"09:10";"AA-00-BB";"Marca Modelo"/);
});

test('cartões: mudar o carro e o nome; apagar uma fatura leva os movimentos dela', async () => {
  const card = await db.first(`SELECT * FROM fleet_cards WHERE code = '00011-000000/GERAL'`);
  let r = await call('PUT', `/api/frota/fuel/cards/${card.id}`, telmo, { vehicle_id: van, name: 'Cartão da carrinha', notes: 'Teste' });
  assert.equal(r.status, 200);
  r = await call('GET', `/api/frota/vehicles/${van}`, telmo);
  assert.equal(r.data.fuel.moves.length, 1);
  assert.equal(r.data.fuel.cards[0].name, 'Cartão da carrinha');
  assert.equal((await call('PUT', `/api/frota/fuel/cards/${card.id}`, telmo, { vehicle_id: 9999 })).status, 404);
  r = await call('PUT', `/api/frota/fuel/cards/${card.id}`, telmo, { vehicle_id: null, name: '' });
  assert.equal((await db.getRow('fleet_cards', card.id)).vehicle_id, null);
  assert.equal((await db.getRow('fleet_cards', card.id)).name, null);

  const inv = await db.first(`SELECT id FROM fleet_fuel_invoices WHERE number = '9999/00000002'`);
  r = await call('DELETE', `/api/frota/fuel/invoices/${inv.id}`, telmo);
  assert.equal(r.status, 200);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fleet_fuel')).n, 4);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fleet_fuel_invoices')).n, 1);
  // Volta a poder carregar-se.
  r = await call('POST', '/api/frota/fuel/invoices', telmo, { invoices: [second] });
  assert.deepEqual([r.data.added, r.data.moves], [1, 1]);
});

test('apagar um veículo não apaga o combustível: o cartão fica sem carro', async () => {
  const extra = await db.insert('vehicles', { plate: '22-DD-33', make: 'Marca', model: 'Velho', km: 1000 });
  const card = await db.first(`SELECT * FROM fleet_cards WHERE code = '30001-EQUIPA TESTE'`);
  await call('PUT', `/api/frota/fuel/cards/${card.id}`, telmo, { vehicle_id: extra });
  const r = await call('DELETE', `/api/frota/vehicles/${extra}`, telmo);
  assert.equal(r.status, 200);
  assert.equal((await db.getRow('fleet_cards', card.id)).vehicle_id, null);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fleet_fuel WHERE card_id = ?', card.id)).n, 1);
});

/* ---------- ZIP com as faturas ---------- */

// Um ZIP feito à mão, como os dos programas de compressão: cada ficheiro comprimido ("deflate") ou guardado tal como está.
function zipOf(entries) {
  const parts = [], index = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = e.deflate ? deflateRawSync(e.data) : e.data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(e.deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(e.data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    parts.push(local, name, data); index.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

test('ZIP: lê os PDF (comprimidos ou não) e deixa de fora os do macOS e os outros ficheiros', async () => {
  const a = Buffer.from('%PDF-1.4 fatura de teste '.repeat(40)), b = Buffer.from('%PDF-1.4 outra fatura');
  const zip = zipOf([
    { name: 'faturas/a.pdf', data: a, deflate: true },
    { name: '__MACOSX/faturas/._a.pdf', data: Buffer.from('x') },
    { name: 'notas.txt', data: Buffer.from('nada') },
    { name: 'B.PDF', data: b },
  ]);
  const files = await filesInZip(zip, n => /\.pdf$/i.test(n));
  assert.deepEqual(files.map(f => f.name), ['a.pdf', 'B.PDF']);
  assert.equal(Buffer.from(files[0].data).toString(), a.toString());
  assert.equal(Buffer.from(files[1].data).toString(), b.toString());
  assert.equal((await filesInZip(zip)).length, 3);
  await assert.rejects(filesInZip(new Uint8Array(100)), ZipError);
  await assert.rejects(filesInZip(zip.slice(0, zip.length - 30)), ZipError);
});
