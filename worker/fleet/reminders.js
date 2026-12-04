// Frota: que lembretes enviar e quando (sem acesso à base de dados, para poder ser testado à parte).
import { diffDays, addDays } from '../../public/js/rules.js';

/**
 * Lembretes que já deviam ter sido enviados hoje: para cada prazo, o aviso mais recente
 * (se o servidor esteve parado, não envia avisos atrasados que já foram ultrapassados).
 * `rows` são prazos abertos com os km do veículo em `vkm`.
 */
export function dueItems(rows, s, today) {
  const out = [];
  for (const r of rows) {
    if (r.due_date && s.days_before.length) {
      const left = diffDays(r.due_date, today);
      const fired = s.days_before.filter(o => o >= left);
      if (left >= 0 && fired.length) out.push({ r, key: `data:${r.due_date}`, offset: Math.min(...fired), left });
    }
    if (r.due_km != null && s.km_threshold > 0 && r.due_km - r.vkm <= s.km_threshold) {
      out.push({ r, key: `km:${r.due_km}`, offset: 0, kmLeft: r.due_km - r.vkm });
    }
  }
  return out;
}

export const sentKey = (deadlineId, key, offset) => `${deadlineId}|${key}|${offset}`;

// Próximos envios por data (para o painel), a começar hoje.
export function upcomingItems(rows, s, today, sent, limit = 6, taskName = r => r.type) {
  const list = [];
  for (const r of rows) {
    if (!r.due_date) continue;
    for (const o of s.days_before) {
      const on = addDays(r.due_date, -o);
      if (on < today) continue;
      if (on === today && sent.has(sentKey(r.id, `data:${r.due_date}`, o))) continue;
      list.push({ date: on, offset: o, deadline_id: r.id, vehicle_id: r.vehicle_id, plate: r.plate, task: taskName(r), due_date: r.due_date });
    }
  }
  return list.sort((a, b) => a.date.localeCompare(b.date) || b.offset - a.offset).slice(0, limit);
}
