// Recursos Humanos: trabalhadores, consultas de medicina do trabalho e avisos enviados.
// Só se criam tabelas novas; nada das outras áreas muda.
export const HR_SCHEMA = [
  // birth_year: da data de nascimento ou, sem ela, da idade indicada. next_due: próxima consulta indicada à mão
  // (vazia: calcula-se pela última consulta). status: ativo, baixa ou saiu.
  `CREATE TABLE IF NOT EXISTS hr_workers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    birth_date TEXT,
    birth_year INTEGER,
    job TEXT,
    start_date TEXT,
    status TEXT NOT NULL DEFAULT 'ativo',
    next_due TEXT,
    notes TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT
  )`,
  // kind: periodico, admissao ou ocasional. next_due: próxima consulta indicada nesta (pelo médico do trabalho);
  // prev_next_due: a data indicada que o trabalhador tinha antes, que volta se esta consulta for apagada.
  `CREATE TABLE IF NOT EXISTS hr_exams (
    id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES hr_workers(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'periodico',
    notes TEXT,
    next_due TEXT,
    prev_next_due TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS hr_exams_worker ON hr_exams(worker_id, date)`,
  // Um registo por trabalhador, data da consulta, aviso (30, 7, -1, -2, …) e meio (por agora, só email).
  `CREATE TABLE IF NOT EXISTS hr_log (
    id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    step INTEGER NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT,
    sent_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS hr_log_key ON hr_log(worker_id, due_date, step, channel, status)`,
];
