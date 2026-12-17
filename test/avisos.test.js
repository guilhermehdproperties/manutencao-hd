// Página «Avisos» (igual na Frota, na Conformidade e seguros e nos Recursos Humanos): regras partilhadas dos dias de aviso
// e da hora, as mesmas definições nas três áreas e o email de teste, que fica nos últimos avisos de cada área.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import { setSetting } from '../worker/settings.js';
import worker from '../worker/index.js';
import { parseDays, parseHour, daysText, fromHourText, hourLabel, sameRecipients } from '../public/js/avisos.js';

/* ---------- regras ---------- */

test('dias de aviso: números de 0 a 90, sem repetidos, do maior para o menor', () => {
  assert.deepEqual(parseDays('15, 3'), [15, 3]);
  assert.deepEqual(parseDays('3;15'), [15, 3]);
  assert.deepEqual(parseDays('7 e 30'), [30, 7]);
  assert.deepEqual(parseDays('1, 2 e 7, 2'), [7, 2, 1]);
  assert.deepEqual(parseDays([30, 7]), [30, 7]);
  assert.deepEqual(parseDays('0'), [0]);
  assert.deepEqual(parseDays('90'), [90]);
  for (const bad of ['', ' ', 'e', '91', '-1', '7.5', '1e1', 'sete', '15, três', null, undefined]) assert.equal(parseDays(bad), null, String(bad));
});

test('hora de envio: de 0 a 23', () => {
  assert.equal(parseHour('8'), 8);
  assert.equal(parseHour(0), 0);
  assert.equal(parseHour('23'), 23);
  for (const bad of ['24', '', ' ', '-1', '8.5', 'oito', null, undefined]) assert.equal(parseHour(bad), null, String(bad));
  assert.equal(hourLabel(8), '08:00');
});

test('textos dos dias e da hora', () => {
  assert.equal(daysText([15, 3]), '15 e 3 dias antes');
  assert.equal(daysText([30, 15, 7]), '30, 15 e 7 dias antes');
  assert.equal(daysText([1]), '1 dia antes');
  assert.equal(daysText([2, 1]), '2 e 1 dias antes');
  assert.equal(daysText([2, 1, 0]), '2 e 1 dias antes e no próprio dia');
  assert.equal(daysText([0]), 'no próprio dia');
  assert.equal(fromHourText(8), 'a partir das 8h');
  assert.equal(fromHourText(1), 'a partir da 1h');
  assert.equal(fromHourText(0), 'a partir da meia-noite');
  assert.ok(sameRecipients('a@x.pt; B@x.pt', 'b@x.pt, a@x.pt'));
  assert.ok(!sameRecipients('a@x.pt', 'a@x.pt, b@x.pt'));
});

/* ---------- servidor ---------- */

const HOOK = 'https://hook.make.test/avisos';
const env = { DB: fakeD1(), MAKE_WEBHOOK_URL: HOOK, MAKE_KEY: 'chave-de-teste' };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const total = await person('guilherme', 'admin', 'conformidade,frota,rh');
const telmo = await person('telmo', 'equipa', 'frota');
// A frota daqui só se altera depois de os dados da antiga aplicação serem trazidos.
await setSetting(db, 'frota_importada', JSON.stringify({ at: '2026-12-01T10:00:00Z', counts: {} }));

let make = { status: 200, text: 'ok' };
const mails = [];
globalThis.fetch = async (url, opts = {}) => {
  if (String(url) !== HOOK) throw new Error(`Pedido inesperado: ${url}`);
  mails.push(JSON.parse(opts.body));
  return new Response(make.text, { status: make.status });
};

async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const AREAS = { frota: '/api/frota/settings', seguros: '/api/seguros/definicoes', rh: '/api/rh/definicoes' };
const TESTS = { frota: '/api/frota/settings/test-email', seguros: '/api/seguros/definicoes/teste', rh: '/api/rh/definicoes/teste' };

test('as três áreas têm as mesmas definições, cada uma com os seus valores de origem', async () => {
  const got = {};
  for (const [area, path] of Object.entries(AREAS)) {
    const { settings } = (await call('GET', path, total)).data;
    got[area] = { recipients: settings.recipients, days_before: settings.days_before, send_hour: settings.send_hour, last_run: settings.last_run, email_configured: settings.email_configured };
  }
  assert.deepEqual(got, {
    frota: { recipients: 'info@hdproperties.pt', days_before: [2, 1], send_hour: 8, last_run: null, email_configured: true },
    seguros: { recipients: 'info@hdproperties.pt', days_before: [15, 3], send_hour: 8, last_run: null, email_configured: true },
    rh: { recipients: 'contabilidade@hdproperties.pt', days_before: [30, 7], send_hour: 8, last_run: null, email_configured: true },
  });
  // Nunca se mostram o endereço do cenário do Make nem a chave.
  for (const path of Object.values(AREAS)) assert.doesNotMatch(JSON.stringify((await call('GET', path, total)).data), /chave-de-teste|hook\.make/);
});

