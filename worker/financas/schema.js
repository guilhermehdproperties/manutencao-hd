// Finanças: casas com renda (contratos de renda, cada um com uma ou mais casas) e casas à comissão, com os valores de cada mês,
// e os lembretes do pagamento das rendas.
// Só se criam tabelas novas; nada das outras áreas muda. Os meses escrevem-se AAAA-MM; os valores em euros.
// A manutenção de cada mês não se guarda aqui: são os orçamentos pagos nesse mês das casas (tabela quotes).
export const FIN_SCHEMA = [
  // Contrato de renda: uma casa ou um conjunto de casas com uma só renda (por exemplo, um prédio inteiro).
  // from_ym / to_ym: primeiro e último mês do contrato (to_ym vazio: continua). A renda está em fin_contract_rents.
  `CREATE TABLE IF NOT EXISTS fin_contracts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    from_ym TEXT NOT NULL,
    to_ym TEXT,
    notes TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT
  )`,
  // Casas de cada contrato (cada casa só pode estar num contrato).
  `CREATE TABLE IF NOT EXISTS fin_contract_houses (
    contract_id INTEGER NOT NULL REFERENCES fin_contracts(id) ON DELETE CASCADE,
    house_id INTEGER NOT NULL UNIQUE REFERENCES houses(id),
    PRIMARY KEY (contract_id, house_id)
  )`,
  // A renda de um contrato, que é a mesma todos os meses até mudar (por exemplo, com a atualização anual): cada linha conta a
  // partir de from_ym até à seguinte (antes da primeira, conta a primeira). rent: a renda de cada mês (vazia: por indicar);
  // season: os meses com outra renda todos os anos, para as rendas que mudam conforme a época (JSON: {"6": 7500.5}).
  `CREATE TABLE IF NOT EXISTS fin_contract_rents (
    contract_id INTEGER NOT NULL REFERENCES fin_contracts(id) ON DELETE CASCADE,
    from_ym TEXT NOT NULL,
    rent REAL,
    season TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (contract_id, from_ym)
  )`,
  // Valores de um contrato num mês. rent: a renda desse mês, só quando é diferente da do contrato (vazia: a do contrato).
  `CREATE TABLE IF NOT EXISTS fin_rent_months (
    contract_id INTEGER NOT NULL REFERENCES fin_contracts(id) ON DELETE CASCADE,
    ym TEXT NOT NULL,
    revenue REAL,
    rent REAL,
    electricity REAL,
    water REAL,
    telecom REAL,
    gas REAL,
    cleaning REAL,
    notes TEXT,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (contract_id, ym)
  )`,
  // Casa à comissão: a percentagem da HD Properties e os meses em que está à comissão (to_ym vazio: continua).
  `CREATE TABLE IF NOT EXISTS fin_commission_houses (
    house_id INTEGER PRIMARY KEY REFERENCES houses(id),
    percent REAL NOT NULL,
    from_ym TEXT NOT NULL,
    to_ym TEXT,
    notes TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT
  )`,
  // Valores de uma casa à comissão num mês. percent: a percentagem desse mês (fica guardada, mesmo que a da casa mude depois).
  `CREATE TABLE IF NOT EXISTS fin_commission_months (
    house_id INTEGER NOT NULL REFERENCES houses(id),
    ym TEXT NOT NULL,
    revenue REAL,
    percent REAL,
    cleaning REAL,
    notes TEXT,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (house_id, ym)
  )`,
  // Despesas diversas de uma casa à comissão num mês (descrição e valor).
  `CREATE TABLE IF NOT EXISTS fin_extras (
    id INTEGER PRIMARY KEY,
    house_id INTEGER NOT NULL REFERENCES houses(id),
    ym TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS fin_extras_month ON fin_extras(ym, house_id)`,
  // Lembretes do pagamento das rendas: um registo por dia de pagamento (AAAA-MM-DD), aviso (1, 0, …) e meio (por agora,
  // só email). Os emails de teste ficam com due_date 'teste'.
  `CREATE TABLE IF NOT EXISTS fin_log (
    id INTEGER PRIMARY KEY,
    due_date TEXT NOT NULL,
    step INTEGER NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT,
    sent_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS fin_log_key ON fin_log(due_date, step, channel, status)`,
  `CREATE INDEX IF NOT EXISTS fin_commission_months_ym ON fin_commission_months(ym)`,
  `CREATE INDEX IF NOT EXISTS fin_rent_months_ym ON fin_rent_months(ym)`,
  // Reservas da Avantio, carregadas dos ficheiros «Reservas e comissões por portal» e «Cancelamentos» (uma linha por
  // referência da reserva; um ficheiro carregado outra vez atualiza as que já lá estão). Só o que as contas precisam:
  // nunca os nomes dos clientes e dos hóspedes. name: o alojamento como vem na Avantio (a casa vem de fin_booking_names);
  // checkin: o dia da entrada (a reserva conta nesse mês); platform: o agente ou intermediário (vazio: reserva direta);
  // rent e rent_vat: o aluguer sem e com IVA (no ficheiro, iguais); commission: a taxa da plataforma; pending: o «Pendente
  // de pagamento pela agência» (o aluguer mais a limpeza, enquanto não está pago); gross: o valor da reserva antes da taxa,
  // com a limpeza e o IVA (bookingGross em public/js/financas/reservas.js; as contas tiram-lhe o IVA).
  // Cancelada (cancelled: o dia do cancelamento): amount, o valor da reserva; paid, o que o hóspede pagou; penalty, a
  // penalização prevista; refunded, o que se devolveu (negativo); kept, o que ficou (o «Balanço»).
  `CREATE TABLE IF NOT EXISTS fin_bookings (
    ref TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    checkin TEXT NOT NULL,
    checkout TEXT,
    platform TEXT NOT NULL DEFAULT '',
    rent REAL,
    rent_vat REAL,
    commission REAL,
    pending REAL,
    gross REAL,
    cancelled TEXT,
    booked TEXT,
    amount REAL,
    paid REAL,
    penalty REAL,
    refunded REAL,
    kept REAL,
    import_id TEXT,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS fin_bookings_checkin ON fin_bookings(checkin)`,
  `CREATE INDEX IF NOT EXISTS fin_bookings_name ON fin_bookings(name)`,
  // A casa de cada alojamento da Avantio, escolhida uma vez e lembrada nos carregamentos seguintes. ignored: não é uma casa
  // da HD Properties (as reservas ficam guardadas, mas não contam). how: como se fez a correspondência ('igual', 'comeca' e
  // 'base' são automáticas; 'escolha', alguém escolheu).
  `CREATE TABLE IF NOT EXISTS fin_booking_names (
    name TEXT PRIMARY KEY COLLATE NOCASE,
    house_id INTEGER REFERENCES houses(id),
    ignored INTEGER NOT NULL DEFAULT 0,
    how TEXT,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE INDEX IF NOT EXISTS fin_booking_names_house ON fin_booking_names(house_id)`,
  // Cada carregamento: os ficheiros (nome, tipo e quantas linhas), o que entrou e o que mudou.
  `CREATE TABLE IF NOT EXISTS fin_booking_imports (
    id TEXT PRIMARY KEY,
    files TEXT NOT NULL,
    added INTEGER NOT NULL DEFAULT 0,
    changed INTEGER NOT NULL DEFAULT 0,
    cancelled INTEGER NOT NULL DEFAULT 0,
    first_day TEXT,
    last_day TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
];
