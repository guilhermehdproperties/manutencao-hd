// Avisos de renovação dos seguros, numa base de dados de teste: a que horas e em que dias saem, sem repetições,
// só para quem tem a conformidade e os seguros, e o que acontece quando o email falha ou ainda não está configurado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { decryptPayload } from './helpers.js';
import { openDb } from '../worker/db.js';
import { insuranceReminders } from '../worker/seguros/avisos.js';
import { b64url } from '../worker/bytes.js';
import { addDays } from '../public/js/dates.js';
import { setSetting } from '../worker/settings.js';

const HOOK = 'https://hook.make.test/seguros';
const env = { DB: fakeD1(), MAKE_WEBHOOK_URL: HOOK, MAKE_KEY: 'chave-de-teste' };
const db = await openDb(env);

// Pessoas: três com todas as áreas, uma da equipa com a conformidade, a administração só da manutenção, uma da equipa
// com a frota e os RH (sem a conformidade) e uma conta desativada. Cada uma com um telemóvel.
const phones = new Map(); // endereço das notificações → pessoa e chaves do telemóvel
const ALL = 'conformidade,frota,rh';
for (const [name, role, areas, active] of [
  ['guilherme', 'admin', ALL, 1], ['elton', 'admin', ALL, 1], ['tania', 'admin', ALL, 1], ['diana', 'equipa', 'conformidade', 1],
  ['isabel', 'admin', '', 1], ['alex', 'equipa', 'frota,rh', 1], ['antiga', 'admin', ALL, 0],
]) {
  const uid = await db.insert('users', { name, username: name, role, areas, active });
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const auth = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
  const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
  await db.insert('push_subs', { user_id: uid, endpoint, p256dh, auth, device: 'Telemóvel' });
  phones.set(endpoint, { name, keys, auth });
}

const house = (name, active = 1) => db.insert('houses', { name, active });
const mar = await house('Casa do Mar'), serra = await house('Casa da Serra'), velha = await house('Casa Velha', 0), nova = await house('Casa Nova');

const policy = (houseId, extra) => db.insert('insurance_policies', {
  house_id: houseId, type: 'multirriscos', insurer: 'Fidelidade', policy_number: '123', payer: 'hd', auto_renew: 1, premium: 300, ...extra,
});
const p1 = await policy(mar, { start_date: '2025-12-20', end_date: '2026-12-19' }); // renova-se sozinha
const p2 = await policy(serra, { start_date: '2025-12-08', end_date: '2026-12-07', auto_renew: 0, insurer: 'Allianz' }); // não se renova
const p3 = await policy(velha, { start_date: '2025-12-11', end_date: '2026-12-10' }); // casa arquivada
const p4 = await policy(serra, { start_date: '2025-12-06', end_date: '2026-12-05', status: 'terminada' });
const p5 = await policy(mar, { type: 'outro', type_other: 'Acidentes pessoais', start_date: '2027-01-01', end_date: '2027-12-31' });

// O cenário do Make e os serviços de notificações são simulados: guarda-se o que a aplicação lhes enviaria.
let make = { status: 200, text: 'ok' };
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  if (String(url) === HOOK) {
    calls.push({ kind: 'mail', ...JSON.parse(opts.body) });
    return new Response(make.text, { status: make.status });
  }
  calls.push({ kind: 'push', url: String(url), body: opts.body });
  return new Response(null, { status: 201 });
};

const stamp = d => d.toISOString().slice(0, 19).replace('T', ' ');

// Uma verificação de hora a hora (em dezembro e janeiro, a hora de Lisboa é a UTC).
async function check(iso) {
  const now = new Date(iso);
  const last = (await db.first('SELECT COALESCE(MAX(id), 0) AS n FROM insurance_log')).n;
  calls.length = 0;
  const r = await insuranceReminders(db, env, { now });
  await db.run('UPDATE insurance_log SET sent_at = ? WHERE id > ?', stamp(now), last); // registado à hora da verificação
  return { r, mails: calls.filter(c => c.kind === 'mail'), pushes: calls.filter(c => c.kind === 'push') };
}

