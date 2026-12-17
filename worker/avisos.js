// Avisos por email das três áreas (Frota, Conformidade e seguros, Recursos Humanos): as mesmas definições em cada uma,
// guardadas na tabela settings com o prefixo da área (frota_, seguros_, rh_): para quem (…_recipients), quantos dias antes
// de cada data (…_days_before, por exemplo "15,3"), a partir de que hora de Lisboa (…_send_hour) e a última verificação
// (…_last_run). O endereço do cenário do Make e a chave são os mesmos para todas (definições ou segredos da Cloudflare)
// e nunca se mostram na aplicação. As regras partilhadas com o browser estão em public/js/avisos.js.
import { bad } from './http.js';
import { emails } from './fleet/validate.js';
import { setSettingStmt } from './settings.js';
import { parseDays, parseHour, MAX_DAYS, MAX_COUNT } from '../public/js/avisos.js';

const SHARED = ['app_url', 'make_webhook_url', 'make_key'];
export const noticeKeys = prefix => ['recipients', 'days_before', 'send_hour', 'last_run'].map(k => `${prefix}_${k}`).concat(SHARED);

// Definições de uma área (`s`: o que readSettings, de worker/settings.js, leu das chaves noticeKeys(prefix); `defaults`: { recipients, days_before, send_hour }).
export function noticeSettings(s, prefix, defaults, env = {}) {
  return {
    recipients: s[`${prefix}_recipients`] || defaults.recipients,
    days_before: parseDays(s[`${prefix}_days_before`]) || defaults.days_before,
    send_hour: parseHour(s[`${prefix}_send_hour`]) ?? defaults.send_hour,
    last_run: s[`${prefix}_last_run`] || null,
    app_url: s.app_url || null,
    make_webhook_url: env.MAKE_WEBHOOK_URL || s.make_webhook_url || null,
    make_key: env.MAKE_KEY || s.make_key || null,
  };
}

// O que a página Avisos mostra (sem o endereço do Make nem a chave).
export const publicNoticeSettings = s => ({
  recipients: s.recipients, days_before: s.days_before, send_hour: s.send_hour, last_run: s.last_run,
  email_configured: Boolean(s.make_webhook_url && s.make_key),
});

// Para guardar o que veio da página Avisos: só os campos enviados (as páginas antigas dos seguros e dos Recursos Humanos
// só enviavam os destinatários). Os erros são os mesmos nas três áreas.
export function noticeStmts(db, prefix, b) {
  const out = [];
  if (b.recipients != null) out.push(setSettingStmt(db, `${prefix}_recipients`, emails(b.recipients)));
  if (b.days_before != null) {
    const days = parseDays(b.days_before);
    if (!days) throw bad(`Os dias de aviso têm de ser números entre 0 e ${MAX_DAYS}, separados por vírgulas (por exemplo: 15, 3).`);
    if (days.length > MAX_COUNT) throw bad(`Escolha no máximo ${MAX_COUNT} dias de aviso.`);
    out.push(setSettingStmt(db, `${prefix}_days_before`, days.join(',')));
  }
  if (b.send_hour != null) {
    const hour = parseHour(b.send_hour);
    if (hour == null) throw bad('Escolha uma hora entre 0 e 23.');
    out.push(setSettingStmt(db, `${prefix}_send_hour`, hour));
  }
  return out;
}
