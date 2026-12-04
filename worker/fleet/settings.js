// Frota: definições dos lembretes por email, guardadas na tabela settings com o prefixo "frota_".
// O endereço do cenário do Make e a chave são partilhados por toda a aplicação (make_webhook_url, make_key)
// e podem vir também de segredos da Cloudflare (MAKE_WEBHOOK_URL, MAKE_KEY). Nunca se mostram na aplicação.

const DEFAULTS = { frota_recipients: 'info@hdproperties.pt', frota_days_before: '2,1', frota_send_hour: '8', frota_km_threshold: '1000' };
const KEYS = [...Object.keys(DEFAULTS), 'frota_last_run', 'frota_lembretes', 'frota_importada', 'app_url', 'make_webhook_url', 'make_key'];

export async function fleetSettings(db, env = {}) {
  const rows = await db.all(`SELECT key, value FROM settings WHERE key IN (${KEYS.map(() => '?').join(', ')})`, ...KEYS);
  const s = { ...DEFAULTS, ...Object.fromEntries(rows.map(r => [r.key, r.value])) };
  return {
    recipients: s.frota_recipients,
    days_before: String(s.frota_days_before).split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0).sort((a, b) => b - a),
    send_hour: Number(s.frota_send_hour),
    km_threshold: Number(s.frota_km_threshold),
    last_run: s.frota_last_run || null,
    // Os lembretes só ficam ligados depois de os dados da antiga aplicação da frota serem trazidos.
    reminders_on: s.frota_lembretes === 'on',
    imported: s.frota_importada ? JSON.parse(s.frota_importada) : null,
    app_url: s.app_url || null,
    make_webhook_url: env.MAKE_WEBHOOK_URL || s.make_webhook_url || null,
    make_key: env.MAKE_KEY || s.make_key || null,
  };
}

// O que a aplicação pode mostrar (sem chaves).
export const publicFleetSettings = s => ({
  recipients: s.recipients, days_before: s.days_before, send_hour: s.send_hour, km_threshold: s.km_threshold,
  last_run: s.last_run, reminders_on: s.reminders_on, imported: s.imported, email_configured: Boolean(s.make_webhook_url && s.make_key),
});

export const setSettingStmt = (db, key, value) =>
  db.stmt('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, String(value)]);

export const setSetting = (db, key, value) => setSettingStmt(db, key, value).run();
