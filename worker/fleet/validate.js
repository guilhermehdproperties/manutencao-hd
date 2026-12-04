// Frota: validação dos dados que chegam da aplicação.
import * as R from '../../public/js/rules.js';
import { bad } from '../http.js';

export function str(v, max = 200) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

export function num(v, { max = 1e9, integer = false, label = 'número' } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw bad(`Valor inválido em ${label}.`);
  return integer ? Math.round(n) : Math.round(n * 100) / 100;
}

export function date(v, label = 'data') {
  if (v === undefined || v === null || v === '') return null;
  if (!R.isDate(v)) throw bad(`Data inválida em ${label}.`);
  return v;
}

export function oneOf(v, allowed, fallback, label = 'campo') {
  if (v === undefined || v === null || v === '') return fallback;
  const ok = Array.isArray(allowed) ? allowed.includes(v) : Object.hasOwn(allowed, v);
  if (!ok) throw bad(`Valor inválido em ${label}.`);
  return v;
}

export const id = v => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad('Identificador inválido.');
  return n;
};

// Matrículas portuguesas: "aa00aa" passa a "AA-00-AA".
export function plate(v) {
  let p = str(v, 20)?.toUpperCase().replace(/\s+/g, '');
  if (!p) throw bad('Indique a matrícula.');
  if (/^[A-Z0-9]{6}$/.test(p)) p = p.match(/.{2}/g).join('-');
  return p;
}

export function emails(v) {
  const list = String(v || '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
  if (!list.length) throw bad('Indique pelo menos um email.');
  for (const e of list) if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw bad(`Email inválido: ${e}`);
  return list.join(', ');
}

/* ---------- formulários ---------- */

export function vehicleInput(b) {
  const make = str(b.make, 60), model = str(b.model, 60);
  if (!make || !model) throw bad('Indique a marca e o modelo.');
  return {
    plate: plate(b.plate),
    make, model,
    version: str(b.version, 80),
    category: oneOf(b.category, R.CATEGORIES, 'ligeiro_passageiros', 'categoria'),
    fuel: oneOf(b.fuel, R.FUELS, null, 'combustível'),
    first_registration: date(b.first_registration, '1.ª matrícula'),
    vin: str(b.vin, 32)?.toUpperCase() ?? null,
    engine_cc: num(b.engine_cc, { integer: true, max: 20000, label: 'cilindrada' }),
    power_hp: num(b.power_hp, { integer: true, max: 2000, label: 'potência' }),
    gearbox: str(b.gearbox, 40),
    color: str(b.color, 40),
    seats: num(b.seats, { integer: true, max: 100, label: 'lugares' }),
    gross_weight_kg: num(b.gross_weight_kg, { integer: true, max: 100000, label: 'peso bruto' }),
    km: num(b.km, { integer: true, max: 5e6, label: 'quilómetros' }) ?? 0,
    team: str(b.team, 80),
    base: str(b.base, 80),
    status: oneOf(b.status, R.STATUSES, 'ativo', 'estado'),
    insurer: str(b.insurer, 80),
    policy_number: str(b.policy_number, 60),
    purchase_date: date(b.purchase_date, 'data de compra'),
    purchase_price: num(b.purchase_price, { max: 1e7, label: 'valor de compra' }),
    seller: str(b.seller, 120),
    via_verde: str(b.via_verde, 40),
    fuel_card: str(b.fuel_card, 80),
    notes: str(b.notes, 2000),
  };
}

export function deadlineInput(b, fallbackType) {
  const row = {
    type: oneOf(b.type, R.TYPES, fallbackType, 'tipo'),
    title: str(b.title, 80),
    due_date: date(b.due_date, 'data limite'),
    due_km: num(b.due_km, { integer: true, max: 5e6, label: 'limite de km' }),
    repeat_months: num(b.repeat_months, { integer: true, max: 240, label: 'repetição em meses' }),
    repeat_km: num(b.repeat_km, { integer: true, max: 1e6, label: 'repetição em km' }),
    notes: str(b.notes, 1000),
  };
  if (!row.type) throw bad('Escolha o tipo de prazo.');
  if (!row.due_date && row.due_km === null) throw bad('Indique uma data limite ou um limite de quilómetros.');
  if (row.type === 'outro' && !row.title) throw bad('Dê um nome a este prazo.');
  return row;
}

export function historyInput(b) {
  const row = {
    date: date(b.date, 'data') ,
    category: oneOf(b.category, R.HISTORY_CATEGORIES, null, 'categoria'),
    description: str(b.description, 200),
    cost: num(b.cost, { max: 1e7, label: 'custo' }),
    km: num(b.km, { integer: true, max: 5e6, label: 'quilómetros' }),
    supplier: str(b.supplier, 120),
    notes: str(b.notes, 2000),
  };
  if (!row.date) throw bad('Indique a data.');
  if (!row.category) throw bad('Escolha a categoria.');
  if (!row.description) throw bad('Escreva uma descrição.');
  return row;
}