// Como o botão "Registar renovação": o período atual passa para o histórico e a apólice fica com o novo.
async function renew(pid, start, end, premium) {
  const p = await db.getRow('insurance_policies', pid);
  await db.batch([
    db.stmt('INSERT INTO insurance_renewals (policy_id, start_date, end_date, premium, payer) VALUES (?, ?, ?, ?, ?)', [pid, p.start_date, p.end_date, p.premium, p.payer]),
    db.updateStmt('insurance_policies', pid, { start_date: start, end_date: end, premium }),
  ]);
}

test('antes das 8h não sai nada', async () => {
  const { r, mails, pushes } = await check('2026-12-04T07:59:00Z');
  assert.deepEqual(r, { skipped: 'antes das 8h' });
  assert.equal(mails.length + pushes.length, 0);
});

test('às 8h sai um só email com as apólices que precisam de atenção e uma notificação para quem tem a conformidade', async () => {
  const { r, mails, pushes } = await check('2026-12-04T08:05:00Z');
  assert.deepEqual(r, { sent: 2, failed: 0, pushed: 4 });
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'info@hdproperties.pt');
  assert.equal(mails[0].key, 'chave-de-teste');
  assert.equal(mails[0].subject, 'Seguros AL: 2 apólices precisam de atenção');
  assert.match(mails[0].html, /Casa da Serra/);
  assert.match(mails[0].html, /Casa do Mar/);
  assert.doesNotMatch(mails[0].html, /Casa Velha/);
  assert.deepEqual(pushes.map(p => phones.get(p.url).name).sort(), ['diana', 'elton', 'guilherme', 'tania']);
  const { keys, auth } = phones.get(pushes[0].url);
  const msg = JSON.parse(await decryptPayload(pushes[0].body, keys, auth));
  assert.equal(msg.title, 'Seguros: 2 apólices precisam de atenção');
  assert.equal(msg.body, 'Casa da Serra, Casa do Mar'); // a mais urgente primeiro
  assert.equal(msg.url, '/#alojamentos/seguros');
});

test('na hora seguinte não se repete nada', async () => {
  const { r, mails, pushes } = await check('2026-12-04T09:05:00Z');
  assert.deepEqual(r, { sent: 0, failed: 0, pushed: 0 });
  assert.equal(mails.length + pushes.length, 0);
});

test('3 dias antes e, depois do fim, uma vez por semana até a renovação ser registada ou a apólice terminada', async () => {
  const got = [];
  for (let day = '2026-12-05'; day <= '2027-01-10'; day = addDays(day, 1)) {
    if (day === '2026-12-28') await renew(p1, '2026-12-20', '2027-12-19', 320);
    if (day === '2026-12-30') await db.run(`UPDATE insurance_policies SET status = 'terminada' WHERE id = ?`, p2);
    for (const hour of ['07:05', '08:05', '15:05']) {
      const { mails, pushes } = await check(`${day}T${hour}:00Z`);
      for (const m of mails) got.push(`${day} ${hour} ${m.subject}`);
      assert.equal(pushes.length, mails.length ? 4 : 0, `${day} ${hour}`);
    }
  }
  assert.deepEqual(got, [
    '2026-12-08 08:05 Seguro: Casa da Serra · acabou (07/12/2026)',
    '2026-12-15 08:05 Seguro: Casa da Serra · acabou (07/12/2026)',
    '2026-12-16 08:05 Seguro: Casa do Mar · renova daqui a 3 dias (19/12/2026)',
    '2026-12-20 08:05 Seguro: Casa do Mar · renovação por registar (19/12/2026)',
    '2026-12-22 08:05 Seguro: Casa da Serra · acabou (07/12/2026)',
    '2026-12-27 08:05 Seguro: Casa do Mar · renovação por registar (19/12/2026)',
    '2026-12-29 08:05 Seguro: Casa da Serra · acabou (07/12/2026)',
  ]);
});

test('casas arquivadas e apólices terminadas ou que ainda não começaram nunca dão avisos', async () => {
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM insurance_log WHERE policy_id IN (?, ?, ?)', p3, p4, p5)).n, 0);
});

