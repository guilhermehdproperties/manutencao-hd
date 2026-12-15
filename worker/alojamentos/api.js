// Alojamentos: casas novas, verificação de cada casa, número de registo AL e notas do alojamento.
// Quem tem acesso à Conformidade e seguros vê e marca tudo (nessa área); as outras contas da equipa e da administração
// da manutenção veem e marcam só o que está na casa (Verificações, na manutenção). O estado de cada casa calcula-se no browser, com
// public/js/alojamentos/regras.js.
import { json, body, bad, notFound, forbidden } from '../http.js';
import { hasArea, mustArea, hasMaintenance } from '../roles.js';
import { str, oneOf, id } from '../validate.js';
import { todayLisbon } from '../../public/js/dates.js';
import { ITEM, TEAM_ITEMS, ALL_OK_ITEMS, canMark, cleanAlNumber } from '../../public/js/alojamentos/regras.js';
import { OPEN_STAGES } from '../../public/js/stages.js';
import { insuranceSettings, publicInsuranceSettings } from '../seguros/avisos.js';
import { setSetting } from '../fleet/settings.js';
import { zoneInput, houseName, houseAddress, uniqueHouse } from '../houses.js';

const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const MAX_HOUSES = 400;
const NOTE_MAX = 300;

// A D1 aceita no máximo 100 valores por consulta: as listas grandes vão em partes.
const parts = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const marks = n => Array(n).fill('?').join(', ');

async function allIn(db, sql, ids, before = []) {
  const out = [];
  for (const part of parts(ids, 90)) out.push(...await db.all(`${sql} (${marks(part.length)})`, ...before, ...part));
  return out;
}

// Linhas de várias casas numa só consulta (INSERT com vários VALUES), em partes que respeitam o limite.
function insertMany(db, head, tail, rows, perRow, rowSql = `(${marks(perRow)})`) {
  const size = Math.floor(100 / perRow);
  return parts(rows, size).map(part => db.stmt(`${head} VALUES ${part.map(() => rowSql).join(', ')}${tail}`, part.flat()));
}

const logRows = (db, rows) => insertMany(db, 'INSERT INTO house_check_log (house_id, item, kind, from_value, to_value, user_id, batch)', '', rows, 7);
// Casa acrescentada (na manutenção ou nos alojamentos): fica no histórico, com o nome que tinha.
export const houseCreatedLog = (db, hid, name, userId) => logRows(db, [[hid, null, 'criada', null, name, userId, crypto.randomUUID()]]);
// Dados da casa que ficam no histórico quando mudam (o nome, a zona e a morada são os mesmos da manutenção).
const HOUSE_LOG = { al_number: 'numero', al_notes: 'notas', name: 'nome', zone: 'zona', address: 'morada' };
// O que mudou nos dados de uma casa (nos alojamentos ou na manutenção), numa só ação do histórico.
export function houseEditLogs(db, h, row, userId) {
  const batch = crypto.randomUUID();
  const rows = Object.keys(row).filter(k => HOUSE_LOG[k] && (h[k] ?? null) !== (row[k] ?? null))
    .map(k => [h.id, null, HOUSE_LOG[k], h[k] ?? null, row[k] ?? null, userId, batch]);
  return rows.length ? logRows(db, rows) : [];
}
const upsertChecks = (db, rows) => insertMany(db, 'INSERT INTO house_checks (house_id, item, status, note, updated_by, updated_at)',
  ' ON CONFLICT(house_id, item) DO UPDATE SET status = excluded.status, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at', rows, 6);

/**
 * Marca um item em várias casas de uma vez: { item, houses: [ids], status?, note? }.
 * status: ok, falta, corrigir, na ou vazio (por verificar); note: texto ou vazio. O que não vier fica como estava.
 * Só se grava (e só fica no histórico) o que muda. Devolve as linhas novas, para a página se atualizar sem recarregar.
 */
