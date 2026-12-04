// Frota: trazer os dados da antiga aplicação da frota (base de dados frota-hd e o seu espaço de ficheiros).
// Copia tudo com os mesmos números, de uma só vez (ou entra tudo, ou nada). Na antiga só se escreve a marca
// "mudou_para", que a faz parar os lembretes e as alterações e mandar para aqui quem a abrir;
// os dados antigos ficam lá, como cópia de segurança.
import { bad, HttpError } from '../http.js';
import { fleetSettings, setSettingStmt } from './settings.js';

// [tabela antiga, tabela nova], por esta ordem (os registos do histórico antes dos ficheiros que os referem).
const TABLES = [['vehicles', 'vehicles'], ['history', 'vehicle_history'], ['deadlines', 'vehicle_deadlines'], ['files', 'vehicle_files'], ['email_log', 'email_log']];
// Definições que passam (as chaves do Make incluídas, sem nunca saírem do servidor). A sessão e as tentativas não passam.
const SETTINGS = {
  recipients: 'frota_recipients', days_before: 'frota_days_before', send_hour: 'frota_send_hour', km_threshold: 'frota_km_threshold',
  last_run: 'frota_last_run', make_webhook_url: 'make_webhook_url', make_key: 'make_key',
};
const MAX_FILES = 25; // cada ficheiro são dois pedidos; o plano gratuito permite 50 por pedido
const SYNC_DAYS = 3; // durante estes dias, os emails registados na antiga ainda se juntam aqui antes de cada envio

const COUNT_OLD = `SELECT (SELECT COUNT(*) FROM vehicles) AS vehicles, (SELECT COUNT(*) FROM deadlines) AS deadlines,
  (SELECT COUNT(*) FROM history) AS history, (SELECT COUNT(*) FROM files) AS files, (SELECT COUNT(*) FROM email_log) AS email_log`;
const COUNT_NEW = `SELECT (SELECT COUNT(*) FROM vehicles) AS vehicles, (SELECT COUNT(*) FROM vehicle_deadlines) AS deadlines,
  (SELECT COUNT(*) FROM vehicle_history) AS history, (SELECT COUNT(*) FROM vehicle_files) AS files, (SELECT COUNT(*) FROM email_log) AS email_log`;

// Colunas das tabelas da frota desta aplicação, numa só consulta (o plano gratuito permite 50 consultas por pedido).
async function columnsHere(D) {
  const sql = TABLES.map(([, to]) => `SELECT '${to}' AS t, name FROM pragma_table_info('${to}')`).join(' UNION ALL ');
  const out = {};
  for (const r of (await D.prepare(sql).all()).results) (out[r.t] ||= new Set()).add(r.name);
  return out;
}

// Uma instrução por tabela: as linhas vão num só valor JSON (o D1 aceita no máximo 100 valores por instrução).
function insertFromJson(db, table, cols, rows, { keepId = true, stored = false } = {}) {
  const list = keepId ? cols : cols.filter(c => c !== 'id');
  const pick = list.map(c => c === 'stored' && stored ? `'frota:' || json_extract(value, '$.stored')` : `json_extract(value, '$.${c}')`);
  return db.stmt(`INSERT INTO ${table} (${list.join(', ')}) SELECT ${pick.join(', ')} FROM json_each(?)`, [JSON.stringify(rows)]);
}

// A antiga aplicação escreve esta marca quando já tem a versão que obedece a "mudou_para" (pára os lembretes
// e manda para aqui quem a abrir). Sem ela, a importação não avança: as duas aplicações enviariam lembretes.
const READY = `SELECT value FROM settings WHERE key = 'mudanca_pronta'`;

export async function importStatus(db, env) {
  const s = await fleetSettings(db, env);
  const here = await db.first(COUNT_NEW);
  if (s.imported) return { done: true, imported: s.imported, here };
  if (!env.FLEET_DB) return { done: false, available: false, here };
  const [old, ready] = await Promise.all([env.FLEET_DB.prepare(COUNT_OLD).first(), env.FLEET_DB.prepare(READY).first()]);
  return { done: false, available: true, ready: Boolean(ready), old, here };
}

