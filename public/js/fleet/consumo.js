// Combustível da frota: regras partilhadas pelos ecrãs e pelos testes (test/combustivel.test.js).
// Os movimentos vêm das faturas dos cartões (fleet_fuel) e dos registos do Histórico com a categoria Combustível
// (só com o valor). O carro de um movimento é o dele, se tiver, ou o do cartão.

export const KINDS = { combustivel: 'Combustível', adblue: 'AdBlue', eletricidade: 'Carregamento elétrico' };
export const unitOf = kind => kind === 'eletricidade' ? 'kWh' : 'L';
export const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const cents = n => Math.round((n || 0) * 100);
const sum = (list, f) => list.reduce((a, x) => a + cents(f(x)), 0) / 100;
const when = m => `${m.date} ${m.time || ''}`;
const byWhen = (a, b) => when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : (a.id || 0) - (b.id || 0);

export const vehicleOf = (m, cardsById) => m.vehicle_id ?? cardsById.get(m.card_id)?.vehicle_id ?? null;

// Leituras de quilómetros escritas na bomba, por ordem de data: ficam as da sequência crescente mais longa.
// Assim os enganos (139 994 no meio de leituras de 130 000, ou 168 em vez de 168 000) ficam de fora.
export function cleanKm(readings) {
  const list = readings.filter(r => r.km > 0);
  if (!list.length) return [];
  const len = list.map(() => 1), prev = list.map(() => -1);
  for (let i = 1; i < list.length; i++) {
    for (let j = 0; j < i; j++) {
      if (list[j].km <= list[i].km && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
    }
  }
  let i = len.indexOf(Math.max(...len));
  const out = [];
  while (i >= 0) { out.unshift(list[i]); i = prev[i]; }
  return out;
}

// Consumo médio de um carro (litros aos 100 km e custo por km) entre a primeira e a última leitura válida dos km:
// os litros abastecidos depois da primeira leitura até à última, a dividir pelos km feitos entretanto.
// É aproximado (supõe que se enche o depósito); só com pelo menos 500 km e 3 abastecimentos entre as leituras.
export function consumption(moves) {
  const fuel = moves.filter(m => m.kind === 'combustivel' && m.qty > 0).sort(byWhen);
  const kept = cleanKm(fuel);
  if (kept.length < 2) return null;
  const first = kept[0], last = kept.at(-1);
  const km = last.km - first.km;
  const between = fuel.slice(fuel.indexOf(first) + 1, fuel.indexOf(last) + 1);
  if (km < 500 || between.length < 3) return null;
  const litres = sum(between, m => m.qty);
  const cost = sum(between, m => m.total);
  return { km, litres, cost, per100: litres / km * 100, perKm: cost / km, from: first.date, to: last.date, fromKm: first.km, toKm: last.km };
}

// Última leitura válida dos km na bomba (para comparar com os km da ficha).
export function lastKm(moves) {
  const kept = cleanKm(moves.filter(m => m.kind === 'combustivel').sort(byWhen));
  return kept.length ? { km: kept.at(-1).km, date: kept.at(-1).date } : null;
}

function totals(list) {
  const months = Array(12).fill(0);
  for (const m of list) months[Number(m.date.slice(5, 7)) - 1] += cents(m.total);
  return {
    total: sum(list, m => m.total),
    litres: sum(list.filter(m => m.kind === 'combustivel' || m.kind === 'adblue'), m => m.qty),
    fuelLitres: sum(list.filter(m => m.kind === 'combustivel'), m => m.qty),
    kwh: sum(list.filter(m => m.kind === 'eletricidade'), m => m.qty),
    count: list.filter(m => m.kind !== 'historico').length,
    manual: list.filter(m => m.kind === 'historico').length,
    months: months.map(c => c / 100),
  };
}

// Registos do Histórico com a categoria Combustível, como movimentos sem quantidade.
export const historyMoves = rows => rows.map(h => ({
  id: `h${h.id}`, history_id: h.id, kind: 'historico', date: h.date, time: null, vehicle_id: h.vehicle_id, card_id: null,
  place: h.supplier, product: h.description, qty: null, total: h.cost || 0, km: h.km,
}));

// Resumo de um conjunto de movimentos (normalmente de um ano): por carro, cartões sem carro e por mês.
export function fuelSummary({ moves, cards, vehicles }) {
  const cardsById = new Map(cards.map(c => [c.id, c]));
  const list = [...moves].sort(byWhen);
  const byVehicle = Map.groupBy(list.filter(m => vehicleOf(m, cardsById) !== null), m => vehicleOf(m, cardsById));
  const loose = Map.groupBy(list.filter(m => vehicleOf(m, cardsById) === null), m => m.card_id ?? 0);
  const cars = vehicles.filter(v => byVehicle.has(v.id)).map(v => {
    const mine = byVehicle.get(v.id);
    return { vehicle: v, cards: cards.filter(c => c.vehicle_id === v.id), ...totals(mine), consumption: consumption(mine), lastKm: lastKm(mine), moves: mine };
  }).sort((a, b) => b.total - a.total);
  const free = [...loose.entries()].map(([cid, mine]) => ({ card: cardsById.get(cid) || null, ...totals(mine), moves: mine }))
    .sort((a, b) => b.total - a.total);
  return { ...totals(list), cars, free, avgPrice: avgPrice(list) };
}

// Preço médio por litro de combustível (com IVA), pelo total pago e os litros.
export function avgPrice(list) {
  const fuel = list.filter(m => m.kind === 'combustivel' && m.qty > 0);
  const litres = sum(fuel, m => m.qty);
  return litres ? sum(fuel, m => m.total) / litres : null;
}

// Nome a mostrar de um cartão: o nome dado na aplicação ou o que vem gravado no cartão.
export const cardLabel = c => c ? (c.name || c.code) : 'Sem cartão';
// Número do cartão sem o nome gravado ("00022-000000/AA00BB" → "00022-000000").
export const cardNumber = c => c ? String(c.code).replace(/\/.*$/, '').replace(/^(\d+)-[^\d].*$/, '$1') : '';
