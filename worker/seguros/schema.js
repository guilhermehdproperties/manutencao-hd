// Seguros AL: apólices de cada casa, renovações registadas (os períodos anteriores), documentos e avisos enviados.
// Só se criam tabelas novas; nada das outras áreas muda.
export const INSURANCE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS insurance_policies (
    id INTEGER PRIMARY KEY,
    house_id INTEGER NOT NULL REFERENCES houses(id),
    type TEXT NOT NULL DEFAULT 'multirriscos',
    type_other TEXT,
    insurer TEXT NOT NULL,
    policy_number TEXT,
    broker_name TEXT,
    broker_phone TEXT,
    broker_email TEXT,
    payer TEXT NOT NULL DEFAULT 'hd',
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    auto_renew INTEGER NOT NULL DEFAULT 1,
    capital_rc REAL,
    capital_building REAL,
    capital_contents REAL,
    premium REAL,
    pay_freq TEXT,
    pay_method TEXT,
    assistance_phone TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'ativa',
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS insurance_policies_house ON insurance_policies(house_id, status)`,
  `CREATE TABLE IF NOT EXISTS insurance_renewals (
    id INTEGER PRIMARY KEY,
    policy_id INTEGER NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    premium REAL,
    payer TEXT NOT NULL DEFAULT 'hd',
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS insurance_renewals_policy ON insurance_renewals(policy_id, start_date)`,
  `CREATE TABLE IF NOT EXISTS insurance_files (
    id INTEGER PRIMARY KEY,
    policy_id INTEGER NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'apolice',
    name TEXT NOT NULL,
    mime TEXT,
    size INTEGER,
    stored TEXT NOT NULL,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS insurance_files_policy ON insurance_files(policy_id)`,
  // Um registo por apólice, fim do período, aviso (15, 3, -1, -2, …) e meio (email ou telemóvel).
  `CREATE TABLE IF NOT EXISTS insurance_log (
    id INTEGER PRIMARY KEY,
    policy_id INTEGER NOT NULL,
    end_date TEXT NOT NULL,
    step INTEGER NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT,
    sent_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS insurance_log_key ON insurance_log(policy_id, end_date, step, channel, status)`,
];
