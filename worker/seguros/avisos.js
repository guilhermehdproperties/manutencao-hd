// Seguros AL: avisos de renovação por email (pelo cenário do Make, como a frota) e no telemóvel (a quem tem acesso à Conformidade e seguros).
// Em cada verificação sai no máximo um email e uma notificação por pessoa, com todas as apólices que precisam de atenção.
import { todayLisbon, hourLisbon, fmtDate } from '../../public/js/dates.js';
import { dueNotices, noticeKey, noticeText, policyName, DAYS_BEFORE } from '../../public/js/seguros/regras.js';
import { daysText } from '../../public/js/avisos.js';
import { sendMail } from '../fleet/emails.js';
import { notifyUser } from '../push.js';
import { REMINDER_HOUR } from '../notify.js';
import { readSettings, setSetting } from '../settings.js';
import { noticeKeys, noticeSettings, publicNoticeSettings } from '../avisos.js';

const MAX_ERRORS = 5; // tentativas falhadas de email por aviso em 24 horas; depois espera
export const INSURANCE_DEFAULTS = { recipients: 'info@hdproperties.pt', days_before: DAYS_BEFORE, send_hour: REMINDER_HOUR };

// Para quem, quantos dias antes e a que hora (página Avisos da Conformidade e seguros, como nas outras áreas).
export async function insuranceSettings(db, env = {}) {
  return noticeSettings(await readSettings(db, noticeKeys('seguros')), 'seguros', INSURANCE_DEFAULTS, env);
}

export const publicInsuranceSettings = publicNoticeSettings;

/* ---------- conteúdo ---------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sentence = n => noticeText(n.p, n.left, n.p.house_name).slice(n.p.house_name.length + 2);
const short = n => n.left > 0 ? `${n.p.auto_renew ? 'renova' : 'acaba'} daqui a ${n.left === 1 ? '1 dia' : `${n.left} dias`}`
  : n.left === 0 ? `${n.p.auto_renew ? 'renova' : 'acaba'} hoje`
  : n.p.auto_renew ? 'renovação por registar' : 'acabou';

// Email com a lista das apólices que precisam de atenção. `list`: avisos de dueNotices (com o nome da casa em p.house_name);
// `days`: os dias de aviso escolhidos (para o rodapé).
export function noticeEmail(list, appUrl, days = DAYS_BEFORE) {
  const base = (appUrl || '').replace(/\/+$/, '');
  const one = list.length === 1 ? list[0] : null;
  const subject = one
    ? `Seguro: ${one.p.house_name} · ${short(one)} (${fmtDate(one.p.end_date)})`
    : `Seguros AL: ${list.length} apólices precisam de atenção`;
  const title = one ? noticeText(one.p, one.left, one.p.house_name) : `Há ${list.length} apólices de seguro que precisam de atenção.`;
  const link = base ? `${base}/#alojamentos/${one ? `apolice-${one.p.id}` : 'seguros'}` : '';
  const td = 'padding:10px 0;border-top:1px solid #e4e8ec;vertical-align:top;font-size:14px;line-height:1.45;';
  const rows = list.map(n => `<tr>
    <td style="${td}font-weight:600;width:34%;padding-right:12px;">${esc(n.p.house_name)}</td>
    <td style="${td}">${esc(sentence(n))}<br><span style="color:#667085;font-size:13px;">${esc([policyName(n.p), n.p.insurer, n.p.policy_number ? `apólice ${n.p.policy_number}` : null].filter(Boolean).join(' · '))}</span></td>
  </tr>`).join('');
  const html = `<!doctype html><html lang="pt-PT"><body style="margin:0;padding:0;background:#f3f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1b2533;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border:1px solid #e4e8ec;border-radius:14px;">
<tr><td style="padding:18px 24px;border-bottom:1px solid #e4e8ec;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td>${base ? `<img src="${esc(base)}/logo-email.png" alt="HD Properties" height="40" style="display:block;height:40px;width:auto;border:0;">` : '<b>HD Properties</b>'}</td>
    <td align="right" style="font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#2a8fb8;">Seguros AL</td>
  </tr></table>
</td></tr>
<tr><td style="padding:22px 24px 6px;">
  <h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;font-weight:700;color:#1b2533;">${esc(title)}</h1>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#3d4a5c;">Quando a apólice estiver renovada, registe a renovação na aplicação (com o novo prémio e o recibo). Enquanto não for registada, este aviso repete-se uma vez por semana.</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
  ${link ? `<p style="margin:20px 0 6px;"><a href="${esc(link)}" style="display:inline-block;background:#38b6e0;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px;">${one ? 'Abrir a apólice' : 'Abrir os seguros'}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px 20px;font-size:12px;line-height:1.5;color:#667085;">Enviado automaticamente pela Gestão HD Properties: ${esc(daysText(days))} do fim de cada apólice e, depois do fim, uma vez por semana até a renovação ser registada. Os destinatários, os dias de aviso e a hora alteram-se em Conformidade e seguros → Avisos.</td></tr>
</table>
</td></tr></table></body></html>`;
  return { subject, html };
}

// Notificação no telemóvel: uma apólice com a frase completa, ou várias numa só.
export function noticePush(list) {
  if (list.length === 1) {
    const n = list[0];
    return { title: `Seguro: ${n.p.house_name}`, body: sentence(n), url: `/#alojamentos/apolice-${n.p.id}`, tag: `seguro-${n.p.id}` };
  }
  const names = [...new Set(list.map(n => n.p.house_name))];
  return { title: `Seguros: ${list.length} apólices precisam de atenção`, body: names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : ''), url: '/#alojamentos/seguros', tag: 'seguros' };
}

/* ---------- verificação de hora a hora ---------- */

