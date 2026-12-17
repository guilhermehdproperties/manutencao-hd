// Passagem para os acessos por área numa base de dados como a de produção antes desta versão: cada conta fica com o que
// tinha, as colunas antigas ficam (nada se apaga) e a passagem só se faz uma vez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';

const D = fakeD1();
// A tabela das contas como estava: o tipo de conta em "role" e as marcas do acesso total e do acesso aos alojamentos.
const OLD = [
  // nome, role, acesso total, acesso aos alojamentos, ativa
  ['vasco', 'admin', 1, 0, 1], // acesso total
  ['nuno', 'admin', 0, 0, 1], // administração da manutenção
  ['tiago', 'equipa', 0, 0, 1], // equipa
  ['bruno', 'alojamentos', 0, 1, 1], // conta só dos alojamentos
  ['igor', 'equipa', 0, 1, 1], // equipa com os alojamentos
  ['hugo', 'admin', 0, 1, 1], // administração com os alojamentos
  ['rui', 'admin', 1, 0, 0], // acesso total, conta desativada
  ['telmo', 'equipa', 1, 0, 1], // a marca do acesso total numa conta da equipa nunca valeu nada
];
await D.batch([
  D.prepare(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL DEFAULT 'equipa', color TEXT NOT NULL DEFAULT 'azul', pass TEXT, session_version INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1, last_login TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    full_access INTEGER NOT NULL DEFAULT 0, lodging_access INTEGER NOT NULL DEFAULT 0)`),
  ...OLD.map(([u, role, full, lodging, active]) => D.prepare('INSERT INTO users (name, username, role, full_access, lodging_access, active) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(u, u, role, full, lodging, active)),
]);
const db = await openDb({ DB: D });
const rows = () => db.all('SELECT username, role, areas, people_admin, full_access, lodging_access FROM users ORDER BY id');

// Quem gere as pessoas fica também com as Finanças (área nova, dada uma só vez a quem gere as pessoas).
test('cada conta fica com o que tinha', async () => {
  assert.deepEqual((await rows()).map(r => [r.username, r.role, r.areas, r.people_admin]), [
    ['vasco', 'admin', 'conformidade,frota,rh,financas', 1],
    ['nuno', 'admin', '', 0],
    ['tiago', 'equipa', '', 0],
    ['bruno', 'nenhum', 'conformidade', 0],
    ['igor', 'equipa', 'conformidade', 0],
    ['hugo', 'admin', 'conformidade', 0],
    ['rui', 'admin', 'conformidade,frota,rh,financas', 1],
    ['telmo', 'equipa', '', 0],
  ]);
  // As colunas antigas ficam como estavam (nada se apaga).
  assert.deepEqual((await rows()).map(r => [r.full_access, r.lodging_access]), OLD.map(o => [o[2], o[3]]));
});

test('a passagem só se faz uma vez: o que se muda depois fica', async () => {
  await db.run(`UPDATE users SET areas = 'rh', people_admin = 0 WHERE username = 'vasco'`);
  await db.run(`UPDATE users SET role = 'equipa' WHERE username = 'bruno'`);
  await db.run(`UPDATE users SET people_admin = 1 WHERE username = 'nuno'`);
  // Um arranque novo do servidor (outra cópia do código, como numa máquina nova da Cloudflare) volta a ver as colunas.
  const again = await import(`../worker/db.js?arranque=${Date.now()}`);
  await again.openDb({ DB: D });
  const r = await rows();
  assert.deepEqual([r[0].areas, r[0].people_admin], ['rh', 0]);
  assert.equal(r[3].role, 'equipa');
  // As Finanças só se dão no primeiro arranque: quem passa depois a gerir as pessoas não as recebe sozinho.
  assert.deepEqual([r[1].areas, r[1].people_admin], ['', 1]);
});
