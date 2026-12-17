// Finanças: lembrete por email do pagamento das rendas (pelo cenário do Make, como as outras áreas). As rendas de cada mês
// pagam-se até ao dia de pagamento (por omissão, dia 8); o email sai nos dias de aviso antes desse dia (por omissão, 1 dia
// antes) a partir da hora escolhida, com os contratos de renda desse mês, a renda de cada um e o total. Depois do dia, não
// saem avisos. As definições ficam na tabela settings com o prefixo financas_ (worker/avisos.js) e o dia em financas_pay_day.
import { bad } from '../http.js';
import { todayLisbon, hourLisbon, fmtDate, diffDays, addMonths } from '../../public/js/dates.js';
import { daysText, TEST_MARK } from '../../public/js/avisos.js';
import { PAY_DAY, parsePayDay, payDate, rentNotices, rentRows, rentTotals, monthLabel, whenText } from '../../public/js/financas/regras.js';
import { sendMail } from '../fleet/emails.js';
import { REMINDER_HOUR } from '../notify.js';
import { readSettings, setSetting, setSettingStmt } from '../settings.js';
import { noticeKeys, noticeSettings, publicNoticeSettings, noticeStmts } from '../avisos.js';
import { allHouses, contractsWithHouses } from './data.js';

const MAX_ERRORS = 5; // tentativas falhadas de email por lembrete em 24 horas; depois espera
// Pedido: o lembrete das rendas vai para a contabilidade, 1 dia antes do dia 8 (até se escolher outra coisa em Finanças → Avisos).
export const FIN_DEFAULTS = { recipients: 'contabilidade@hdproperties.pt', days_before: [1], send_hour: REMINDER_HOUR };

export async function financeSettings(db, env = {}) {
  const s = await readSettings(db, [...noticeKeys('financas'), 'financas_pay_day']);
  return { ...noticeSettings(s, 'financas', FIN_DEFAULTS, env), pay_day: parsePayDay(s.financas_pay_day) ?? PAY_DAY };
}

export const publicFinanceSettings = s => ({ ...publicNoticeSettings(s), pay_day: s.pay_day });

// Para guardar o que veio da página Avisos (como nas outras áreas) e o dia de pagamento.
export function settingsStmts(db, b) {
  const out = noticeStmts(db, 'financas', b);
  if (b.pay_day != null) {
    const day = parsePayDay(b.pay_day);
    if (day == null) throw bad('O dia de pagamento das rendas tem de ser um número de 1 a 28.');
    out.push(setSettingStmt(db, 'financas_pay_day', day));
  }
  return out;
}

/* ---------- conteúdo ---------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(n || 0);

// Email com as rendas de um mês. `n`: { ym, due, step }; `rows`: rentRows desse mês; `s`: as definições (dias e dia de pagamento).
export function rentEmail(n, rows, appUrl, s) {
  const base = (appUrl || '').replace(/\/+$/, '');
  const t = rentTotals(rows);
  const missing = rows.filter(r => r.rent === null);
  const subject = `Rendas de ${monthLabel(n.ym)}: pagar até ${fmtDate(n.due)} (${whenText(n.step)})`;
  const link = base ? `${base}/#financas/rendas/${n.ym}` : '';
  const td = 'padding:10px 0;border-top:1px solid #e4e8ec;vertical-align:top;font-size:14px;line-height:1.45;';
  const lines = rows.map(r => `<tr>
    <td style="${td}padding-right:12px;"><b>${esc(r.name)}</b>${r.houses.length > 1 ? `<br><span style="color:#667085;font-size:13px;">${r.houses.length} casas</span>` : ''}</td>
    <td style="${td}text-align:right;white-space:nowrap;">${r.rent === null ? '<span style="color:#b54708;">Por indicar</span>' : esc(eur(r.rent))}</td>
  </tr>`).join('');
  const total = `<tr><td style="${td}font-weight:700;">Total</td><td style="${td}text-align:right;font-weight:700;white-space:nowrap;">${esc(eur(t.rent))}</td></tr>`;
  const html = `<!doctype html><html lang="pt-PT"><body style="margin:0;padding:0;background:#f3f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1b2533;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border:1px solid #e4e8ec;border-radius:14px;">
<tr><td style="padding:18px 24px;border-bottom:1px solid #e4e8ec;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td>${base ? `<img src="${esc(base)}/logo-email.png" alt="HD Properties" height="40" style="display:block;height:40px;width:auto;border:0;">` : '<b>HD Properties</b>'}</td>
    <td align="right" style="font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#2a8fb8;">Finanças</td>
  </tr></table>
</td></tr>
<tr><td style="padding:22px 24px 6px;">
  <h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;font-weight:700;color:#1b2533;">Rendas a pagar até ${esc(fmtDate(n.due))}</h1>
  <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#3d4a5c;">Lembrete: as rendas de ${esc(monthLabel(n.ym))} pagam-se até dia ${Number(n.due.slice(8))} (${esc(whenText(n.step))}). Estas são as rendas dos contratos registados na aplicação${missing.length ? `; ${missing.length === 1 ? '1 contrato ainda não tem' : `${missing.length} contratos ainda não têm`} a renda deste mês indicada` : ''}.</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lines}${rows.length > 1 ? total : ''}</table>
  ${link ? `<p style="margin:20px 0 6px;"><a href="${esc(link)}" style="display:inline-block;background:#38b6e0;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px;">Abrir as casas com renda</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px 20px;font-size:12px;line-height:1.5;color:#667085;">Enviado automaticamente pela Gestão HD Properties. As rendas pagam-se até dia ${s.pay_day} de cada mês e este lembrete sai ${esc(daysText(s.days_before))}. Os destinatários, os dias de aviso, a hora e o dia de pagamento alteram-se em Finanças → Avisos.</td></tr>
</table>
</td></tr></table></body></html>`;
  return { subject, html };
}

// Rendas a pagar num mês: os contratos desse mês, com a renda desse mês (sem os que nesse mês têm renda 0, como os
// contratos que só pagam em alguns meses).
const toPay = rows => rows.filter(r => r.rent !== 0);

async function rentsOf(db, ym) {
  const [contracts, houses, months] = await Promise.all([
    contractsWithHouses(db), allHouses(db), db.all('SELECT * FROM fin_rent_months WHERE ym = ?', ym),
  ]);
  return toPay(rentRows({ contracts, houses, months, quotes: [] }, ym));
}

/* ---------- verificação de hora a hora ---------- */

