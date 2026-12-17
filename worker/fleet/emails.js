// Frota: conteúdo dos emails, envio através do cenário do Make e agendamento dos lembretes.
import { todayLisbon, hourLisbon, fmtDate, addDays, TYPES } from '../../public/js/rules.js';
import { fleetSettings, setSetting } from './settings.js';
import { dueItems, upcomingItems, sentKey } from './reminders.js';
import { syncOldEmails } from './import.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('pt-PT');
const when = left => left === 0 ? 'hoje' : left === 1 ? 'amanhã' : `daqui a ${left} dias`;
export const taskName = d => (d.type === 'outro' && d.title) ? d.title : TYPES[d.type] || 'Prazo';

/* ---------- envio ---------- */

// Envia através do cenário "Frota HD - lembretes por email" do Make, que usa a caixa info@.
export async function sendMail(s, { to, subject, html }) {
  if (!s.make_webhook_url || !s.make_key) throw new Error('O envio de email ainda não está configurado.');
  for (const address of String(to).split(/[,;\s]+/).filter(Boolean)) {
    let res;
    try {
      res = await fetch(s.make_webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: s.make_key, to: address, subject, html }),
      });
    } catch (e) {
      console.error('[email]', e);
      throw new Error('O serviço de email (Make) não respondeu. Tente outra vez mais tarde.');
    }
    const answer = (await res.text()).trim();
    if (!res.ok || answer !== 'ok') throw new Error(`O Make não confirmou o envio (${res.status}${answer ? `: ${answer.slice(0, 120)}` : ''}).`);
  }
  return 'enviado';
}

/* ---------- conteúdo ---------- */

function headline(d, left) {
  const p = d.plate, date = fmtDate(d.due_date), w = when(left);
  switch (d.type) {
    case 'seguro': return `O seguro do ${p} renova ${w} (${date}).`;
    case 'ipo': return `A inspeção periódica do ${p} tem de ser feita até ${date} (${w}).`;
    case 'iuc': return `O IUC do ${p} tem de ser pago até ${date} (${w}).`;
    case 'revisao': return `A revisão do ${p} deve ser feita até ${date} (${w}).`;
    case 'pneus': return `A troca de pneus do ${p} está prevista para ${date} (${w}).`;
    case 'renting': return `O contrato de renting do ${p} termina a ${date} (${w}).`;
    default: return `${taskName(d)} do ${p}: ${date} (${w}).`;
  }
}

/**
 * Email de lembrete de um prazo. `item` traz o prazo com os dados do veículo e
 * `left` (dias até à data) ou `kmLeft` (km até ao limite).
 */
