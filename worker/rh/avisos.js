// Recursos Humanos: avisos das consultas de medicina do trabalho por email (pelo cenário do Make, como a frota e os seguros).
// Em cada verificação sai no máximo um email, com todos os trabalhadores que precisam de consulta e as consultas marcadas
// por confirmar (as regras estão em public/js/rh/regras.js, dueNotices).
import { todayLisbon, hourLisbon, fmtDate } from '../../public/js/dates.js';
import { buildWorkers, dueNotices, noticeKey, noticeText, ageText, KINDS, DAYS_BEFORE } from '../../public/js/rh/regras.js';
import { daysText } from '../../public/js/avisos.js';
import { sendMail } from '../fleet/emails.js';
import { REMINDER_HOUR } from '../notify.js';
import { readSettings, setSetting } from '../settings.js';
import { noticeKeys, noticeSettings, publicNoticeSettings } from '../avisos.js';

const MAX_ERRORS = 5; // tentativas falhadas de email por aviso em 24 horas; depois espera
// Pedido: os avisos dos Recursos Humanos vão só para a contabilidade (enquanto não se escolherem outros destinatários).
export const HR_DEFAULTS = { recipients: 'contabilidade@hdproperties.pt', days_before: DAYS_BEFORE, send_hour: REMINDER_HOUR };

// Para quem, quantos dias antes e a que hora (página Avisos dos Recursos Humanos, como nas outras áreas).
export async function hrSettings(db, env = {}) {
  return noticeSettings(await readSettings(db, noticeKeys('rh')), 'rh', HR_DEFAULTS, env);
}

export const publicHRSettings = publicNoticeSettings;

/* ---------- conteúdo ---------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const days = n => (n === 1 ? '1 dia' : `${n} dias`);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function subjectEnd(n) {
  if (n.kind === 'falta') return 'consulta em falta (marcar já)';
  if (n.kind === 'confirmar') return `consulta de ${fmtDate(n.r.pending[0].date)} por confirmar`;
  const due = fmtDate(n.r.next.date);
  return n.left > 0 ? `consulta até ${due} (daqui a ${days(n.left)})` : n.left === 0 ? `consulta até hoje (${due})` : `consulta em atraso (${due})`;
}
const details = r => [ageText(r.age), r.yearly ? 'consulta todos os anos' : 'consulta de 2 em 2 anos',
  r.last ? `última a ${fmtDate(r.last.date)} (${(KINDS[r.last.kind] || 'consulta').toLowerCase()})` : 'sem consultas registadas'].join(' · ');

// "3 trabalhadores precisam de consulta · 1 consulta por confirmar" (o que houver).
function summary(list) {
  const confirm = list.filter(n => n.kind === 'confirmar').length, need = list.length - confirm;
  return [need ? `${count(need, 'trabalhador precisa', 'trabalhadores precisam')} de consulta` : '',
    confirm ? `${count(confirm, 'consulta marcada', 'consultas marcadas')} por confirmar` : ''].filter(Boolean).join(' · ');
}

// Email com a lista dos trabalhadores que precisam de consulta e das consultas por confirmar. `list`: avisos de dueNotices;
// `days`: os dias de aviso escolhidos (para o rodapé).
export function noticeEmail(list, appUrl, days = DAYS_BEFORE) {
  const base = (appUrl || '').replace(/\/+$/, '');
  const one = list.length === 1 ? list[0] : null;
  const subject = one
    ? `Medicina do trabalho: ${one.r.w.name} · ${subjectEnd(one)}`
    : `Medicina do trabalho: ${summary(list)}`;
  const title = one ? `Consulta de medicina do trabalho: ${one.r.w.name}` : `Medicina do trabalho: ${summary(list)}`;
  const link = base ? `${base}/#rh${one ? `/trabalhador-${one.r.w.id}` : ''}` : '';
  const td = 'padding:10px 0;border-top:1px solid #e4e8ec;vertical-align:top;font-size:14px;line-height:1.45;';
  const rows = list.map(n => `<tr>
    <td style="${td}font-weight:600;width:34%;padding-right:12px;">${esc(n.r.w.name)}</td>
    <td style="${td}">${esc(noticeText(n))}<br><span style="color:#667085;font-size:13px;">${esc(details(n.r))}</span></td>
  </tr>`).join('');
  const html = `<!doctype html><html lang="pt-PT"><body style="margin:0;padding:0;background:#f3f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1b2533;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border:1px solid #e4e8ec;border-radius:14px;">
<tr><td style="padding:18px 24px;border-bottom:1px solid #e4e8ec;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td>${base ? `<img src="${esc(base)}/logo-email.png" alt="HD Properties" height="40" style="display:block;height:40px;width:auto;border:0;">` : '<b>HD Properties</b>'}</td>
    <td align="right" style="font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#2a8fb8;">Recursos Humanos</td>
  </tr></table>
</td></tr>
<tr><td style="padding:22px 24px 6px;">
  <h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;font-weight:700;color:#1b2533;">${esc(title)}</h1>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#3d4a5c;">Marque as consultas na aplicação (Recursos Humanos → Painel → Marcar consultas). Depois do dia marcado, diga na aplicação se a consulta foi feita.</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
  ${link ? `<p style="margin:20px 0 6px;"><a href="${esc(link)}" style="display:inline-block;background:#38b6e0;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px;">${one ? 'Abrir o trabalhador' : 'Abrir o painel'}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px 20px;font-size:12px;line-height:1.5;color:#667085;">Enviado automaticamente pela Gestão HD Properties: ${esc(daysText(days))} da data de cada consulta e uma vez por semana enquanto houver consultas em falta, em atraso ou por confirmar. Com a consulta marcada na aplicação, não há avisos até ao dia marcado. Os destinatários, os dias de aviso e a hora alteram-se em Recursos Humanos → Avisos.</td></tr>
</table>
</td></tr></table></body></html>`;
  return { subject, html };
}

/* ---------- verificação de hora a hora ---------- */

