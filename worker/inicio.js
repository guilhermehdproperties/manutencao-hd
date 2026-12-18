// Página inicial (#inicio, para todos): um resumo de cada área a que a pessoa tem acesso, com as mesmas regras das páginas
// de cada área (as tarefas que a pessoa vê, o estado dos prazos da frota, das casas e das consultas, e as contas das Finanças).
// Só vai o resumo das áreas da pessoa; as outras nem se leem.
import { json } from './http.js';
import { hasArea, hasMaintenance } from './roles.js';
import { visibleTasksSql } from './api-tasks.js';
import { financeHome } from './financas/api.js';
import { todayLisbon, addDays } from '../public/js/dates.js';
import { OPEN_STAGES } from '../public/js/stages.js';
import { statusOf, activeVehicle, TYPES } from '../public/js/rules.js';
import { buildHouses, STATE_ORDER, problemText } from '../public/js/alojamentos/regras.js';
import { buildWorkers, compareRows, focusDate } from '../public/js/rh/regras.js';

// Tarefas por fazer até daqui a uma semana (as que a pessoa vê) e orçamentos em curso, por fase.
async function maintenanceHome(db, user, today) {
  const { sql, args } = visibleTasksSql(user, [`t.status = 'aberta'`, 't.due_date <= ?'], [addDays(today, 7)]);
  const [tasks, quotes] = await Promise.all([
    db.all(`${sql} ORDER BY t.due_date, t.due_time IS NULL, t.due_time, t.id LIMIT 500`, ...args),
    db.all(`SELECT status, COUNT(*) AS n FROM quotes WHERE status IN (${OPEN_STAGES.map(() => '?').join(', ')}) GROUP BY status`, ...OPEN_STAGES),
  ]);
  const late = tasks.filter(t => t.due_date < today), now = tasks.filter(t => t.due_date === today);
  return {
    late: late.length, today: now.length, week: tasks.length - late.length - now.length,
    next: [...late, ...now].slice(0, 3).map(t => ({ id: t.id, title: t.title, house: t.house_name, due_date: t.due_date, due_time: t.due_time })),
    quotes: Object.fromEntries(OPEN_STAGES.map(k => [k, quotes.find(q => q.status === k)?.n || 0])),
  };
}

// Prazos dos veículos em uso: vencidos, esta semana e nos próximos 30 dias (como no painel da frota), e os 3 primeiros.
const SEV = { crit: 0, warn: 1, soon: 2 };
async function fleetHome(db, today) {
  const [vehicles, deadlines] = await Promise.all([
    db.all('SELECT id, make, model, plate, km, status FROM vehicles'),
    db.all(`SELECT id, vehicle_id, type, title, due_date, due_km FROM vehicle_deadlines WHERE status = 'aberto'`),
  ]);
  const byId = new Map(vehicles.map(v => [v.id, v]));
  const list = deadlines.filter(d => activeVehicle(byId.get(d.vehicle_id) || {}))
    .map(d => ({ d, v: byId.get(d.vehicle_id), s: statusOf(d, byId.get(d.vehicle_id).km, today) }));
  const count = k => list.filter(x => x.s.key === k).length;
  const next = list.filter(x => x.s.key in SEV)
    .sort((a, b) => SEV[a.s.key] - SEV[b.s.key] || (a.d.due_date || '9').localeCompare(b.d.due_date || '9') || a.s.kmLeft - b.s.kmLeft)
    .slice(0, 3)
    .map(({ d, v, s }) => ({
      vid: v.id, name: `${v.make} ${v.model}`, plate: v.plate, task: d.type === 'outro' && d.title ? d.title : TYPES[d.type],
      key: s.key, due_date: d.due_date, due_km: d.due_km,
    }));
  return { crit: count('crit'), warn: count('warn'), soon: count('soon'), vehicles: vehicles.filter(activeVehicle).length, next };
}

// Casas em uso por estado (urgente, pendente, por verificar, conforme), como no painel da conformidade, e as 3 primeiras
// a tratar (as urgentes, com mais problemas urgentes primeiro), com o primeiro problema.
const HOUSE_RANK = { urgente: 0, pendente: 1 };
async function complianceHome(db, today) {
  const [houses, checks, policies] = await Promise.all([
    db.all('SELECT id, name, active FROM houses'),
    db.all('SELECT house_id, item, status, note FROM house_checks'),
    db.all('SELECT * FROM insurance_policies'),
  ]);
  const list = buildHouses({ today, houses, checks, policies });
  const next = list.filter(x => x.state in HOUSE_RANK)
    .sort((a, b) => HOUSE_RANK[a.state] - HOUSE_RANK[b.state] || b.urgent.length - a.urgent.length || b.pending.length - a.pending.length || a.h.name.localeCompare(b.h.name, 'pt'))
    .slice(0, 3)
    .map(x => {
      const all = [...x.urgent, ...x.pending];
      return { id: x.h.id, name: x.h.name, state: x.state, problem: problemText(all[0]), more: all.length - 1 };
    });
  return { ...Object.fromEntries(STATE_ORDER.map(k => [k, list.filter(x => x.state === k).length])), total: list.length, next };
}

// Trabalhadores por estado da consulta de medicina do trabalho (como no painel dos Recursos Humanos), e as 3 primeiras
// pessoas a tratar (em falta, em atraso, por confirmar e em breve, pela ordem das listas).
const HR_ACT = ['falta', 'atraso', 'confirmar', 'breve'];
async function hrHome(db, today) {
  const [workers, exams] = await Promise.all([
    db.all('SELECT * FROM hr_workers'),
    db.all('SELECT id, worker_id, date, kind, status, time, place, notes, next_due, created_at FROM hr_exams'),
  ]);
  const list = buildWorkers(workers, exams, today);
  const count = k => list.filter(r => r.state === k).length;
  const next = list.filter(r => HR_ACT.includes(r.state)).sort(compareRows).slice(0, 3)
    .map(r => ({ id: r.w.id, name: r.w.name, state: r.state, date: focusDate(r) || null }));
  return {
    urgent: count('falta') + count('atraso'), confirmar: count('confirmar'), breve: count('breve'), marcada: count('marcada'),
    active: list.filter(r => r.state !== 'saiu').length, next,
  };
}

export function registerHome(api) {
  api.get('/api/inicio', async ({ db, env, user }) => {
    const today = todayLisbon();
    const parts = [
      ['manutencao', hasMaintenance(user), () => maintenanceHome(db, user, today)],
      ['frota', hasArea(user, 'frota'), () => fleetHome(db, today)],
      ['conformidade', hasArea(user, 'conformidade'), () => complianceHome(db, today)],
      ['rh', hasArea(user, 'rh'), () => hrHome(db, today)],
      ['financas', hasArea(user, 'financas'), () => financeHome(db, env, today)],
    ].filter(([, ok]) => ok);
    const done = await Promise.all(parts.map(([, , fn]) => fn()));
    return json({ today, ...Object.fromEntries(parts.map(([k], i) => [k, done[i]])) });
  });
}