export async function saveChecks(db, user, b) {
  const item = ITEM[b?.item];
  if (!item) throw bad('Escolha o que verificar.');
  if (!canMark(hasArea(user, 'conformidade'), item.key)) throw forbidden('Só uma conta com acesso à conformidade pode marcar a documentação.');
  const ids = [...new Set((Array.isArray(b.houses) ? b.houses : []).map(id))];
  if (!ids.length) throw bad('Escolha pelo menos uma casa.');
  if (ids.length > MAX_HOUSES) throw bad(`Escolha no máximo ${MAX_HOUSES} casas de cada vez.`);
  const setStatus = 'status' in b, setNote = 'note' in b;
  if (!setStatus && !setNote) throw bad('Pedido inválido.');
  const status = setStatus ? oneOf(b.status, item.manual, null, 'estado') : undefined;
  const note = setNote ? str(b.note, NOTE_MAX) : undefined;

  const active = new Set((await allIn(db, 'SELECT id FROM houses WHERE active = 1 AND id IN', ids)).map(r => r.id));
  if (ids.some(h => !active.has(h))) throw bad('Uma das casas foi arquivada ou apagada entretanto. Atualize a página.');
  const before = new Map((await allIn(db, 'SELECT house_id, status, note FROM house_checks WHERE item = ? AND house_id IN', ids, [item.key])).map(r => [r.house_id, r]));

  const at = stamp(), batch = crypto.randomUUID();
  const keep = [], drop = [], logs = [], rows = [];
  for (const h of ids) {
    const old = before.get(h) || { status: null, note: null };
    const next = { status: setStatus ? status : old.status, note: setNote ? note : old.note };
    if (next.status === old.status && next.note === old.note) continue;
    // Sem estado nem nota, a linha deixa de ser precisa (a casa fica por verificar).
    if (next.status === null && next.note === null) drop.push(h); else keep.push([h, item.key, next.status, next.note, user.id, at]);
    if (next.status !== old.status) logs.push([h, item.key, 'estado', old.status, next.status, user.id, batch]);
    if (next.note !== old.note) logs.push([h, item.key, 'nota', old.note, next.note, user.id, batch]);
    rows.push({ house_id: h, item: item.key, status: next.status, note: next.note, updated_by: user.id, updated_at: at });
  }
  if (rows.length) {
    await db.batch([
      ...upsertChecks(db, keep),
      ...parts(drop, 90).map(part => db.stmt(`DELETE FROM house_checks WHERE item = ? AND house_id IN (${marks(part.length)})`, [item.key, ...part])),
      ...logRows(db, logs),
    ]);
  }
  return { changed: rows.length, rows };
}

/**
 * «Tudo OK» numa casa: { items? }. Passam a OK os itens por verificar, em falta ou a corrigir (só os de `items`, se
 * vier: os que a página mostrou na pergunta). O que está OK ou «não se aplica», as notas e o seguro (vem das apólices)
 * ficam como estão. Fica no histórico como uma só ação. Devolve as linhas novas, como saveChecks.
 */
export async function markAllOk(db, user, hid, b) {
  const h = await houseOr404(db, hid);
  if (!h.active) throw bad('Esta casa foi arquivada entretanto. Atualize a página.');
  let keys = ALL_OK_ITEMS;
  if (b && 'items' in b) {
    if (!Array.isArray(b.items) || b.items.length > 50 || b.items.some(k => !ALL_OK_ITEMS.includes(k))) throw bad('Pedido inválido.');
    keys = ALL_OK_ITEMS.filter(k => b.items.includes(k));
  }
  const before = new Map((await db.all('SELECT item, status, note FROM house_checks WHERE house_id = ?', h.id)).map(r => [r.item, r]));
  const at = stamp(), batch = crypto.randomUUID();
  const keep = [], logs = [], rows = [];
  for (const k of keys) {
    const old = before.get(k) || { status: null, note: null };
    if (old.status === 'ok' || old.status === 'na') continue;
    keep.push([h.id, k, 'ok', old.note, user.id, at]);
    logs.push([h.id, k, 'estado', old.status, 'ok', user.id, batch]);
    rows.push({ house_id: h.id, item: k, status: 'ok', note: old.note, updated_by: user.id, updated_at: at });
  }
  if (rows.length) await db.batch([...upsertChecks(db, keep), ...logRows(db, logs)]);
  return { changed: rows.length, rows };
}

// Últimas mudanças, uma linha por ação (marcar 20 casas de uma vez conta como uma).
async function recentChanges(db, limit = 12) {
  return db.all(`SELECT batch, MAX(id) AS last_id, MIN(item) AS item, MAX(item) AS item_max, MIN(kind) AS kind, MAX(kind) AS kind_max,
      MIN(to_value) AS to_value, MAX(to_value) AS to_value_max, COUNT(DISTINCT house_id) AS houses, MIN(house_id) AS house_id,
      MAX(created_at) AS at, MAX(user_id) AS user_id
    FROM house_check_log GROUP BY batch ORDER BY last_id DESC LIMIT ?`, limit);
}

async function houseOr404(db, hid) {
  const h = await db.getRow('houses', id(hid));
  if (!h) throw notFound('Casa não encontrada.');
  return h;
}