async function logOf(db, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    out.push(...await db.all(`SELECT worker_id, due_date, step, channel, status, sent_at FROM hr_log WHERE worker_id IN (${part.map(() => '?').join(', ')})`, ...part));
  }
  return out;
}

const logStmt = (db, n, channel, status, detail) =>
  db.stmt('INSERT INTO hr_log (worker_id, due_date, step, channel, status, detail) VALUES (?, ?, ?, ?, ?, ?)', [n.r.w.id, n.due, n.step, channel, status, detail]);

// A partir da hora de envio (de Lisboa; por omissão, as 8h): envia os avisos que ainda não saíram. Um email que falhe
// volta a ser tentado na hora seguinte. A hora de cada verificação fica em rh_last_run (página Avisos).
export async function hrReminders(db, env, { now = new Date() } = {}) {
  const s = await hrSettings(db, env);
  if (hourLisbon(now) < s.send_hour) return { skipped: `antes das ${s.send_hour}h` };
  const out = await sendDue(db, s, now);
  await setSetting(db, 'rh_last_run', now.toISOString());
  return out;
}

async function sendDue(db, s, now) {
  const today = todayLisbon(now);
  const workers = await db.all(`SELECT * FROM hr_workers WHERE status = 'ativo'`);
  if (!workers.length) return { sent: 0 };
  const exams = await db.all(`SELECT e.* FROM hr_exams e JOIN hr_workers w ON w.id = e.worker_id WHERE w.status = 'ativo'`);
  const due = dueNotices(buildWorkers(workers, exams, today), today, s.days_before);
  if (!due.length) return { sent: 0 };
  const log = await logOf(db, [...new Set(due.map(n => n.r.w.id))]);
  const sent = new Set(log.filter(r => r.channel === 'email' && r.status === 'enviado').map(r => noticeKey(r.worker_id, r.due_date, r.step)));
  const errors = new Map();
  for (const r of log) {
    if (r.channel !== 'email' || r.status !== 'erro' || now - Date.parse(r.sent_at.replace(' ', 'T') + 'Z') > 864e5) continue;
    const k = noticeKey(r.worker_id, r.due_date, r.step);
    errors.set(k, (errors.get(k) || 0) + 1);
  }
  const list = due.filter(n => !sent.has(n.key) && (errors.get(n.key) || 0) < MAX_ERRORS);
  if (!list.length) return { sent: 0 };
  if (!s.recipients || !s.make_webhook_url || !s.make_key) return { sent: 0, skipped: 'email por configurar' };
  let status = 'enviado', detail = s.recipients;
  try { await sendMail(s, { to: s.recipients, ...noticeEmail(list, s.app_url, s.days_before) }); }
  catch (e) { status = 'erro'; detail = String(e.message).slice(0, 300); }
  await db.batch(list.map(n => logStmt(db, n, 'email', status, detail)));
  return status === 'enviado' ? { sent: list.length, failed: 0 } : { sent: 0, failed: list.length };
}

// Últimos avisos (para a página Avisos), com os emails de teste (worker_id 0 e due_date TEST_MARK, de public/js/avisos.js).
export const recentLog = db => db.all(`SELECT l.id, l.worker_id, l.due_date, l.step, l.channel, l.status, l.detail, l.sent_at, w.name AS worker_name
  FROM hr_log l LEFT JOIN hr_workers w ON w.id = l.worker_id ORDER BY l.id DESC LIMIT 30`);
