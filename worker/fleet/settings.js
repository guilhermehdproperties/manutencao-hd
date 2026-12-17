// Frota: definições dos lembretes por email, guardadas na tabela settings com o prefixo "frota_". Para quem, quantos dias
// antes e a que hora são as mesmas das outras áreas (worker/avisos.js); a frota tem também o aviso por quilómetros.
// O endereço do cenário do Make e a chave são partilhados por toda a aplicação (make_webhook_url, make_key)
// e podem vir também de segredos da Cloudflare (MAKE_WEBHOOK_URL, MAKE_KEY). Nunca se mostram na aplicação.
import { readSettings } from '../settings.js';
import { noticeKeys, noticeSettings, publicNoticeSettings } from '../avisos.js';

export { setSettingStmt, setSetting } from '../settings.js';

export const FLEET_DEFAULTS = { recipients: 'info@hdproperties.pt', days_before: [2, 1], send_hour: 8 };
const KM_THRESHOLD = '1000';

export async function fleetSettings(db, env = {}) {
  const s = await readSettings(db, [...noticeKeys('frota'), 'frota_km_threshold', 'frota_lembretes', 'frota_importada']);
  return {
    ...noticeSettings(s, 'frota', FLEET_DEFAULTS, env),
    km_threshold: Number(s.frota_km_threshold ?? KM_THRESHOLD),
    // Os lembretes só ficam ligados depois de os dados da antiga aplicação da frota serem trazidos.
    reminders_on: s.frota_lembretes === 'on',
    imported: s.frota_importada ? JSON.parse(s.frota_importada) : null,
  };
}

// O que a aplicação pode mostrar (sem chaves).
export const publicFleetSettings = s => ({ ...publicNoticeSettings(s), km_threshold: s.km_threshold, reminders_on: s.reminders_on, imported: s.imported });
