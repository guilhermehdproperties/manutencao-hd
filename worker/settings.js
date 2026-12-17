// Tabela settings (chave → valor): ler várias chaves de uma vez e guardar uma.

export async function readSettings(db, keys) {
  const rows = await db.all(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(', ')})`, ...keys);
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

export const setSettingStmt = (db, key, value) =>
  db.stmt('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, String(value)]);

export const setSetting = (db, key, value) => setSettingStmt(db, key, value).run();
