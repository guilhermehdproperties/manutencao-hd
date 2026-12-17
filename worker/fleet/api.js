// Frota (só para quem tem acesso a esta área): painel, veículos, prazos, histórico, ficheiros, lembretes por email, cópia
// e combustível (./fuel.js).
// Vem da antiga aplicação da frota; as rotas ficam em /api/frota/... e as tabelas têm nomes próprios
// (vehicles, vehicle_deadlines, vehicle_history, vehicle_files, email_log).
import * as R from '../../public/js/rules.js';
import { json, body, bad, notFound, HttpError } from '../http.js';
import { mustArea } from '../roles.js';
import { fleetSettings, publicFleetSettings, setSetting, setSettingStmt } from './settings.js';
import { id, num, str, date, vehicleInput, deadlineInput, historyInput } from './validate.js';
import { upcomingReminders, reminderEmail, sampleReminder, runReminders, sendMail, dueRemindersFor, logEmail } from './emails.js';
import { noticeStmts } from '../avisos.js';
import { importFleet, importStatus } from './import.js';
import { registerFuel, vehicleFuel, yearCosts } from './fuel.js';

const nf = new Intl.NumberFormat('pt-PT');
const missing = what => notFound(`${what} não encontrado.`);
const ALLOWED = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf|text\/plain|application\/msword|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))$/;
const MAX_FILE = 20 * 1024 * 1024;