export function registerLodging(api) {
  // Tudo o que as páginas dos alojamentos precisam: casas, verificações, apólices (com o número de documentos),
  // renovações, últimas mudanças e nomes das pessoas. As páginas dos seguros usam os mesmos dados.
  api.get('/api/alojamentos', async ({ db, env, ctx, url, user }) => {
    mustArea(user, 'conformidade');
    const [houses, checks, policies, renewals, recent, users, s] = await Promise.all([
      db.all('SELECT id, name, zone, address, active, al_number, al_notes FROM houses'),
      db.all('SELECT house_id, item, status, note FROM house_checks'),
      db.all('SELECT p.*, (SELECT COUNT(*) FROM insurance_files f WHERE f.policy_id = p.id) AS files FROM insurance_policies p'),
      db.all('SELECT id, policy_id, start_date, end_date, premium, payer FROM insurance_renewals'),
      recentChanges(db),
      db.all('SELECT id, name, color FROM users'),
      insuranceSettings(db, env),
    ]);
    // Endereço da aplicação, para o botão dos emails dos seguros.
    if (s.app_url !== url.origin) ctx.waitUntil(setSetting(db, 'app_url', url.origin));
    return json({ today: todayLisbon(), houses, checks, policies, renewals, recent, users, settings: publicInsuranceSettings(s) });
  });

  // Ficha de uma casa: histórico das verificações e o que está em curso na manutenção (sem isso para quem não tem a manutenção).
  api.get('/api/alojamentos/casas/:id', async ({ db, user, params }) => {
    mustArea(user, 'conformidade');
    const h = await houseOr404(db, params.id);
    const [log, maintenance] = await Promise.all([
      db.all(`SELECT l.id, l.item, l.kind, l.from_value, l.to_value, l.batch, l.created_at, u.name AS user_name
        FROM house_check_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.house_id = ? ORDER BY l.id DESC LIMIT 80`, h.id),
      !hasMaintenance(user) ? null : db.first(`SELECT (SELECT COUNT(*) FROM tasks WHERE house_id = ? AND status = 'aberta') AS open_tasks,
        (SELECT COUNT(*) FROM quotes WHERE house_id = ? AND status IN (${OPEN_STAGES.map(() => '?').join(', ')})) AS open_quotes`, h.id, h.id, ...OPEN_STAGES),
    ]);
    return json({ today: todayLisbon(), house: h, log, maintenance });
  });

  // Nova casa a partir dos alojamentos: entra na mesma lista de casas da manutenção, com as mesmas regras
  // (nome único, zona escrita como as que já existem), e já com o número de registo e as notas do alojamento.
  api.post('/api/alojamentos/casas', async ({ db, req, user }) => {
    mustArea(user, 'conformidade');
    const b = await body(req);
    const row = {
      name: houseName(b.name), zone: await zoneInput(db, b.zone), address: houseAddress(b.address),
      al_number: cleanAlNumber(b.al_number), al_notes: str(b.al_notes, 2000),
    };
    const hid = await uniqueHouse(() => db.insert('houses', row));
    await db.batch(houseCreatedLog(db, hid, row.name, user.id));
    return json({ id: hid }, 201);
  });

  // Dados da casa: número de registo AL e notas do alojamento; o nome, a zona e a morada também (são os mesmos na
  // manutenção). O que não vier (por exemplo, de uma página antiga ainda aberta, sem o nome) fica como estava.
  api.put('/api/alojamentos/casas/:id', async ({ db, req, user, params }) => {
    mustArea(user, 'conformidade');
    const h = await houseOr404(db, params.id);
    const b = await body(req);
    const row = { al_number: cleanAlNumber(b.al_number), al_notes: str(b.al_notes, 2000) };
    if ('name' in b) row.name = houseName(b.name);
    if ('zone' in b) row.zone = await zoneInput(db, b.zone);
    if ('address' in b) row.address = houseAddress(b.address);
    const logs = houseEditLogs(db, h, row, user.id);
    if (logs.length) await uniqueHouse(() => db.batch([db.updateStmt('houses', h.id, row), ...logs]));
    return json({ ok: true, house: { ...h, ...row } });
  });

  // «Tudo OK» numa casa (botão no quadro e nos cartões das casas e na ficha).
  api.post('/api/alojamentos/casas/:id/tudo-ok', async ({ db, req, user, params }) => {
    mustArea(user, 'conformidade');
    return json(await markAllOk(db, user, params.id, await body(req)));
  });

  // Verificações para a equipa e a administração da manutenção: casas em uso e o que está na casa.
  api.get('/api/verificacoes', async ({ db }) => {
    const [houses, checks] = await Promise.all([
      db.all('SELECT id, name, zone, address, active FROM houses WHERE active = 1'),
      db.all(`SELECT house_id, item, status, note FROM house_checks WHERE item IN (${marks(TEAM_ITEMS.length)})`, ...TEAM_ITEMS),
    ]);
    return json({ today: todayLisbon(), houses, checks });
  });

  api.put('/api/verificacoes', async ({ db, req, user }) => json(await saveChecks(db, user, await body(req))));
}
