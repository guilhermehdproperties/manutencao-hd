// Frota: utilitários próprios (matrículas, quilómetros, estado dos prazos), mais os gerais da aplicação.
// Os ecrãs da frota importam tudo daqui, como faziam na antiga aplicação.
import * as R from '../rules.js';
import { html, raw, icon, api as baseApi, eur, parseNum, toast, openModal, closeModal, modalOpen, submitModal, modalHead, showFormError, busy, confirmDialog, field, readForm } from '../core.js';
export { R, html, raw, icon, eur, parseNum, toast, openModal, closeModal, modalOpen, submitModal, modalHead, showFormError, busy, confirmDialog, field, readForm };

// Pedidos da frota: "/vehicles/3" vai para "/api/frota/vehicles/3".
export const api = (path, opts) => baseApi('/frota' + path, opts);
// Fotografias e documentos dos veículos.
export const fileUrl = (fid, download = false) => `/ficheiros/frota/${fid}${download ? '?download' : ''}`;

export const plate = (p, lg) => html`<span class="plate${lg ? ' lg' : ''}" aria-label="Matrícula ${p}"><span class="eu"><i></i>P</span><span class="pn">${p}</span></span>`;

/* ---------- formatação ---------- */

const nf = new Intl.NumberFormat('pt-PT');
export const km = n => `${nf.format(n)} km`;
export const eur0 = n => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0);
export const vname = v => `${v.make} ${v.model}`;
export const longDate = s => new Date(s + 'T12:00:00').toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' });
export const fmtDate = s => R.fmtDate(s);

export const numAttrs = 'inputmode="decimal" autocomplete="off"';
export const fmtInputNum = n => n == null ? '' : nf.format(n);
export const fmtInputMoney = n => n == null ? '' : String(n).replace('.', ',');

/* ---------- catálogos ---------- */

export const TYPE_ICON = { seguro: 'shield', ipo: 'clipboard', iuc: 'landmark', revisao: 'wrench', pneus: 'tyre', renting: 'key', outro: 'calendar' };
export const HIST_ICON = {
  combustivel: ['fuel', 'ic-mute'], manutencao: ['wrench', 'ic-soon'], reparacao: ['wrench', 'ic-warn'], seguro: ['shield', 'ic-ok'],
  taxas: ['landmark', 'ic-mute'], compra: ['tag', 'ic-mute'], outro: ['file', 'ic-mute'],
};
export const taskName = d => d.type === 'outro' && d.title ? d.title : R.TYPES[d.type];

/* ---------- estado dos prazos ---------- */

export const KM_WEEK = 500, KM_MONTH = 2000;
export const GROUPS = {
  crit: { label: 'Vencidos', icon: 'alert' },
  warn: { label: 'Esta semana', icon: 'clock' },
  soon: { label: 'Próximos 30 dias', icon: 'cal-clock' },
  ok: { label: 'Em dia', icon: 'check-circle' },
};
export const SEV = ['crit', 'warn', 'soon', 'ok'];

export function statusOf(d, vkm, today) {
  const left = d.due_date ? R.diffDays(d.due_date, today) : Infinity;
  const kmLeft = d.due_km != null ? d.due_km - vkm : Infinity;
  const base = { left, kmLeft };
  if (left < 0 || kmLeft <= 0) return { ...base, key: 'crit', label: 'Vencido', icon: 'alert' };
  if (left <= 7 || kmLeft <= KM_WEEK) return { ...base, key: 'warn', label: 'Esta semana', icon: 'clock' };
  if (left <= 30 || kmLeft <= KM_MONTH) return { ...base, key: 'soon', label: 'Próximos 30 dias', icon: 'cal-clock' };
  return { ...base, key: 'ok', label: 'Em dia', icon: 'check' };
}

// Mostrar o limite de km quando é o que está mais perto (ou o único).
const showKm = (d, s) => d.due_km != null && (!d.due_date || s.kmLeft <= KM_MONTH);

export function relText(d, s) {
  if (showKm(d, s)) return s.kmLeft <= 0 ? `passou ${km(-s.kmLeft)} do limite` : `faltam ${km(s.kmLeft)}`;
  if (s.left === Infinity) return '';
  if (s.left < 0) return `venceu há ${-s.left} ${s.left === -1 ? 'dia' : 'dias'}`;
  if (s.left === 0) return 'termina hoje';
  return s.left === 1 ? 'falta 1 dia' : `faltam ${s.left} dias`;
}

export function dueText(d, s) {
  if (showKm(d, s)) return `aos ${km(d.due_km)}`;
  return ['ipo', 'iuc'].includes(d.type) ? `até ${fmtDate(d.due_date)}` : fmtDate(d.due_date);
}

export function repeatText(d) {
  const parts = [];
  if (d.repeat_km) parts.push(km(d.repeat_km));
  if (d.repeat_months) parts.push(d.repeat_months % 12 === 0 ? (d.repeat_months === 12 ? '12 meses' : `${d.repeat_months / 12} anos`) : `${d.repeat_months} meses`);
  return parts.length ? `A cada ${parts.join(' ou ')}` : '';
}

export function ruleText(d, v) {
  if (d.type === 'seguro') return ['Renovação ' + (!d.repeat_months || d.repeat_months === 12 ? 'anual' : `a cada ${d.repeat_months} meses`), v.insurer].filter(Boolean).join(' · ');
  if (d.type === 'ipo') {
    return { ligeiro_passageiros: 'Aos 4 anos, depois de 2 em 2 até aos 8, e depois anual', ligeiro_mercadorias: 'Aos 2 anos e depois anual', pesado: 'Anual' }[v.category] || 'Data definida à mão';
  }
  if (d.type === 'iuc' && d.due_date) return `Pago no mês da matrícula (${R.MONTHS[+d.due_date.slice(5, 7) - 1]})`;
  return repeatText(d) || d.notes || 'Não se repete';
}

export const reminderText = (d, settings) => {
  const days = settings.days_before.map(n => n === 0 ? 'no dia' : `${n} ${n === 1 ? 'dia' : 'dias'}`).join(' e ');
  const parts = [];
  if (d.due_date) parts.push(`${days} antes`);
  if (d.due_km != null && settings.km_threshold > 0) parts.push(`a ${km(settings.km_threshold)} do limite`);
  return parts.join(' · ');
};