// Só as casas ativas: as arquivadas deixaram de ser geridas pela HD.
const ACTIVE = `SELECT p.*, h.name AS house_name FROM insurance_policies p JOIN houses h ON h.id = p.house_id WHERE p.status = 'ativa' AND h.active = 1`;

async function logOf(db, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    out.push(...await db.all(`SELECT policy_id, end_date, step, channel, status, sent_at FROM insurance_log WHERE policy_id IN (${part.map(() => '?').join(', ')})`, ...part));
  }
  return out;
}

const logStmt = (db, n, channel, status, detail) =>
  db.stmt('INSERT INTO insurance_log (policy_id, end_date, step, channel, status, detail) VALUES (?, ?, ?, ?, ?, ?)', [n.p.id, n.p.end_date, n.step, channel, status, detail]);

// A partir da hora de envio (de Lisboa; por omissão, as 8h): envia os avisos que ainda não saíram. Um email que falhe
// volta a ser tentado na hora seguinte. A hora de cada verificação fica em seguros_last_run (página Avisos).
export async function insuranceReminders(db, env, { now = new Date() } = {}) {
  const s = await insuranceSettings(db, env);
  if (hourLisbon(now) < s.send_hour) return { skipped: `antes das ${s.send_hour}h` };
  const out = await sendDue(db, env, s, now);
  await setSetting(db, 'seguros_last_run', now.toISOString());
  return out;
}

async function sendDue(db, env, s, now) {
  const due = dueNotices(await db.all(ACTIVE), todayLisbon(now), s.days_before);
  if (!due.length) return { sent: 0 };
  const log = await logOf(db, [...new Set(due.map(n => n.p.id))]);
  const done = channel => new Set(log.filter(r => r.channel === channel && r.status === 'enviado').map(r => noticeKey(r.policy_id, r.end_date, r.step)));
  const errors = new Map();
  for (const r of log) {
    if (r.channel !== 'email' || r.status !== 'erro' || now - Date.parse(r.sent_at.replace(' ', 'T') + 'Z') > 864e5) continue;
    const k = noticeKey(r.policy_id, r.end_date, r.step);
    errors.set(k, (errors.get(k) || 0) + 1);
  }
  const out = { sent: 0, failed: 0, pushed: 0 };

  const emailDone = done('email');
  const byEmail = due.filter(n => !emailDone.has(n.key) && (errors.get(n.key) || 0) < MAX_ERRORS);
  if (byEmail.length && s.recipients && s.make_webhook_url && s.make_key) {
    let status = 'enviado', detail = s.recipients;
    try { await sendMail(s, { to: s.recipients, ...noticeEmail(byEmail, s.app_url, s.days_before) }); }
    catch (e) { status = 'erro'; detail = String(e.message).slice(0, 300); }
    await db.batch(byEmail.map(n => logStmt(db, n, 'email', status, detail)));
    out[status === 'enviado' ? 'sent' : 'failed'] = byEmail.length;
  }

  const pushDone = done('telemovel');
  const byPush = due.filter(n => !pushDone.has(n.key));
  if (byPush.length) {
    // Regista primeiro, para nunca repetir a notificação mesmo que a verificação seguinte comece antes de esta acabar.
    await db.batch(byPush.map(n => logStmt(db, n, 'telemovel', 'enviado', 'a quem tem acesso à conformidade e aos seguros')));
    const payload = noticePush(byPush);
    for (const u of await db.all(`SELECT id FROM users WHERE active = 1 AND instr(',' || areas || ',', ',conformidade,') > 0`)) {
      out.pushed += (await notifyUser(db, env, u.id, payload)).sent;
    }
  }
  return out;
}

// Últimos avisos (para a página Avisos), com os emails de teste (policy_id 0 e end_date TEST_MARK, de public/js/avisos.js).
export const recentLog = db => db.all(`SELECT l.id, l.policy_id, l.end_date, l.step, l.channel, l.status, l.detail, l.sent_at, h.name AS house_name, p.type, p.type_other
  FROM insurance_log l LEFT JOIN insurance_policies p ON p.id = l.policy_id LEFT JOIN houses h ON h.id = p.house_id ORDER BY l.id DESC LIMIT 30`);