export async function importFleet(db, env, origin) {
  if (!env.FLEET_DB || !env.FLEET_FILES) throw bad('A ligação à antiga aplicação da frota não está configurada.');
  const s = await fleetSettings(db, env);
  if (s.imported) throw bad('Os dados da frota já foram trazidos.');
  // Nunca se substituem dados: a frota desta aplicação tem de estar vazia.
  const before = await db.first(COUNT_NEW);
  if (Object.values(before).some(n => n > 0)) throw bad('Já há dados da frota nesta aplicação. A importação só se faz uma vez, para uma frota vazia.');
  const F = env.FLEET_DB;
  if (!await F.prepare(READY).first()) {
    throw bad('A antiga aplicação da frota ainda não está preparada para a mudança (falta a versão que a faz parar os lembretes). Nada mudou.');
  }
  const flag = value => value
    ? F.prepare(`INSERT INTO settings (key, value) VALUES ('mudou_para', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(value).run()
    : F.prepare(`DELETE FROM settings WHERE key = 'mudou_para'`).run();

  // 1. A antiga aplicação deixa de enviar lembretes e de aceitar alterações, e passa a mandar para aqui quem a abrir.
  //    Assim nada muda lá enquanto se copia.
  await flag(origin);
  let counts;
  try {
    const old = {};
    for (const [from] of TABLES) old[from] = (await F.prepare(`SELECT * FROM ${from} ORDER BY id`).all()).results;
    if (old.files.length > MAX_FILES) throw bad(`A frota tem ${old.files.length} ficheiros; a importação de uma só vez aceita até ${MAX_FILES}.`);
    const oldSettings = Object.fromEntries((await F.prepare('SELECT key, value FROM settings').all()).results.map(r => [r.key, r.value]));

    // 2. Ficheiros: copiar o conteúdo para o espaço desta aplicação, com o prefixo "frota:" (os originais ficam lá).
    for (const f of old.files) {
      const data = await env.FLEET_FILES.get(f.stored, { type: 'arrayBuffer' });
      if (!data) throw bad(`Não foi possível ler o ficheiro "${f.name}" da antiga aplicação.`);
      await env.FILES.put(`frota:${f.stored}`, data);
    }

    // 3. Dados e definições, numa só gravação (ou entra tudo, ou nada).
    // As colunas da antiga vêm das próprias linhas; só passam as que também existem aqui.
    const here = await columnsHere(env.DB);
    const stmts = [];
    for (const [from, to] of TABLES) {
      if (!old[from].length) continue;
      const cols = Object.keys(old[from][0]).filter(c => here[to]?.has(c));
      stmts.push(insertFromJson(db, to, cols, old[from], { stored: from === 'files' }));
    }
    counts = Object.fromEntries(TABLES.map(([from]) => [from, old[from].length]));
    for (const [k, to] of Object.entries(SETTINGS)) if (oldSettings[k] != null) stmts.push(setSettingStmt(db, to, oldSettings[k]));
    stmts.push(setSettingStmt(db, 'frota_email_sync', old.email_log.at(-1)?.id ?? 0));
    await db.batch(stmts);
  } catch (e) {
    // Se alguma coisa falhar, a antiga aplicação volta a funcionar como antes e aqui não fica nada.
    await flag(null).catch(() => {});
    throw e instanceof HttpError ? e : bad(`Não foi possível trazer os dados (${e.message}). Nada mudou; pode tentar outra vez.`);
  }

  // 4. Emails que a antiga possa ter enviado durante a cópia; só depois se ligam os lembretes aqui.
  const late = await syncOldEmails(db, env);
  const imported = { at: new Date().toISOString(), counts };
  await db.batch([setSettingStmt(db, 'frota_importada', JSON.stringify(imported)), setSettingStmt(db, 'frota_lembretes', 'on')]);
  const after = await db.first(COUNT_NEW);
  const expected = { vehicles: counts.vehicles, deadlines: counts.deadlines, history: counts.history, files: counts.files, email_log: counts.email_log + late };
  return { ok: Object.keys(expected).every(k => after[k] === expected[k]), counts: after, expected };
}

// Junta aqui os emails que a antiga aplicação registou depois da importação (só nos primeiros dias),
// para que um lembrete enviado por ela no momento da mudança nunca seja enviado outra vez por esta.
export async function syncOldEmails(db, env) {
  if (!env.FLEET_DB) return 0;
  const s = await db.all(`SELECT key, value FROM settings WHERE key IN ('frota_email_sync', 'frota_importada')`);
  const map = Object.fromEntries(s.map(r => [r.key, r.value]));
  if (map.frota_email_sync == null) return 0;
  if (map.frota_importada && Date.now() - Date.parse(JSON.parse(map.frota_importada).at) > SYNC_DAYS * 864e5) return 0;
  const rows = (await env.FLEET_DB.prepare('SELECT * FROM email_log WHERE id > ? ORDER BY id').bind(Number(map.frota_email_sync)).all()).results;
  if (!rows.length) return 0;
  const cols = ['kind', 'deadline_id', 'due_key', 'offset_days', 'recipients', 'subject', 'status', 'error', 'sent_at'];
  await db.batch([
    insertFromJson(db, 'email_log', ['id', ...cols], rows, { keepId: false }),
    setSettingStmt(db, 'frota_email_sync', rows.at(-1).id),
  ]);
  return rows.length;
}
