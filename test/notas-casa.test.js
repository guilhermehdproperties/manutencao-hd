// As notas do alojamento (houses.al_notes, de antes da página Alojamentos) passam para as notas da casa (houses.notes)
// no arranque do servidor, uma só vez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';

// Um arranque novo do servidor (outra cópia do código, como numa máquina nova da Cloudflare) volta a correr as atualizações.
let n = 0;
const restart = async D => (await import(`../worker/db.js?arranque=${Date.now()}-${++n}`)).openDb({ DB: D });

test('as notas do alojamento juntam-se às notas da casa, uma só vez', async () => {
  const D = fakeD1();
  const db = await openDb({ DB: D });
  await db.batch([
    db.stmt('INSERT INTO houses (name, notes, al_notes) VALUES (?, ?, ?)', ['Casa A', null, 'Licença em nome do proprietário.']),
    db.stmt('INSERT INTO houses (name, notes, al_notes) VALUES (?, ?, ?)', ['Casa B', 'Chave na receção.', '  Placa por trocar.  ']),
    db.stmt('INSERT INTO houses (name, notes, al_notes) VALUES (?, ?, ?)', ['Casa C', 'Só notas da casa.', null]),
  ]);
  await restart(D);
  const rows = async () => (await db.all('SELECT name, notes, al_notes FROM houses ORDER BY name')).map(r => [r.name, r.notes, r.al_notes]);
  assert.deepEqual(await rows(), [
    ['Casa A', 'Licença em nome do proprietário.', null],
    ['Casa B', 'Chave na receção.\n\nPlaca por trocar.', null],
    ['Casa C', 'Só notas da casa.', null],
  ]);
  // Depois de passarem, apagar as notas da casa não as faz voltar no arranque seguinte.
  await db.run(`UPDATE houses SET notes = NULL WHERE name = 'Casa A'`);
  await restart(D);
  assert.deepEqual((await rows())[0], ['Casa A', null, null]);
});
