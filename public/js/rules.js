// Datas (sempre "AAAA-MM-DD", fuso de Lisboa) e regras dos prazos portugueses.

export const TZ = 'Europe/Lisbon';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isDate = s => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

export function todayLisbon(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function hourLisbon(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
}

const toUTC = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const fromUTC = t => new Date(t).toISOString().slice(0, 10);

export const diffDays = (a, b) => Math.round((toUTC(a) - toUTC(b)) / 864e5);

export function addDays(s, n) {
  return fromUTC(toUTC(s) + n * 864e5);
}

// Soma meses mantendo o dia; 31/01 + 1 mês = 28 ou 29/02.
export function addMonths(s, n) {
  const y = +s.slice(0, 4), m = +s.slice(5, 7) - 1 + n, d = +s.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fromUTC(Date.UTC(y, m, Math.min(d, last)));
}

export const addYears = (s, n) => addMonths(s, n * 12);

export const endOfMonth = (y, m) => fromUTC(Date.UTC(y, m, 0)); // m: 1-12

export const fmtDate = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';

export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/* ---------- catálogo ---------- */

export const CATEGORIES = {
  ligeiro_passageiros: 'Ligeiro de passageiros',
  ligeiro_mercadorias: 'Ligeiro de mercadorias',
  pesado: 'Pesado',
  motociclo: 'Motociclo',
  outro: 'Outro',
};

export const FUELS = ['Gasóleo', 'Gasolina', 'Híbrido', 'Híbrido plug-in', 'Elétrico', 'GPL', 'Outro'];

export const STATUSES = { ativo: 'Ativo', oficina: 'Em oficina', inativo: 'Inativo', vendido: 'Vendido' };

export const TYPES = {
  seguro: 'Seguro automóvel',
  ipo: 'Inspeção periódica (IPO)',
  iuc: 'IUC',
  revisao: 'Revisão',
  pneus: 'Pneus',
  renting: 'Fim do renting / leasing',
  outro: 'Outro',
};

export const HISTORY_CATEGORIES = {
  combustivel: 'Combustível',
  manutencao: 'Manutenção',
  reparacao: 'Reparações',
  seguro: 'Seguros',
  taxas: 'Inspeções e impostos',
  compra: 'Compra e contratos',
  outro: 'Outros',
};

// Categoria de histórico criada quando um prazo é marcado como feito.
export const HISTORY_FOR_TYPE = { seguro: 'seguro', ipo: 'taxas', iuc: 'taxas', revisao: 'manutencao', pneus: 'manutencao', renting: 'compra', outro: 'outro' };

/* ---------- regras ---------- */

// IPO (DL 144/2012): ligeiros de passageiros aos 4 anos, depois de 2 em 2 até aos 8, depois anual;
// ligeiros de mercadorias aos 2 anos, depois anual; pesados todos os anos.
function isIpoYear(category, years) {
  if (category === 'ligeiro_passageiros') return years === 4 || years === 6 || years >= 8;
  if (category === 'ligeiro_mercadorias') return years >= 2;
  if (category === 'pesado') return years >= 1;
  return false;
}

export const hasIpoRule = category => ['ligeiro_passageiros', 'ligeiro_mercadorias', 'pesado'].includes(category);

// Primeira data de inspeção estritamente depois de `after`.
export function nextIpo(firstReg, category, after) {
  if (!isDate(firstReg) || !hasIpoRule(category)) return null;
  for (let y = 1; y <= 80; y++) {
    if (!isIpoYear(category, y)) continue;
    const d = addYears(firstReg, y);
    if (d > after) return d;
  }
  return null;
}

// IUC: pago até ao fim do mês de aniversário da matrícula. Elétricos estão isentos.
export function nextIuc(firstReg, after) {
  if (!isDate(firstReg)) return null;
  const month = +firstReg.slice(5, 7);
  let y = +after.slice(0, 4);
  let d = endOfMonth(y, month);
  while (d <= after) d = endOfMonth(++y, month);
  return d;
}

export const iucExempt = fuel => fuel === 'Elétrico';

/**
 * Próximo prazo depois de marcar um prazo como feito.
 * Seguro, IPO e IUC seguem o calendário (não mudam se forem tratados mais cedo);
 * revisões, pneus e outros contam a partir da data e dos km em que foram feitos.
 */
export function nextDeadline(deadline, vehicle, doneDate, doneKm) {
  const t = deadline.type;
  let due_date = null, due_km = null;
  if (t === 'renting') return null;
  if (t === 'ipo' && hasIpoRule(vehicle.category)) due_date = nextIpo(vehicle.first_registration, vehicle.category, deadline.due_date || doneDate);
  else if (t === 'iuc' && deadline.due_date) due_date = endOfMonth(+deadline.due_date.slice(0, 4) + 1, +deadline.due_date.slice(5, 7));
  else if (t === 'seguro' && deadline.due_date) due_date = addMonths(deadline.due_date, deadline.repeat_months || 12);
  else if (deadline.repeat_months) due_date = addMonths(doneDate, deadline.repeat_months);
  if (deadline.repeat_km && Number.isFinite(doneKm)) due_km = doneKm + deadline.repeat_km;
  if (!due_date && !due_km) return null;
  return { due_date, due_km };
}

/* ---------- estado de cada prazo (painel da frota e página inicial) ---------- */

// Veículos em uso: os prazos dos outros (inativos ou vendidos) não contam.
export const activeVehicle = v => v.status === 'ativo' || v.status === 'oficina';
// Km que faltam para um prazo por km contar como "esta semana" e "próximos 30 dias".
export const KM_WEEK = 500, KM_MONTH = 2000;

// Estado de um prazo: vencido (crit), esta semana (warn), próximos 30 dias (soon) ou em dia (ok); com os dias e os km que faltam.
export function statusOf(d, vkm, today) {
  const left = d.due_date ? diffDays(d.due_date, today) : Infinity;
  const kmLeft = d.due_km != null ? d.due_km - vkm : Infinity;
  const base = { left, kmLeft };
  if (left < 0 || kmLeft <= 0) return { ...base, key: 'crit', label: 'Vencido', icon: 'alert' };
  if (left <= 7 || kmLeft <= KM_WEEK) return { ...base, key: 'warn', label: 'Esta semana', icon: 'clock' };
  if (left <= 30 || kmLeft <= KM_MONTH) return { ...base, key: 'soon', label: 'Próximos 30 dias', icon: 'cal-clock' };
  return { ...base, key: 'ok', label: 'Em dia', icon: 'check' };
}
