// Alojamentos: verificação de cada casa (um registo por casa e item) e histórico das mudanças.
// O número de registo AL e as notas do alojamento ficam na própria casa (colunas acrescentadas em worker/db.js).
// Só se criam tabelas novas; nada das outras áreas muda.
export const LODGING_SCHEMA = [
  // status: ok, falta, corrigir, na; vazio = por verificar. Itens em public/js/alojamentos/regras.js.
  `CREATE TABLE IF NOT EXISTS house_checks (
    house_id INTEGER NOT NULL REFERENCES houses(id),
    item TEXT NOT NULL,
    status TEXT,
    note TEXT,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (house_id, item)
  )`,
  // Uma linha por casa e mudança. kind: estado, nota (de um item), numero, notas (do alojamento).
  // batch junta as linhas de uma mesma ação (por exemplo, marcar 20 casas de uma vez, ou a importação do Excel).
  `CREATE TABLE IF NOT EXISTS house_check_log (
    id INTEGER PRIMARY KEY,
    house_id INTEGER NOT NULL,
    item TEXT,
    kind TEXT NOT NULL,
    from_value TEXT,
    to_value TEXT,
    user_id INTEGER,
    batch TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS house_check_log_house ON house_check_log(house_id, id)`,
  `CREATE INDEX IF NOT EXISTS house_check_log_batch ON house_check_log(batch)`,
];