test('um email que falha volta a ser tentado de hora a hora, no máximo 5 vezes em 24 horas', async () => {
  const p6 = await policy(nova, { start_date: '2026-02-11', end_date: '2027-02-10' });
  make = { status: 500, text: 'erro no cenário' };
  let c = await check('2027-01-26T08:05:00Z'); // 15 dias antes
  assert.deepEqual(c.r, { sent: 0, failed: 1, pushed: 4 });
  const row = await db.first(`SELECT status, detail FROM insurance_log WHERE policy_id = ? AND channel = 'email'`, p6);
  assert.deepEqual(row, { status: 'erro', detail: 'O Make não confirmou o envio (500: erro no cenário).' });
  for (const hour of ['09', '10', '11', '12']) {
    c = await check(`2027-01-26T${hour}:05:00Z`);
    assert.deepEqual(c.r, { sent: 0, failed: 1, pushed: 0 }); // a notificação no telemóvel não se repete
  }
  make = { status: 200, text: 'ok' };
  c = await check('2027-01-26T13:05:00Z');
  assert.equal(c.mails.length, 0); // já falhou 5 vezes: espera
  c = await check('2027-01-27T08:05:00Z');
  assert.equal(c.mails.length, 0); // a primeira falha foi há 24 horas certas
  c = await check('2027-01-27T09:05:00Z');
  assert.deepEqual(c.r, { sent: 1, failed: 0, pushed: 0 });
  assert.equal(c.mails[0].subject, 'Seguro: Casa Nova · renova daqui a 14 dias (10/02/2027)');
  c = await check('2027-01-27T10:05:00Z');
  assert.deepEqual(c.r, { sent: 0, failed: 0, pushed: 0 });
});

test('sem o envio de email configurado sai só a notificação; o email sai quando ficar configurado', async () => {
  const saved = { url: env.MAKE_WEBHOOK_URL, key: env.MAKE_KEY };
  delete env.MAKE_WEBHOOK_URL;
  delete env.MAKE_KEY;
  await policy(serra, { start_date: '2026-02-20', end_date: '2027-02-19' });
  let c = await check('2027-02-04T08:05:00Z'); // 15 dias antes
  assert.deepEqual(c.r, { sent: 0, failed: 0, pushed: 4 });
  assert.equal(c.mails.length, 0);
  Object.assign(env, { MAKE_WEBHOOK_URL: saved.url, MAKE_KEY: saved.key });
  c = await check('2027-02-04T09:05:00Z');
  assert.deepEqual(c.r, { sent: 1, failed: 0, pushed: 0 });
  assert.equal(c.mails[0].subject, 'Seguro: Casa da Serra · renova daqui a 15 dias (19/02/2027)');
});

test('nos dias de aviso e a partir da hora escolhidos na página Avisos; fica a hora da última verificação', async () => {
  await db.run(`UPDATE insurance_policies SET status = 'terminada' WHERE status = 'ativa'`);
  const rio = await house('Casa do Rio');
  await policy(rio, { start_date: '2026-04-01', end_date: '2027-03-31' });
  await setSetting(db, 'seguros_days_before', '30,7');
  await setSetting(db, 'seguros_send_hour', '10');
  let c = await check('2027-03-01T09:05:00Z'); // 30 dias antes, mas antes das 10h
  assert.deepEqual(c.r, { skipped: 'antes das 10h' });
  c = await check('2027-03-01T10:05:00Z');
  assert.deepEqual(c.r, { sent: 1, failed: 0, pushed: 4 });
  assert.equal(c.mails[0].subject, 'Seguro: Casa do Rio · renova daqui a 30 dias (31/03/2027)');
  assert.match(c.mails[0].html, /30 e 7 dias antes do fim de cada apólice/);
  assert.match(c.mails[0].html, /Conformidade e seguros → Avisos/);
  assert.equal((await db.first(`SELECT value FROM settings WHERE key = 'seguros_last_run'`)).value, '2027-03-01T10:05:00.000Z');
  // 15 e 3 dias antes já não são dias de aviso (nem no email nem no telemóvel).
  for (const day of ['2027-03-16', '2027-03-23']) {
    c = await check(`${day}T10:05:00Z`);
    assert.equal(c.mails.length + c.pushes.length, 0, day);
  }
  c = await check('2027-03-24T10:05:00Z');
  assert.equal(c.mails[0].subject, 'Seguro: Casa do Rio · renova daqui a 7 dias (31/03/2027)');
  assert.equal((await check('2027-03-28T10:05:00Z')).mails.length, 0);
});