const logStmt = (db, n, status, detail) =>
  db.stmt('INSERT INTO fin_log (due_date, step, channel, status, detail) VALUES (?, ?, ?, ?, ?)', [n.due, n.step, 'email', status, detail]);

// A partir da hora de envio (de Lisboa): envia os lembretes de hoje que ainda não saíram. Um email que falhe volta a ser
// tentado na hora seguinte. A hora de cada verificação fica em financas_last_run (página Avisos).
export async function financeReminders(db, env, { now = new Date() } = {}) {
  const s = await financeSettings(db, env);
  if (hourLisbon(now) < s.send_hour) return { skipped: `antes das ${s.send_hour}h` };
  const out = await sendDue(db, s, now);
  await setSetting(db, 'financas_last_run', now.toISOString());
  return out;
}

async function sendDue(db, s, now) {
  const due = rentNotices(todayLisbon(now), s.days_before, s.pay_day);
  let sent = 0, failed = 0;
  for (const n of due) {
    const log = await db.all(`SELECT status, sent_at FROM fin_log WHERE due_date = ? AND step = ? AND channel = 'email'`, n.due, n.step);
    if (log.some(r => r.status === 'enviado')) continue;
    if (log.filter(r => r.status === 'erro' && now - Date.parse(r.sent_at.replace(' ', 'T') + 'Z') <= 864e5).length >= MAX_ERRORS) continue;
    const rows = await rentsOf(db, n.ym);
    if (!rows.length) continue; // sem rendas a pagar nesse mês, não há email
    if (!s.recipients || !s.make_webhook_url || !s.make_key) return { sent, failed, skipped: 'email por configurar' };
    try {
      await sendMail(s, { to: s.recipients, ...rentEmail(n, rows, s.app_url, s) });
      await logStmt(db, n, 'enviado', s.recipients).run();
      sent++;
    } catch (e) {
      await logStmt(db, n, 'erro', String(e.message).slice(0, 300)).run();
      failed++;
    }
  }
  return { sent, failed };
}

// Últimos lembretes (para a página Avisos), com os emails de teste (due_date TEST_MARK).
export const recentLog = db => db.all('SELECT id, due_date, step, channel, status, detail, sent_at FROM fin_log ORDER BY id DESC LIMIT 30');

// Email de teste: o lembrete do próximo pagamento (deste mês, se o dia ainda não passou; senão, do mês seguinte), com os
// contratos registados ou, sem nenhum, com dois exemplos.
export async function sendTestEmail(db, env, origin) {
  const s = await financeSettings(db, env);
  if (!s.make_webhook_url || !s.make_key) throw bad('O envio de email ainda não está configurado (é o mesmo da frota).');
  const today = todayLisbon(), now = today.slice(0, 7);
  const ym = today <= payDate(now, s.pay_day) ? now : addMonths(now, 1);
  const due = payDate(ym, s.pay_day);
  const n = { ym, due, step: diffDays(due, today) };
  let rows = await rentsOf(db, ym);
  if (!rows.length) {
    const c = (id, name, rent, house_ids) => ({ id, name, from_ym: ym, to_ym: null, house_ids, rents: [{ from_ym: ym, rent, season: null }] });
    rows = rentRows({ contracts: [c(1, 'Contrato de exemplo A', 1200, [1]), c(2, 'Contrato de exemplo B', 4500, [2, 3])], houses: [], months: [], quotes: [] }, ym);
  }
  const mail = rentEmail(n, rows, s.app_url || origin, s);
  const log = (status, detail) => db.run('INSERT INTO fin_log (due_date, step, channel, status, detail) VALUES (?, 0, ?, ?, ?)', TEST_MARK, 'email', status, detail);
  try { await sendMail(s, { to: s.recipients, subject: `[Teste] ${mail.subject}`, html: mail.html }); }
  catch (e) {
    await log('erro', String(e.message).slice(0, 300));
    throw bad(`Não foi possível enviar: ${e.message}`);
  }
  await log('enviado', s.recipients);
}