export function registerFleet(main) {
  // As rotas escrevem-se como na antiga aplicação ("/api/vehicles") e ficam em "/api/frota/vehicles", só com acesso à frota.
  // Até os dados da antiga aplicação serem trazidos, a frota daqui só se consulta: nada se cria nem se altera,
  // para a importação a encontrar vazia (o único pedido de escrita aceite é o da própria importação).
  const guard = (fn, write) => async ctx => {
    mustArea(ctx.user, 'frota');
    if (write && !await ctx.db.first(`SELECT 1 AS ok FROM settings WHERE key = 'frota_importada'`)) {
      throw new HttpError(409, 'Primeiro é preciso trazer os dados da antiga aplicação da frota (no Painel da frota).');
    }
    return fn(ctx);
  };
  const at = path => path.replace(/^\/api\//, '/api/frota/');
  const api = Object.fromEntries(['get', 'post', 'put', 'delete'].map(m =>
    [m, (path, fn) => main[m](at(path), guard(fn, m !== 'get' && path !== '/api/import'))]));


  const OPEN = `SELECT d.*, v.plate, v.make, v.model, v.km AS vkm, v.status AS vstatus FROM vehicle_deadlines d
    JOIN vehicles v ON v.id = d.vehicle_id WHERE d.status = 'aberto'`;

  async function vehicleOr404(db, vid) {
    return (await db.getRow('vehicles', vid)) || (() => { throw missing('Veículo'); })();
  }
  async function deadlineOr404(db, did) {
    return (await db.getRow('vehicle_deadlines', did)) || (() => { throw missing('Prazo'); })();
  }
  async function uniquePlate(fn) {
    try { return await fn(); } catch (e) {
      if (/UNIQUE/i.test(e.message) && /plate/.test(e.message)) throw new HttpError(409, 'Já existe um veículo com esta matrícula.');
      throw e;
    }
  }

  /* ---------- painel ---------- */

  api.get('/api/overview', async ({ db, env, ctx, url }) => {
    const today = R.todayLisbon(), year = today.slice(0, 4);
    const s = await fleetSettings(db, env);
    // Endereço público da aplicação, para os botões dos emails.
    if (s.app_url !== url.origin) ctx.waitUntil(setSetting(db, 'app_url', url.origin));
    // Custos do ano: as operações do Histórico e o combustível dos cartões.
    const [vehicles, deadlines, [byCategory, byVehicle], recent, upcoming] = await Promise.all([
      db.all(`SELECT * FROM vehicles ORDER BY status = 'vendido', status = 'inativo', make, model`),
      db.all(OPEN + ' ORDER BY d.due_date'),
      yearCosts(db, year),
      db.all(`SELECT * FROM email_log ORDER BY id DESC LIMIT 5`),
      upcomingReminders(db, s, today, 5),
    ]);
    return json({ today, vehicles, deadlines, costs: { year, byCategory, byVehicle }, emails: { settings: publicFleetSettings(s), recent, upcoming } });
  });

  /* ---------- veículos ---------- */

  api.get('/api/vehicles/:id', async ({ db, params }) => {
    const v = await vehicleOr404(db, id(params.id));
    const today = R.todayLisbon();
    const [deadlines, history, files, fuel] = await Promise.all([
      db.all(`SELECT * FROM vehicle_deadlines WHERE vehicle_id = ? AND status = 'aberto' ORDER BY due_date`, v.id),
      db.all('SELECT * FROM vehicle_history WHERE vehicle_id = ? ORDER BY date DESC, id DESC', v.id),
      db.all('SELECT id, vehicle_id, history_id, kind, name, mime, size, created_at FROM vehicle_files WHERE vehicle_id = ? ORDER BY id DESC', v.id),
      vehicleFuel(db, v.id, today),
    ]);
    return json({ today, vehicle: v, deadlines, history, files, fuel });
  });

  api.post('/api/vehicles', async ({ db, req }) => {
    const b = await body(req);
    const row = vehicleInput(b);
    const auto = b.auto || {};
    const today = R.todayLisbon(), yesterday = R.addDays(today, -1);
    // Valida tudo antes de gravar.
    const seguro = date(auto.seguro_date, 'renovação do seguro');
    const revDate = date(auto.revisao_date, 'próxima revisão');
    const revKm = num(auto.revisao_km, { integer: true, max: 5e6, label: 'km da próxima revisão' });
    const revEveryKm = num(auto.revisao_every_km, { integer: true, max: 1e6, label: 'revisão a cada (km)' });
    const vid = await uniquePlate(() => db.insert('vehicles', { ...row, km_date: today }));
    const dl = extra => db.stmt(`INSERT INTO vehicle_deadlines (vehicle_id, type, due_date, due_km, repeat_months, repeat_km) VALUES (?, ?, ?, ?, ?, ?)`,
      [vid, extra.type, extra.due_date ?? null, extra.due_km ?? null, extra.repeat_months ?? null, extra.repeat_km ?? null]);
    const more = [];
    if (auto.ipo && row.first_registration && R.hasIpoRule(row.category)) {
      const due = R.nextIpo(row.first_registration, row.category, yesterday);
      if (due) more.push(dl({ type: 'ipo', due_date: due }));
    }
    if (auto.iuc && row.first_registration && !R.iucExempt(row.fuel)) more.push(dl({ type: 'iuc', due_date: R.nextIuc(row.first_registration, yesterday), repeat_months: 12 }));
    if (seguro) more.push(dl({ type: 'seguro', due_date: seguro, repeat_months: 12 }));
    if (revDate || revKm !== null) more.push(dl({ type: 'revisao', due_date: revDate, due_km: revKm, repeat_months: num(auto.revisao_months, { integer: true, max: 240 }) ?? 12, repeat_km: revEveryKm }));
    if (row.purchase_date) {
      more.push(db.stmt(`INSERT INTO vehicle_history (vehicle_id, date, category, description, cost, supplier) VALUES (?, ?, 'compra', 'Compra do veículo', ?, ?)`,
        [vid, row.purchase_date, row.purchase_price, row.seller]));
    }
    if (more.length) await db.batch(more);
    return json({ id: vid }, 201);
  });

  api.put('/api/vehicles/:id', async ({ db, req, params }) => {
    const v = await vehicleOr404(db, id(params.id));
    const row = vehicleInput(await body(req));
    if (row.km !== v.km) row.km_date = R.todayLisbon();
    await uniquePlate(() => db.update('vehicles', v.id, { ...row, updated_at: new Date().toISOString() }));
    return json({ ok: true });
  });

  // Atualização rápida dos quilómetros.
  api.post('/api/vehicles/:id/km', async ({ db, req, params }) => {
    const v = await vehicleOr404(db, id(params.id));
    const b = await body(req);
    const km = num(b.km, { integer: true, max: 5e6, label: 'quilómetros' });
    if (km === null) throw bad('Indique os quilómetros.');
    await db.update('vehicles', v.id, { km, km_date: date(b.date, 'data') || R.todayLisbon() });
    return json({ ok: true });
  });

  api.delete('/api/vehicles/:id', async ({ db, env, params }) => {
    const v = await vehicleOr404(db, id(params.id));
    const stored = await db.all('SELECT stored FROM vehicle_files WHERE vehicle_id = ?', v.id);
    // O combustível fica (os cartões passam a não ter carro).
    await db.batch([
      db.stmt('DELETE FROM vehicle_deadlines WHERE vehicle_id = ?', [v.id]),
      db.stmt('DELETE FROM vehicle_files WHERE vehicle_id = ?', [v.id]),
      db.stmt('DELETE FROM vehicle_history WHERE vehicle_id = ?', [v.id]),
      db.stmt('UPDATE fleet_cards SET vehicle_id = NULL WHERE vehicle_id = ?', [v.id]),
      db.stmt('UPDATE fleet_fuel SET vehicle_id = NULL WHERE vehicle_id = ?', [v.id]),
      db.stmt('DELETE FROM vehicles WHERE id = ?', [v.id]),
    ]);
    await Promise.all(stored.map(f => env.FILES.delete(f.stored)));
    return json({ ok: true });
  });

  /* ---------- prazos ---------- */

  api.post('/api/deadlines', async ({ db, req }) => {
    const b = await body(req);
    const v = await vehicleOr404(db, id(b.vehicle_id));
    const did = await db.insert('vehicle_deadlines', { vehicle_id: v.id, ...deadlineInput(b) });
    return json({ id: did }, 201);
  });

  api.put('/api/deadlines/:id', async ({ db, req, params }) => {
    const d = await deadlineOr404(db, id(params.id));
    await db.update('vehicle_deadlines', d.id, deadlineInput(await body(req), d.type));
    return json({ ok: true });
  });

  api.delete('/api/deadlines/:id', async ({ db, params }) => {
    const d = await deadlineOr404(db, id(params.id));
    await db.run('DELETE FROM vehicle_deadlines WHERE id = ?', d.id);
    return json({ ok: true });
  });

  // Próximo prazo sugerido se este for marcado como feito na data e km indicados.
  api.get('/api/deadlines/:id/next', async ({ db, url, params }) => {
    const d = await deadlineOr404(db, id(params.id));
    const v = await db.getRow('vehicles', d.vehicle_id);
    const doneDate = date(url.searchParams.get('date'), 'data') || R.todayLisbon();
    const doneKm = num(url.searchParams.get('km'), { integer: true, max: 5e6 }) ?? v.km;
    return json({ next: R.nextDeadline(d, v, doneDate, doneKm) });
  });

  function doneDescription(d, v, doneDate, doneKm, supplier) {
    switch (d.type) {
      case 'seguro': return `Seguro renovado${supplier || v.insurer ? ` · ${supplier || v.insurer}` : ''}`;
      case 'ipo': return 'Inspeção periódica (IPO) feita';
      case 'iuc': return `IUC ${(d.due_date || doneDate).slice(0, 4)} pago`;
      case 'revisao': return `Revisão aos ${nf.format(doneKm)} km`;
      case 'pneus': return 'Pneus substituídos';
      case 'renting': return 'Fim do contrato de renting / leasing';
      default: return `${d.title || 'Prazo'} feito`;
    }
  }

  api.post('/api/deadlines/:id/done', async ({ db, req, params }) => {
    const d = await deadlineOr404(db, id(params.id));
    if (d.status !== 'aberto') throw bad('Este prazo já foi registado.');
    const v = await db.getRow('vehicles', d.vehicle_id);
    const b = await body(req);
    const doneDate = date(b.date, 'data') || R.todayLisbon();
    const doneKm = num(b.km, { integer: true, max: 5e6, label: 'quilómetros' }) ?? v.km;
    const supplier = str(b.supplier, 120);
    const cost = num(b.cost, { max: 1e7, label: 'custo' });
    let next = null;
    if (b.create_next !== false) {
      const auto = R.nextDeadline(d, v, doneDate, doneKm) || {};
      next = {
        due_date: 'next_due_date' in b ? date(b.next_due_date, 'próxima data') : auto.due_date ?? null,
        due_km: 'next_due_km' in b ? num(b.next_due_km, { integer: true, max: 5e6, label: 'próximo limite de km' }) : auto.due_km ?? null,
      };
      if (!next.due_date && next.due_km === null) next = null;
    }
    const historyId = await db.insert('vehicle_history', {
      vehicle_id: v.id, date: doneDate, category: R.HISTORY_FOR_TYPE[d.type] || 'outro',
      description: str(b.description, 200) || doneDescription(d, v, doneDate, doneKm, supplier),
      cost, km: doneKm, supplier, notes: str(b.notes, 2000), deadline_id: d.id,
    });
    const stmts = [db.updateStmt('vehicle_deadlines', d.id, { status: 'feito', done_date: doneDate, done_km: doneKm, history_id: historyId })];
    if (doneKm > v.km) stmts.push(db.updateStmt('vehicles', v.id, { km: doneKm, km_date: doneDate }));
    if (next) {
      stmts.push(db.stmt(`INSERT INTO vehicle_deadlines (vehicle_id, type, title, due_date, due_km, repeat_months, repeat_km) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [v.id, d.type, d.title, next.due_date, next.due_km, d.repeat_months, d.repeat_km]));
    }
    const results = await db.batch(stmts);
    return json({ history_id: historyId, next_id: next ? results.at(-1).meta.last_row_id : null });
  });


  /* ---------- histórico ---------- */

  api.get('/api/history', async ({ db, url }) => {
    const q = url.searchParams, where = [], args = [];
    if (q.get('vehicle_id')) { where.push('h.vehicle_id = ?'); args.push(id(q.get('vehicle_id'))); }
    if (q.get('category')) { where.push('h.category = ?'); args.push(String(q.get('category'))); }
    if (q.get('year')) { where.push('h.date LIKE ?'); args.push(String(Number(q.get('year'))) + '%'); }
    const rows = await db.all(`SELECT h.*, v.plate, v.make, v.model FROM vehicle_history h JOIN vehicles v ON v.id = h.vehicle_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY h.date DESC, h.id DESC LIMIT 2000`, ...args);
    if (q.get('format') === 'csv') {
      const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['Data', 'Matrícula', 'Veículo', 'Categoria', 'Descrição', 'Quilómetros', 'Fornecedor', 'Custo (€)', 'Notas'].map(cell).join(';')];
      for (const h of rows) {
        lines.push([R.fmtDate(h.date), h.plate, `${h.make} ${h.model}`, R.HISTORY_CATEGORIES[h.category] || h.category, h.description,
          h.km ?? '', h.supplier, h.cost != null ? String(h.cost).replace('.', ',') : '', h.notes].map(cell).join(';'));
      }
      return new Response('﻿' + lines.join('\r\n'), { headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="historico-frota-${R.todayLisbon()}.csv"`,
      } });
    }
    const files = await db.all('SELECT id, history_id, name, mime FROM vehicle_files WHERE history_id IS NOT NULL');
    const byHistory = Map.groupBy(files, f => f.history_id);
    return json({ history: rows.map(h => ({ ...h, files: byHistory.get(h.id) || [] })) });
  });

  api.post('/api/history', async ({ db, req }) => {
    const b = await body(req);
    const v = await db.getRow('vehicles', id(b.vehicle_id));
    if (!v) throw missing('Veículo');
    const row = historyInput(b);
    const hid = await db.insert('vehicle_history', { vehicle_id: v.id, ...row });
    if (row.km !== null && row.km > v.km) await db.update('vehicles', v.id, { km: row.km, km_date: row.date });
    return json({ id: hid }, 201);
  });

  api.put('/api/history/:id', async ({ db, req, params }) => {
    const h = await db.getRow('vehicle_history', id(params.id));
    if (!h) throw missing('Registo');
    await db.update('vehicle_history', h.id, historyInput(await body(req)));
    return json({ ok: true });
  });

  api.delete('/api/history/:id', async ({ db, env, params }) => {
    const h = await db.getRow('vehicle_history', id(params.id));
    if (!h) throw missing('Registo');
    const attached = await db.all('SELECT stored FROM vehicle_files WHERE history_id = ?', h.id);
    await db.batch([
      db.stmt('DELETE FROM vehicle_files WHERE history_id = ?', [h.id]),
      db.stmt('DELETE FROM vehicle_history WHERE id = ?', [h.id]),
    ]);
    await Promise.all(attached.map(f => env.FILES.delete(f.stored)));
    return json({ ok: true });
  });

  /* ---------- fotos e documentos ---------- */

  // Um ficheiro por pedido, enviado tal como está (sem formulário), para gastar pouco processamento.
  api.post('/api/vehicles/:id/files', async ({ db, env, req, url, params }) => {
    const v = await db.getRow('vehicles', id(params.id));
    if (!v) throw missing('Veículo');
    const mime = (req.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED.test(mime)) throw bad('Escolha uma fotografia, um PDF ou um documento do Office.');
    const size = Number(req.headers.get('Content-Length') || 0);
    if (size > MAX_FILE) throw bad('O ficheiro tem mais de 20 MB.');
    const kind = url.searchParams.get('kind') === 'foto' ? 'foto' : 'documento';
    let historyId = null;
    if (url.searchParams.get('history_id')) {
      const h = await db.getRow('vehicle_history', id(url.searchParams.get('history_id')));
      if (!h || h.vehicle_id !== v.id) throw bad('Registo de histórico inválido.');
      historyId = h.id;
    }
    const data = await req.arrayBuffer();
    if (!data.byteLength) throw bad('O ficheiro está vazio.');
    if (data.byteLength > MAX_FILE) throw bad('O ficheiro tem mais de 20 MB.');
    const name = (str(url.searchParams.get('name'), 160) || 'ficheiro').replace(/[\\/\0]/g, '_');
    const stored = `frota:${crypto.randomUUID()}`;
    await env.FILES.put(stored, data);
    const fid = await db.insert('vehicle_files', { vehicle_id: v.id, history_id: historyId, kind, name, mime, size: data.byteLength, stored });
    if (kind === 'foto' && !v.cover_file_id) await db.update('vehicles', v.id, { cover_file_id: fid });
    return json({ id: fid }, 201);
  });

  api.delete('/api/files/:id', async ({ db, env, params }) => {
    const f = await db.getRow('vehicle_files', id(params.id));
    if (!f) throw missing('Ficheiro');
    await db.run('DELETE FROM vehicle_files WHERE id = ?', f.id);
    const next = await db.first(`SELECT id FROM vehicle_files WHERE vehicle_id = ? AND kind = 'foto' ORDER BY id DESC LIMIT 1`, f.vehicle_id);
    await db.run('UPDATE vehicles SET cover_file_id = ? WHERE id = ? AND cover_file_id = ?', next?.id ?? null, f.vehicle_id, f.id);
    await env.FILES.delete(f.stored);
    return json({ ok: true });
  });

  api.put('/api/vehicles/:id/cover', async ({ db, req, params }) => {
    const b = await body(req);
    const f = await db.getRow('vehicle_files', id(b.file_id));
    if (!f || f.vehicle_id !== Number(params.id) || f.kind !== 'foto') throw bad('Fotografia inválida.');
    await db.update('vehicles', f.vehicle_id, { cover_file_id: f.id });
    return json({ ok: true });
  });

  /* ---------- lembretes por email ---------- */

  api.get('/api/settings', async ({ db, env }) => {
    const s = await fleetSettings(db, env);
    return json({
      settings: publicFleetSettings(s),
      from: 'info@hdproperties.pt (através do Make)',
      // Com o veículo de cada lembrete, para a página Avisos abrir a ficha.
      log: await db.all('SELECT l.*, d.vehicle_id FROM email_log l LEFT JOIN vehicle_deadlines d ON d.id = l.deadline_id ORDER BY l.id DESC LIMIT 60'),
    });
  });

  // Só muda o que vier (como nas outras áreas): destinatários, dias de aviso, hora e aviso por quilómetros.
  api.put('/api/settings', async ({ db, env, req }) => {
    const b = await body(req);
    const stmts = noticeStmts(db, 'frota', b);
    if (b.km_threshold != null) stmts.push(setSettingStmt(db, 'frota_km_threshold', num(b.km_threshold, { integer: true, max: 100000, label: 'aviso de km' }) ?? 0));
    if (stmts.length) await db.batch(stmts);
    return json({ settings: publicFleetSettings(await fleetSettings(db, env)) });
  });

  // Email de teste: um lembrete de exemplo, tal como os verdadeiros (num veículo que não existe), com «[Teste]» no assunto.
  api.post('/api/settings/test-email', async ({ db, env, url }) => {
    const s = await fleetSettings(db, env);
    if (!s.make_webhook_url || !s.make_key) throw bad('O envio de email ainda não está configurado.');
    const mail = sampleReminder(s, R.todayLisbon(), s.app_url || url.origin);
    const subject = `[Teste] ${mail.subject}`;
    try {
      await logEmail(db, 'teste', null, s.recipients, subject, await sendMail(s, { to: s.recipients, subject, html: mail.html }));
      return json({ ok: true, status: 'enviado' });
    } catch (e) {
      await logEmail(db, 'teste', null, s.recipients, subject, 'erro', e.message);
      throw bad(`Não foi possível enviar: ${e.message}`);
    }
  });

  api.post('/api/reminders/run', async ({ db, env }) => json(await runReminders(db, env, { force: true })));

  // Pré-visualização do email de um prazo, tal como vai ser enviado.
  api.get('/api/deadlines/:id/email-preview', async ({ db, env, url, params }) => {
    const d = await db.first(`SELECT d.*, v.plate, v.make, v.model, v.km AS vkm, v.team, v.base, v.insurer, v.policy_number
      FROM vehicle_deadlines d JOIN vehicles v ON v.id = d.vehicle_id WHERE d.id = ?`, id(params.id));
    if (!d) throw missing('Prazo');
    const s = await fleetSettings(db, env), today = R.todayLisbon();
    let item, sendOn = null, note = null;
    if (d.due_date && s.days_before.length) {
      const left = R.diffDays(d.due_date, today);
      if (left < 0) note = 'A data deste prazo já passou. Os avisos por email só são enviados antes da data.';
      const shown = left >= 0 && left <= s.days_before[0] ? left : s.days_before[0];
      sendOn = R.addDays(d.due_date, -shown);
      item = { r: d, left: Math.max(shown, 0) };
    } else if (d.due_km !== null) {
      item = { r: d, kmLeft: Math.min(d.due_km - d.vkm, s.km_threshold) };
      note = `Enviado quando faltarem ${new Intl.NumberFormat('pt-PT').format(s.km_threshold)} km ou menos (ao atualizar os quilómetros).`;
    } else throw bad('Este prazo não tem data nem quilómetros.');
    const due = (await dueRemindersFor(db, s, today)).some(x => x.r.id === d.id);
    return json({ to: s.recipients, from: 'info@hdproperties.pt', send_on: sendOn, note, due_today: due, ...reminderEmail(item, s.app_url || url.origin) });
  });

  /* ---------- cópia de segurança ---------- */

  // Todos os dados em JSON; o browser junta-lhes os ficheiros num .zip.
  api.get('/api/export', async ({ db }) => {
    const [vehicles, deadlines, history, files, settings, email_log, fuel_cards, fuel_invoices, fuel] = await Promise.all([
      db.all('SELECT * FROM vehicles'), db.all('SELECT * FROM vehicle_deadlines'), db.all('SELECT * FROM vehicle_history'),
      db.all('SELECT id, vehicle_id, history_id, kind, name, mime, size, created_at FROM vehicle_files'),
      db.all(`SELECT key, value FROM settings WHERE key IN ('frota_recipients', 'frota_days_before', 'frota_send_hour', 'frota_km_threshold')`),
      db.all('SELECT * FROM email_log'),
      db.all('SELECT * FROM fleet_cards'), db.all('SELECT * FROM fleet_fuel_invoices'), db.all('SELECT * FROM fleet_fuel'),
    ]);
    return json({ exported_at: new Date().toISOString(), vehicles, deadlines, history, files, settings, email_log, fuel_cards, fuel_invoices, fuel });
  });

  /* ---------- dados da antiga aplicação da frota ---------- */

  api.get('/api/import', async ({ db, env }) => json(await importStatus(db, env)));
  api.post('/api/import', async ({ db, env, url }) => json(await importFleet(db, env, url.origin)));

  /* ---------- combustível (./fuel.js) ---------- */

  registerFuel(api);
}
