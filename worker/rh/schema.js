// Recursos Humanos: trabalhadores, consultas de medicina do trabalho e avisos enviados.
// Só se criam tabelas novas; nada das outras áreas muda. As colunas que vieram depois (status, time e place das
// consultas) acrescentam-se nas bases que já existiam (ADDED em worker/db.js).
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
  // kind: periodico, admissao ou ocasional. status: marcada (por fazer), feita ou nao_feita; só as feitas contam.
  // time e place: hora e local de uma consulta marcada. next_due: próxima consulta indicada nesta (pelo médico do
  // trabalho); prev_next_due: a data indicada que o trabalhador tinha antes, que volta se esta consulta deixar de
  // contar (apagada, ou afinal não feita).
  `CREATE TABLE IF NOT EXISTS hr_exams (
    id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES hr_workers(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'periodico',
    status TEXT NOT NULL DEFAULT 'feita',
    time TEXT,
    place TEXT,
    notes TEXT,
    next_due TEXT,
    prev_next_due TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS hr_exams_worker ON hr_exams(worker_id, date)`,
  // Um registo por trabalhador, prazo, aviso (30, 7, -1, -2, …) e meio (por agora, só email). due_date é o prazo
  // ou, nos avisos sem prazo, 'sem-consulta' (sem nenhuma consulta feita; step: a semana) ou 'marcada:AAAA-MM-DD'
  // (consulta marcada por confirmar).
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