test('os mesmos erros nas três áreas; com um campo errado, nada fica guardado', async () => {
  for (const [area, path] of Object.entries(AREAS)) {
    const put = async b => (await call('PUT', path, total, b)).data.error;
    assert.match(await put({ days_before: '15, cem' }), /^Os dias de aviso têm de ser números entre 0 e 90/, area);
    assert.match(await put({ days_before: '1,2,3,4,5,6,7,8,9,10,11' }), /^Escolha no máximo 10 dias de aviso\.$/, area);
    assert.equal(await put({ send_hour: '24' }), 'Escolha uma hora entre 0 e 23.', area);
    assert.equal(await put({ recipients: '' }), 'Indique pelo menos um email.', area);
    assert.equal(await put({ recipients: 'a@exemplo.pt', days_before: '5', send_hour: 'x' }), 'Escolha uma hora entre 0 e 23.', area);
  }
  assert.equal((await call('GET', AREAS.frota, total)).data.settings.recipients, 'info@hdproperties.pt');
  assert.deepEqual((await call('GET', AREAS.seguros, total)).data.settings.days_before, [15, 3]);
});

test('frota: guarda os dias, a hora e o aviso por quilómetros, só os que vierem', async () => {
  let r = await call('PUT', AREAS.frota, total, { recipients: 'frota@exemplo.pt', days_before: '7, 2, 1', send_hour: '9', km_threshold: '1500' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.settings.recipients, r.data.settings.days_before, r.data.settings.send_hour, r.data.settings.km_threshold], ['frota@exemplo.pt', [7, 2, 1], 9, 1500]);
  r = await call('PUT', AREAS.frota, total, { km_threshold: '0' });
  assert.deepEqual([r.data.settings.recipients, r.data.settings.days_before, r.data.settings.send_hour, r.data.settings.km_threshold], ['frota@exemplo.pt', [7, 2, 1], 9, 0]);
  // Só quem tem a frota.
  assert.equal((await call('PUT', AREAS.frota, telmo, { send_hour: '10' })).status, 200);
  assert.equal((await call('GET', AREAS.seguros, telmo)).status, 403);
  assert.equal((await call('PUT', AREAS.rh, telmo, { send_hour: '10' })).status, 403);
  assert.equal((await call('PUT', AREAS.frota, total, { send_hour: '9' })).status, 200);
});

test('email de teste nas três áreas: exemplo do aviso verdadeiro, com «[Teste]», e fica nos últimos avisos', async () => {
  const expected = {
    frota: /^\[Teste\] Lembrete: Inspeção periódica \(IPO\) · AA-00-AA · daqui a 7 dias \(\d\d\/\d\d\/\d{4}\)$/,
    seguros: /^\[Teste\] Seguros AL: 2 apólices precisam de atenção$/,
    rh: /^\[Teste\] Medicina do trabalho: 2 trabalhadores precisam de consulta · 1 consulta marcada por confirmar$/,
  };
  const where = { frota: /Frota → Avisos/, seguros: /Conformidade e seguros → Avisos/, rh: /Recursos Humanos → Avisos/ };
  for (const area of Object.keys(AREAS)) {
    mails.length = 0;
    assert.equal((await call('POST', TESTS[area], total)).status, 200, area);
    assert.equal(mails.length, 1, area);
    assert.match(mails[0].subject, expected[area], area);
    assert.match(mails[0].html, where[area], area);
    const { log } = (await call('GET', AREAS[area], total)).data;
    assert.equal(log[0].status, 'enviado', area);
  }
  // O exemplo da frota é de um veículo que não existe: o botão do email abre os prazos.
  mails.length = 0;
  await call('POST', TESTS.frota, total);
  assert.match(mails[0].html, /href="https:\/\/teste\.local\/#frota\/prazos"[^>]*>Abrir os prazos da frota</);
  // Como ficam registados: na frota, com o assunto; nos seguros e nos RH, no lugar da data fica «teste».
  const f = (await call('GET', AREAS.frota, total)).data.log[0];
  assert.deepEqual([f.kind, f.recipients, f.status], ['teste', 'frota@exemplo.pt', 'enviado']);
  const sg = (await call('GET', AREAS.seguros, total)).data.log[0];
  assert.deepEqual([sg.policy_id, sg.end_date, sg.channel, sg.status, sg.detail, sg.house_name], [0, 'teste', 'email', 'enviado', 'info@hdproperties.pt', null]);
});

test('email de teste que falha: a mensagem do Make e o registo com o erro', async () => {
  make = { status: 500, text: 'erro no cenário' };
  for (const [area, path] of Object.entries(TESTS)) {
    const r = await call('POST', path, total);
    assert.equal(r.status, 400, area);
    assert.equal(r.data.error, 'Não foi possível enviar: O Make não confirmou o envio (500: erro no cenário).', area);
    const l = (await call('GET', AREAS[area], total)).data.log[0];
    assert.equal(l.status, 'erro', area);
    assert.match(l.error || l.detail, /erro no cenário/, area);
  }
  make = { status: 200, text: 'ok' };
});

test('sem o envio de email configurado, o email de teste não sai nem fica registado', async () => {
  const saved = { url: env.MAKE_WEBHOOK_URL, key: env.MAKE_KEY };
  delete env.MAKE_WEBHOOK_URL;
  delete env.MAKE_KEY;
  try {
    for (const [area, path] of Object.entries(TESTS)) {
      const before = (await call('GET', AREAS[area], total)).data.log.length;
      const r = await call('POST', path, total);
      assert.equal(r.status, 400, area);
      assert.match(r.data.error, /ainda não está configurado/, area);
      assert.equal((await call('GET', AREAS[area], total)).data.log.length, before, area);
      assert.equal((await call('GET', AREAS[area], total)).data.settings.email_configured, false, area);
    }
  } finally { Object.assign(env, { MAKE_WEBHOOK_URL: saved.url, MAKE_KEY: saved.key }); }
});