export function reminderEmail(item, appUrl) {
  const d = item.r, byKm = item.kmLeft != null;
  const name = taskName(d);
  const subject = byKm
    ? `Lembrete: ${name} · ${d.plate} · ${item.kmLeft > 0 ? `faltam ${nf.format(item.kmLeft)} km` : 'limite de km atingido'}`
    : `Lembrete: ${name} · ${d.plate} · ${when(item.left)} (${fmtDate(d.due_date)})`;
  const title = byKm
    ? (item.kmLeft > 0
      ? `${name} do ${d.plate}: faltam ${nf.format(item.kmLeft)} km para o limite de ${nf.format(d.due_km)} km.`
      : `${name} do ${d.plate}: o limite de ${nf.format(d.due_km)} km foi atingido.`)
    : headline(d, item.left);
  const rows = [
    ['Veículo', `${d.make} ${d.model} · ${d.plate}`],
    ['Prazo', name],
    d.due_date ? ['Data limite', fmtDate(d.due_date)] : null,
    d.due_km != null ? ['Limite de quilómetros', `${nf.format(d.due_km)} km (atual: ${nf.format(d.vkm)} km)`] : null,
    d.type === 'seguro' && d.insurer ? ['Seguradora', [d.insurer, d.policy_number].filter(Boolean).join(' · ')] : null,
    d.team || d.base ? ['Afetação', [d.team, d.base].filter(Boolean).join(' · ')] : null,
    d.notes ? ['Notas', d.notes] : null,
  ].filter(Boolean);
  const base = (appUrl || '').replace(/\/+$/, '');
  // O lembrete de exemplo do email de teste é de um veículo que não existe: o botão abre os prazos da frota.
  const link = base ? `${base}/#frota/${d.vehicle_id ? `veiculo-${d.vehicle_id}` : 'prazos'}` : '';
  const td = 'padding:9px 0;border-top:1px solid #e4e8ec;vertical-align:top;font-size:14px;';
  const html = `<!doctype html><html lang="pt-PT"><body style="margin:0;padding:0;background:#f3f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1b2533;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e8ec;border-radius:14px;">
<tr><td style="padding:18px 24px;border-bottom:1px solid #e4e8ec;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td>${base ? `<img src="${esc(base)}/logo-email.png" alt="HD Properties" height="40" style="display:block;height:40px;width:auto;border:0;">` : '<b>HD Properties</b>'}</td>
    <td align="right" style="font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#2a8fb8;">Lembrete de prazo</td>
  </tr></table>
</td></tr>
<tr><td style="padding:22px 24px 6px;">
  <h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;font-weight:700;color:#1b2533;">${esc(title)}</h1>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#3d4a5c;">Quando estiver tratado, marque-o como feito na aplicação. O prazo seguinte é criado automaticamente.</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${rows.map(([k, v]) => `<tr><td style="${td}color:#667085;width:42%;">${esc(k)}</td><td style="${td}font-weight:600;">${esc(v)}</td></tr>`).join('')}
  </table>
  ${link ? `<p style="margin:20px 0 6px;"><a href="${esc(link)}" style="display:inline-block;background:#38b6e0;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px;">${d.vehicle_id ? 'Abrir ficha do veículo' : 'Abrir os prazos da frota'}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px 20px;font-size:12px;line-height:1.5;color:#667085;">Enviado automaticamente pela Gestão HD Properties. Os destinatários, os dias de aviso e a hora alteram-se em Frota → Avisos.</td></tr>
</table>
</td></tr></table></body></html>`;
  return { subject, html };
}

// Lembrete de exemplo, para o email de teste: a inspeção de um veículo que não existe, no primeiro dia de aviso.
export function sampleReminder(s, today, appUrl) {
  const left = s.days_before[0] ?? 2;
  const r = { id: 0, vehicle_id: 0, type: 'ipo', plate: 'AA-00-AA', make: 'Veículo', model: 'de exemplo', due_date: addDays(today, left), vkm: 0 };
  return reminderEmail({ r, left }, appUrl);
}

/* ---------- lembretes ---------- */

const OPEN_DEADLINES = `SELECT d.*, v.plate, v.make, v.model, v.km AS vkm, v.team, v.base, v.insurer, v.policy_number
  FROM vehicle_deadlines d JOIN vehicles v ON v.id = d.vehicle_id
  WHERE d.status = 'aberto' AND v.status IN ('ativo', 'oficina')`;

export const openDeadlinesWithVehicle = db => db.all(OPEN_DEADLINES);

async function sentSet(db) {
  const rows = await db.all(`SELECT deadline_id, due_key, offset_days FROM email_log WHERE kind = 'lembrete' AND status = 'enviado'`);
  return new Set(rows.map(r => sentKey(r.deadline_id, r.due_key, r.offset_days)));
}

export async function upcomingReminders(db, s, today, limit = 6) {
  return upcomingItems(await openDeadlinesWithVehicle(db), s, today, await sentSet(db), limit, taskName);
}

export async function dueRemindersFor(db, s, today) {
  return dueItems(await openDeadlinesWithVehicle(db), s, today);
}

export async function logEmail(db, kind, item, recipients, subject, status, error = null) {
  await db.run(`INSERT INTO email_log (kind, deadline_id, due_key, offset_days, recipients, subject, status, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    kind, item?.r.id ?? null, item?.key ?? null, item?.offset ?? null, recipients, subject, status, error);
}

export async function runReminders(db, env, { force = false, now = new Date() } = {}) {
  const s = await fleetSettings(db, env);
  if (!s.reminders_on) return { skipped: 'os lembretes da frota ainda estão na aplicação antiga' };
  if (!force && hourLisbon(now) < s.send_hour) return { skipped: 'antes da hora de envio' };
  if (!s.recipients) return { skipped: 'sem destinatários' };
  if (!s.make_webhook_url || !s.make_key) return { skipped: 'envio de email por configurar' };
  // Nos primeiros dias depois da mudança, junta os emails que a antiga aplicação tenha registado (nunca se repete um lembrete).
  await syncOldEmails(db, env).catch(e => console.error('[frota] emails da antiga aplicação', e));
  const sent = await sentSet(db);
  const failures = await db.all(`SELECT deadline_id, due_key, offset_days, COUNT(*) AS n FROM email_log
    WHERE status = 'erro' AND sent_at >= datetime('now', '-1 day') GROUP BY deadline_id, due_key, offset_days`);
  const failCount = new Map(failures.map(f => [sentKey(f.deadline_id, f.due_key, f.offset_days), f.n]));
  let ok = 0, failed = 0;
  for (const item of await dueRemindersFor(db, s, todayLisbon(now))) {
    const k = sentKey(item.r.id, item.key, item.offset);
    if (sent.has(k) || (failCount.get(k) || 0) >= 5) continue;
    const mail = reminderEmail(item, s.app_url);
    try {
      await logEmail(db, 'lembrete', item, s.recipients, mail.subject, await sendMail(s, { to: s.recipients, ...mail }));
      ok++;
    } catch (e) {
      await logEmail(db, 'lembrete', item, s.recipients, mail.subject, 'erro', e.message);
      failed++;
    }
  }
  await setSetting(db, 'frota_last_run', new Date().toISOString());
  return { sent: ok, failed };
}
