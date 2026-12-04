// Só para testes: uma base de dados D1 em memória (SQLite do Node), com as mesmas funções que a aplicação usa.
import { DatabaseSync } from 'node:sqlite';

const READS = /^\s*(SELECT|PRAGMA|WITH)\b/i;
const value = v => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);
const plain = row => (row ? { ...row } : null);

export function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON'); // como na D1

  const exec = (sql, args, how) => {
    const st = sqlite.prepare(sql);
    if (how === 'all') return st.all(...args).map(plain);
    if (how === 'first') return plain(st.get(...args));
    const r = st.run(...args);
    return { results: [], success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
  };

  const statement = (sql, args = []) => ({
    sql,
    args,
    bind: (...a) => statement(sql, a.map(value)),
    all: async () => ({ results: exec(sql, args, 'all'), success: true, meta: {} }),
    first: async col => { const row = exec(sql, args, 'first'); return row && col ? row[col] : row; },
    run: async () => exec(sql, args, 'run'),
  });

  return {
    prepare: sql => statement(sql),
    // Tudo ou nada, como na D1.
    async batch(list) {
      sqlite.exec('BEGIN');
      try {
        const out = list.map(s => (READS.test(s.sql) ? { results: exec(s.sql, s.args, 'all'), success: true, meta: {} } : exec(s.sql, s.args, 'run')));
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
