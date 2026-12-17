// Páginas: calendário, tarefas, Alojamentos (todas as casas) e a página de cada casa na manutenção, pessoas e acessos,
// relatório e conta. Os orçamentos estão em views-quotes.js.
import { html, icon, avatar, firstName, plural, fmtDate, timeOf, dateOfIso, highlight, modalHead } from './core.js';
import { monthWeeks, monthOf, monthTitle, longDate, dayLabel, diffDays, addDays, WEEK_HEAD } from './dates.js';
import { quoteCard, byStageOrder } from './views-quotes.js';
import { OPEN_STAGES } from './stages.js';
import { filterHouses, filterActive, zonesOf, cleanZone, NO_ZONE } from './houses.js';
import { checkRows } from './alojamentos/marcar.js';
import { TEAM_ITEMS } from './alojamentos/regras.js';
import { AREAS, editsHouses } from './areas.js';

export const COLOR_NAMES = { azul: 'Azul', laranja: 'Laranja', roxo: 'Roxo', turquesa: 'Turquesa', rosa: 'Rosa', castanho: 'Castanho', amarelo: 'Amarelo', cinzento: 'Cinzento' };

const isDone = t => t.status === 'feita';
const person = t => ({ name: t.assignee_name, color: t.assignee_color });
export const forAll = t => t.assignee_id == null;

// Para quem é a tarefa: a pessoa (com a sua cor) ou "Todos".
export const whoTag = (t, size = 'xs') => forAll(t)
  ? html`<span class="who all">${icon('users', 'ico sm')}Todos</span>`
  : html`<span class="who">${avatar(person(t), size)}${firstName(t.assignee_name)}</span>`;

/* ---------- peças comuns ---------- */

export function doneWhen(t, today) {
  if (!t.done_at) return '';
  const d = dateOfIso(t.done_at);
  return `${d === today ? 'hoje' : d === addDays(today, -1) ? 'ontem' : `a ${fmtDate(d).slice(0, 5)}`} às ${timeOf(t.done_at)}`;
}

export function taskRow(t, s, { showDate = false, showHouse = true } = {}) {
  const today = s.me.today, done = isDone(t);
  const late = !done && t.due_date < today;
  const meta = [
    s.isAdmin || forAll(t) ? whoTag(t) : null,
    showHouse && t.house_name ? html`<span>${t.house_name}</span>` : null,
    showDate || late ? html`<span>${dayLabel(t.due_date, today)}</span>` : null,
    t.due_time ? html`<span>às ${t.due_time}</span>` : null,
    late ? html`<span class="t-late">Atrasada há ${plural(diffDays(today, t.due_date), 'dia', 'dias')}</span>` : null,
    done ? html`<span>Feita${t.done_by_name ? ` por ${firstName(t.done_by_name)}` : ''} ${doneWhen(t, today)}</span>` : null,
  ].filter(Boolean);
  return html`<article class="task ${done ? 'done' : 'open'}${s.flash === t.id ? ' new' : ''}" data-task="${t.id}">
    <button class="t-main" type="button" data-action="open-task" data-id="${t.id}">
      <span class="t-title">${done ? icon('check-circle', 'ico sm') : ''}${t.title}</span>
      ${meta.length ? html`<span class="t-meta">${meta}</span>` : ''}
    </button>
    <div class="t-act">${done
      ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="reopen" data-id="${t.id}" aria-label="Reabrir: ${t.title}">${icon('undo', 'ico sm')}Reabrir</button>`
      : html`<button class="btn btn-ok btn-sm" type="button" data-action="done" data-id="${t.id}" aria-label="Concluir: ${t.title}">${icon('check', 'ico sm')}Concluir</button>`}</div>
  </article>`;
}

function personFilter(s) {
  if (!s.isAdmin) return '';
  const people = s.me.users.filter(u => u.active && u.maintenance !== false);
  if (people.length < 2) return '';
  return html`<div class="chips" role="group" aria-label="Mostrar tarefas de" style="margin-bottom:16px">
    <button class="chip" type="button" data-action="person" data-id="" aria-pressed="${!s.person}">Todas</button>
    ${people.map(u => html`<button class="chip" type="button" data-action="person" data-id="${u.id}" aria-pressed="${s.person === u.id}">${avatar(u)}${firstName(u.name)}</button>`)}
    <button class="chip" type="button" data-action="person" data-id="todos" aria-pressed="${s.person === 'todos'}">${icon('users', 'ico sm')}Para todos</button>
  </div>`;
}

// Convite para ativar as notificações (no calendário), enquanto não estiverem ativas neste aparelho.
function pushNotice(s) {
  const p = s.push;
  if (!p || p.dismissed || p.state === 'on' || p.state === 'unsupported') return '';
  if (p.state === 'needs-install') return html`<div class="notice info">${icon('phone')}<div><b>Receba as tarefas no telemóvel</b><p>No iPhone, primeiro adicione a aplicação ao ecrã principal e abra-a pelo ícone.</p></div>
    <div class="n-act"><a class="btn btn-primary btn-sm" href="#conta">Ver como</a><button class="btn btn-ghost btn-sm" type="button" data-action="dismiss-push">Agora não</button></div></div>`;
  if (p.state === 'denied') return '';
  return html`<div class="notice info">${icon('bell')}<div><b>Ative as notificações neste aparelho</b><p>Recebe um aviso quando lhe atribuem ou mudam uma tarefa e às 8h do dia de cada tarefa.</p></div>
    <div class="n-act"><button class="btn btn-primary btn-sm" type="button" data-action="push-on">Ativar</button><button class="btn btn-ghost btn-sm" type="button" data-action="dismiss-push">Agora não</button></div></div>`;
}

/* ---------- calendário ---------- */

function dayCell(d, tasks, s) {
  const cls = ['cal-day', monthOf(d) !== s.month && 'out', d === s.me.today && 'today', d === s.selected && 'sel'].filter(Boolean).join(' ');
  const open = tasks.filter(t => !isDone(t)).length;
  const label = `${longDate(d)}: ${tasks.length ? `${plural(tasks.length, 'tarefa', 'tarefas')}, ${open} por fazer` : 'sem tarefas'}`;
  return html`<button class="${cls}" type="button" data-action="pick-day" data-day="${d}" aria-label="${label}" aria-pressed="${d === s.selected}">
    <span class="d-num">${Number(d.slice(8))}</span>
    ${tasks.slice(0, 3).map(t => html`<span class="tchip ${isDone(t) ? 'done' : 'open'}">${forAll(t) ? icon('users', 'ico xs') : s.isAdmin ? avatar(person(t), 'xs') : ''}<span>${t.title}</span></span>`)}
    ${tasks.length > 3 ? html`<span class="more">+${tasks.length - 3}</span>` : ''}
    ${tasks.length ? html`<span class="dots">${tasks.slice(0, 6).map(t => html`<i class="dot ${isDone(t) ? 'done' : 'open'}"></i>`)}</span>` : ''}
  </button>`;
}

export function renderCalendar(s) {
  const byDay = Map.groupBy(s.monthTasks, t => t.due_date);
  const inMonth = s.monthTasks.filter(t => monthOf(t.due_date) === s.month);
  const open = inMonth.filter(t => !isDone(t)).length;
  const dayTasks = byDay.get(s.selected) || [];
  const dayOpen = dayTasks.filter(t => !isDone(t)).length;
  return html`${pushNotice(s)}
  <div class="page-head">
    <div><span class="pill">Calendário de tarefas</span><h1>${monthTitle(s.month)}</h1>
      <p class="sub">${inMonth.length ? `${plural(inMonth.length, 'tarefa', 'tarefas')} este mês · ${open} por fazer` : 'Sem tarefas este mês.'}</p></div>
    <div class="cal-bar">
      <button class="icon-btn" type="button" data-action="month" data-step="-1" aria-label="Mês anterior">${icon('chevron-left')}</button>
      <button class="btn btn-ghost btn-sm" type="button" data-action="month" data-step="0">Hoje</button>
      <button class="icon-btn" type="button" data-action="month" data-step="1" aria-label="Mês seguinte">${icon('chevron-right')}</button>
    </div>
  </div>
  ${personFilter(s)}
  <div class="cal-layout">
    <section class="card cal" aria-label="Calendário de ${monthTitle(s.month)}">
      <div class="cal-week" aria-hidden="true">${WEEK_HEAD.map(d => html`<span>${d}</span>`)}</div>
      <div class="cal-grid">${monthWeeks(s.month).flat().map(d => dayCell(d, byDay.get(d) || [], s))}</div>
      <div class="cal-legend"><span><i class="dot open"></i>Por fazer</span><span><i class="dot done"></i>Feita</span></div>
    </section>
    <section class="card day-panel" aria-live="polite">
      <div class="card-h"><h2>${s.selected === s.me.today ? 'Hoje, ' : ''}${longDate(s.selected)}</h2>
        <span class="meta">${dayTasks.length ? `${plural(dayTasks.length, 'tarefa', 'tarefas')} · ${dayOpen} por fazer` : ''}</span></div>
      ${dayTasks.length
        ? html`<div class="tasks">${dayTasks.map(t => taskRow(t, s))}</div>`
        : html`<div class="empty"><p>Sem tarefas neste dia.</p><button class="btn btn-ghost btn-sm" type="button" data-action="new-task" data-date="${s.selected}">${icon('plus', 'ico sm')}Nova tarefa neste dia</button></div>`}
    </section>
  </div>`;
}

/* ---------- lista de tarefas ---------- */

export function renderTasks(s) {
  const today = s.me.today, tomorrow = addDays(today, 1);
  const open = s.list.filter(t => !isDone(t));
  const done = s.list.filter(isDone).sort((a, b) => b.done_at.localeCompare(a.done_at));
  const late = open.filter(t => t.due_date < today);
  const groups = [
    ['Atrasadas', late, 'crit', true],
    ['Hoje', open.filter(t => t.due_date === today), '', false],
    ['Amanhã', open.filter(t => t.due_date === tomorrow), '', false],
    ['Próximos dias', open.filter(t => t.due_date > tomorrow), '', true],
  ].filter(([, list]) => list.length);
  const who = s.isAdmin && typeof s.person === 'number' ? s.me.users.find(u => u.id === s.person) : null;
  const title = !s.isAdmin ? 'As minhas tarefas' : s.person === 'todos' ? 'Tarefas para todos' : who ? `Tarefas de ${firstName(who.name)}` : 'Tarefas da equipa';
  return html`<div class="page-head">
    <div><span class="pill">Tarefas</span><h1>${title}</h1>
      <p class="sub">${open.length ? `${open.length} por fazer${late.length ? ` · ${late.length} ${late.length === 1 ? 'atrasada' : 'atrasadas'}` : ''}` : 'Está tudo feito.'}${s.isAdmin ? '' : ' Inclui as tarefas para todos.'}</p></div>
    ${s.isAdmin ? html`<div class="actions"><a class="btn btn-ghost" href="#relatorio">${icon('chart')}Relatório mensal</a></div>` : ''}
  </div>
  ${personFilter(s)}
  <section class="card">
    ${groups.length ? groups.map(([label, list, cls, showDate]) => html`<div class="group-h ${cls}">${label} <span class="n">${list.length}</span></div>
      <div class="tasks">${list.map(t => taskRow(t, s, { showDate }))}</div>`)
      : html`<div class="empty"><p>Não há tarefas por fazer.</p><button class="btn btn-primary btn-sm" type="button" data-action="new-task">${icon('plus', 'ico sm')}Nova tarefa</button></div>`}
  </section>
  ${done.length ? html`<div class="section-title"><h2>Concluídas nos últimos 14 dias</h2><span class="meta">${done.length}</span></div>
    <section class="card"><div class="tasks">${done.map(t => taskRow(t, s, { showDate: true }))}</div></section>` : ''}`;
}

/* ---------- Alojamentos: todas as casas (fora das áreas; quadro no computador, cartões no telemóvel) ---------- */

// Botões de cada casa, só os das partes a que a pessoa tem acesso: a ficha (conformidade), a página da casa na manutenção,
// o seguro (a apólice em uso ou, sem ela, registar uma) e editar (com Arquivar e Reativar).
function houseButtons(s, h) {
  const lodging = s.areas.has('conformidade');
  return html`${lodging ? html`<a class="btn btn-ghost btn-sm" href="#alojamentos/casa-${h.id}">${icon('check-circle', 'ico sm')}Ficha</a>` : ''}
    ${s.areas.has('manutencao') ? html`<a class="btn btn-ghost btn-sm" href="#casa-${h.id}">${icon('wrench', 'ico sm')}Manutenção</a>` : ''}
    ${!lodging ? '' : h.policy_id ? html`<a class="btn btn-ghost btn-sm" href="#alojamentos/apolice-${h.policy_id}">${icon('shield', 'ico sm')}Seguro</a>`
      : h.active ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="i-new" data-house="${h.id}">${icon('shield', 'ico sm')}Registar seguro</button>` : ''}
    ${editsHouses(s) ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="edit-house" data-id="${h.id}" aria-label="Editar ${h.name}">${icon('pencil', 'ico sm')}Editar</button>` : ''}`;
}

function houseRow(s, h, q) {
  const zone = cleanZone(h.zone);
  return html`<article class="hrow${h.active ? '' : ' archived'}${s.flashHouse === h.id ? ' new' : ''}" data-house-row="${h.id}">
    <div class="hr-main"><h3>${highlight(h.name, q)}</h3>
      ${h.address ? html`<span class="hr-addr">${highlight(h.address, q)}</span>` : ''}
      ${h.notes ? html`<p class="hr-notes" title="${h.notes}">${h.notes}</p>` : ''}
      <span class="hr-tags">${h.open_tasks ? html`<span class="st open">${plural(h.open_tasks, 'tarefa por fazer', 'tarefas por fazer')}</span>` : ''}${h.open_quotes ? html`<span class="st brand">${plural(h.open_quotes, 'orçamento em curso', 'orçamentos em curso')}</span>` : ''}${h.active ? '' : html`<span class="st mute">Arquivada</span>`}</span></div>
    <div class="hr-zone${zone ? '' : ' none'}">${zone ? html`${icon('pin', 'ico xs')}${highlight(zone, q)}` : 'Sem zona'}</div>
    <div class="hr-al${h.al_number ? '' : ' none'}">${h.al_number ? html`<span class="hr-lbl">Nº de registo</span>${highlight(h.al_number, q)}` : 'Sem número'}</div>
    <div class="hr-acts">${houseButtons(s, h)}</div>
  </article>`;
}

export function houseCards(s) {
  const f = s.houseFilter;
  if (!s.houses.length) {
    return html`<div class="empty-big">${icon('home')}<h2>Ainda não há casas</h2>${editsHouses(s)
      ? html`<p>Acrescente as casas para as usar nas tarefas, nos orçamentos, na conformidade e nos seguros.</p><button class="btn btn-primary" type="button" data-action="new-house">${icon('plus')}Nova casa</button>`
      : html`<p>As casas são acrescentadas pela administração da manutenção ou por quem trata da conformidade.</p>`}</div>`;
  }
  const list = filterHouses(s.houses, f);
  const total = s.houses.filter(h => (f.archived ? !h.active : h.active)).length;
  if (!list.length) {
    return html`<div class="empty-big"><p>${f.archived && !total ? 'Não há casas arquivadas.' : 'Nenhuma casa corresponde à pesquisa e aos filtros.'}</p>
      ${filterActive(f) ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="house-clear">Limpar filtros</button>` : ''}</div>`;
  }
  return html`${filterActive(f) ? html`<p class="result-count">${list.length === total ? `${plural(total, 'casa', 'casas')}` : `${list.length} de ${plural(total, 'casa', 'casas')}`}
      <button class="link" type="button" data-action="house-clear">Limpar filtros</button></p>` : ''}
    <div class="hlist"><div class="hrow hr-head" aria-hidden="true"><span>Casa</span><span>Zona</span><span>Nº de registo</span><span></span></div>
      ${list.map(h => houseRow(s, h, f.q))}</div>`;
}

// Botões de filtro: com tarefas por fazer e com orçamentos em curso (para quem tem a manutenção) e, se houver, arquivadas.
export function houseChips(s) {
  const f = s.houseFilter;
  const archived = s.houses.filter(h => !h.active).length;
  return html`${s.areas.has('manutencao') ? html`<button class="chip" type="button" data-action="house-chip" data-key="tasks" aria-pressed="${f.tasks}">${icon('list', 'ico sm')}Com tarefas por fazer</button>
    <button class="chip" type="button" data-action="house-chip" data-key="quotes" aria-pressed="${f.quotes}">${icon('file', 'ico sm')}Com orçamentos em curso</button>` : ''}
    ${archived ? html`<button class="chip" type="button" data-action="house-chip" data-key="archived" aria-pressed="${f.archived}">${icon('archive', 'ico sm')}Arquivadas (${archived})</button>` : ''}`;
}

export function renderHouses(s) {
  const f = s.houseFilter;
  const active = s.houses.filter(h => h.active);
  // Sem casas arquivadas (por exemplo, depois de reativar a última), volta-se às casas em uso.
  if (f.archived && active.length === s.houses.length) f.archived = false;
  const zones = zonesOf(active);
  const noZone = active.filter(h => !cleanZone(h.zone)).length;
  // Uma zona escolhida que deixou de existir (por exemplo, depois de mudar a zona da única casa) volta a "Todas".
  if (f.zone && f.zone !== NO_ZONE && !zones.some(z => z.zone === f.zone)) f.zone = '';
  const sub = active.length ? [plural(active.length, 'casa', 'casas'), zones.length ? plural(zones.length, 'zona', 'zonas') : null].filter(Boolean).join(' · ') : '';
  return html`<div class="page-head">
    <div><span class="pill">Todas as casas</span><h1>Alojamentos</h1><p class="sub">${sub}</p></div>
    ${editsHouses(s) ? html`<div class="actions"><button class="btn btn-primary" type="button" data-action="new-house">${icon('plus')}Nova casa</button></div>` : ''}
  </div>
  ${s.houses.length ? html`<div class="toolbar">
    <label class="search">${icon('search')}<input id="houseSearch" type="search" value="${f.q}" placeholder="Pesquisar por nome, morada, zona ou número" aria-label="Pesquisar casas" autocomplete="off"></label>
    <select class="inline" id="houseZone" aria-label="Zona"><option value="">Todas as zonas</option>
      ${zones.map(z => html`<option value="${z.zone}"${f.zone === z.zone ? ' selected' : ''}>${z.zone} (${z.n})</option>`)}
      ${noZone ? html`<option value="${NO_ZONE}"${f.zone === NO_ZONE ? ' selected' : ''}>Sem zona (${noZone})</option>` : ''}</select>
    <div class="chips" id="houseChips" role="group" aria-label="Mostrar">${houseChips(s)}</div>
  </div>` : ''}
  <div id="houseResults">${houseCards(s)}</div>`;
}

// Página da casa na manutenção: orçamentos, tarefas e o que está na casa.
export function renderHouse(s) {
  const { house: h, tasks, quotes } = s.house;
  const open = tasks.filter(t => !isDone(t));
  return html`<a class="back" href="#casas">${icon('arrow-left', 'ico sm')}Alojamentos</a>
  <div class="page-head" style="margin-top:12px">
    <div><span class="pill">Casa</span><h1>${h.name}</h1>${h.zone || h.address || h.notes ? html`<p class="sub">${[cleanZone(h.zone), h.address, h.notes].filter(Boolean).join(' · ')}</p>` : ''}
      ${h.active ? '' : html`<p class="sub"><span class="st mute">Arquivada</span></p>`}</div>
    <div class="actions">
      <button class="btn btn-ghost" type="button" data-action="new-quote" data-house="${h.id}">${icon('file')}Novo orçamento</button>
      <button class="btn btn-ghost" type="button" data-action="new-task" data-house="${h.id}">${icon('plus')}Nova tarefa</button>
      ${editsHouses(s) ? html`<button class="btn btn-ghost" type="button" data-action="edit-house" data-id="${h.id}">${icon('pencil')}Editar</button>` : ''}
    </div>
  </div>
  <div class="two">
    <section class="card"><div class="card-h"><h2>Orçamentos</h2><span class="meta">${quotes.filter(q => OPEN_STAGES.includes(q.status)).length} em curso · ${quotes.length} no total</span></div>
      ${quotes.length ? html`<div class="q-cards in-card one">${byStageOrder(quotes).map(q => quoteCard(q, s, { house: false }))}</div>` : html`<div class="empty"><p>Sem orçamentos desta casa.</p></div>`}</section>
    <section class="card"><div class="card-h"><h2>Tarefas</h2><span class="meta">${open.length} por fazer</span></div>
      ${tasks.length ? html`<div class="tasks">${[...open.sort((a, b) => a.due_date.localeCompare(b.due_date)), ...tasks.filter(isDone)].map(t => taskRow(t, s, { showDate: true, showHouse: false }))}</div>` : html`<div class="empty"><p>Sem tarefas desta casa.</p></div>`}</section>
  </div>
  ${h.active ? houseChecksCard(s, h) : ''}`;
}

// O que tem de estar na casa (extintor, manta, sinais…): toda a gente vê e marca. Quem tem a área Conformidade e seguros abre a ficha da casa nessa área.
function houseChecksCard(s, h) {
  const checks = new Map((s.house.checks || []).map(c => [c.item, c]));
  const done = TEAM_ITEMS.filter(k => checks.get(k)?.status).length;
  return html`<section class="card v-house" style="margin-top:16px">
    <div class="card-h"><h2>Verificações</h2>${s.areas.has('conformidade')
      ? html`<a class="link" href="#alojamentos/casa-${h.id}">Ficha do alojamento${icon('arrow-right', 'ico sm')}</a>`
      : html`<span class="meta">${done} de ${TEAM_ITEMS.length} verificados</span>`}</div>
    ${checkRows(h, checks, TEAM_ITEMS)}
  </section>`;
}

/* ---------- pessoas (administração) ---------- */

// Acessos de uma pessoa, em palavras: a manutenção (administração ou equipa), as outras áreas e a gestão das pessoas.
export const accessNames = u => [
  u.role === 'admin' ? 'Administração da manutenção' : u.maintenance ? 'Equipa da manutenção' : null,
  ...OTHER_AREAS.filter(a => u.areas?.includes(a)).map(a => AREAS[a].label),
  u.people ? 'Gere as pessoas' : null,
].filter(Boolean);
const OTHER_AREAS = Object.keys(AREAS).filter(a => a !== 'manutencao');

// Quadro dos acessos: uma linha por pessoa e uma coluna por área (no telemóvel, um cartão por pessoa).
export function renderPeople(s) {
  const status = u => !u.active ? html`<span class="st mute">Conta desativada</span>`
    : !u.has_password ? html`<span class="st warn">${u.invite_pending ? 'Convite por aceitar' : 'Convite expirado'}</span>`
    : html`<span class="st done">Conta ativa</span>`;
  const yes = text => html`<span class="acc yes">${icon('check', 'ico sm')}${text ? html`<span>${text}</span>` : html`<span class="sr-only">Sim</span>`}</span>`;
  const no = html`<span class="acc no"><span aria-hidden="true">—</span><span class="sr-only">Não</span></span>`;
  const maintenance = u => u.role === 'admin' ? yes('Administração') : u.maintenance ? yes('Equipa') : no;
  const managers = s.people.filter(u => u.active && u.people).length;
  return html`<div class="page-head">
    <div><span class="pill">Pessoas</span><h1>Pessoas e acessos</h1><p class="sub">Cada pessoa entra com o seu nome de utilizador e a sua palavra-passe, e só vê as áreas que tiver aqui.</p></div>
    <div class="actions"><button class="btn btn-primary" type="button" data-action="new-person">${icon('plus')}Nova pessoa</button></div>
  </div>
  <section class="card"><div class="acc-wrap"><table class="acc-table">
    <thead><tr><th scope="col">Pessoa</th><th scope="col">Manutenção</th>${OTHER_AREAS.map(a => html`<th scope="col">${AREAS[a].label}</th>`)}<th scope="col">Gere as pessoas</th><th scope="col"><span class="sr-only">Ações</span></th></tr></thead>
    <tbody>${s.people.map(u => html`<tr class="${u.active ? '' : 'off'}">
      <th scope="row"><div class="acc-who">${avatar(u, 'lg')}<div>
        <div class="p-name">${u.name}${status(u)}</div>
        <div class="p-sub"><span>utilizador <code>${u.username}</code></span>
          <span>${u.devices ? plural(u.devices, 'aparelho com notificações', 'aparelhos com notificações') : 'sem notificações'}</span>
          ${u.maintenance && u.open_tasks ? html`<span>${plural(u.open_tasks, 'tarefa por fazer', 'tarefas por fazer')}</span>` : ''}
          ${u.last_login ? html`<span>última entrada a ${fmtDate(u.last_login.slice(0, 10))}</span>` : ''}</div></div></div></th>
      <td data-label="Manutenção">${maintenance(u)}</td>
      ${OTHER_AREAS.map(a => html`<td data-label="${AREAS[a].label}">${u.areas.includes(a) ? yes() : no}</td>`)}
      <td data-label="Gere as pessoas">${u.people ? yes() : no}</td>
      <td class="acc-act">
        ${u.active ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="invite" data-id="${u.id}">${icon('send', 'ico sm')}${u.has_password ? 'Nova palavra-passe' : 'Enviar link'}</button>` : ''}
        <button class="btn btn-ghost btn-sm" type="button" data-action="edit-person" data-id="${u.id}">${icon('pencil', 'ico sm')}Editar</button></td>
    </tr>`)}</tbody></table></div>
    <p class="acc-note">${managers === 1 ? 'Só uma pessoa gere as pessoas e os acessos.' : `${managers} pessoas gerem as pessoas e os acessos.`} As mudanças contam logo: quem perde uma área deixa de a ver no próximo pedido.</p>
  </section>`;
}

/* ---------- relatório mensal (administração) ---------- */

const STATE_LABEL = { a_tempo: ['Feita a tempo', 'done'], atrasada: ['Feita com atraso', 'warn'], nao_feita: ['Não feita', 'open'], por_fazer: ['Por fazer', 'mute'] };

function counts(r) {
  return html`<div class="r-counts">
    <span class="rc done"><b>${r.a_tempo}</b>feitas a tempo</span>
    <span class="rc warn"><b>${r.atrasada}</b>com atraso</span>
    <span class="rc open"><b>${r.nao_feita}</b>não feitas</span>
    <span class="rc mute"><b>${r.por_fazer}</b>por fazer</span>
    <span class="rc mute"><b>${r.adiamentos}</b>${r.adiamentos === 1 ? 'adiamento' : 'adiamentos'}</span>
  </div>`;
}

function reportTask(t) {
  const [label, cls] = STATE_LABEL[t.state];
  const extra = [
    t.house_name,
    t.for_all ? 'para todos' : null,
    t.done_at ? `feita a ${fmtDate(dateOfIso(t.done_at))}${t.done_by_name && t.for_all ? ` por ${firstName(t.done_by_name)}` : ''}` : null,
    t.postponed ? `adiada ${t.postponed === 1 ? '1 vez' : `${t.postponed} vezes`}` : null,
  ].filter(Boolean);
  return html`<li><span class="r-date num">${fmtDate(t.due_date).slice(0, 5)}</span>
    <button class="r-title" type="button" data-action="open-report-task" data-id="${t.id}"><b>${t.title}</b>${extra.length ? html`<small>${extra.join(' · ')}</small>` : ''}</button>
    <span class="st ${cls}">${label}</span></li>`;
}

export function renderReport(s) {
  const r = s.report;
  const done = r.total.a_tempo + r.total.atrasada, all = done + r.total.nao_feita + r.total.por_fazer;
  return html`<div class="page-head">
    <div><span class="pill">Relatório mensal</span><h1>${monthTitle(r.month)}</h1>
      <p class="sub">${all ? `${plural(done, 'tarefa feita', 'tarefas feitas')} de ${all} · ${r.total.nao_feita} não ${r.total.nao_feita === 1 ? 'feita' : 'feitas'}${r.closed ? '' : ' · o mês ainda não terminou'}` : 'Sem tarefas marcadas para este mês.'}</p></div>
    <div class="cal-bar no-print">
      <button class="icon-btn" type="button" data-action="report-month" data-step="-1" aria-label="Mês anterior">${icon('chevron-left')}</button>
      <button class="btn btn-ghost btn-sm" type="button" data-action="report-month" data-step="0">Este mês</button>
      <button class="icon-btn" type="button" data-action="report-month" data-step="1" aria-label="Mês seguinte">${icon('chevron-right')}</button>
    </div>
  </div>
  <div class="toolbar no-print">
    <a class="btn btn-primary" href="/api/report?month=${r.month}&format=csv" download="relatorio-tarefas-${r.month}.csv">${icon('download')}Descarregar (Excel)</a>
    <button class="btn btn-ghost" type="button" data-action="report-print">${icon('printer')}Imprimir ou guardar PDF</button>
  </div>
  <p class="big-note" style="margin-bottom:16px">As tarefas de cada pessoa contam para ela. As tarefas para todos contam para quem as fez. "Não feita" é uma tarefa cuja data já passou sem estar concluída.</p>
  <div class="stack">
    ${r.people.map(p => html`<section class="card report-person">
      <div class="card-h"><h2 class="r-name">${p.person.id == null ? html`<span class="who all">${icon('users', 'ico sm')}</span>` : avatar(p.person)}${p.person.name}</h2>
        <span class="meta">${plural(p.tasks.length, 'tarefa', 'tarefas')}</span></div>
      <div class="card-b">${counts(p)}
        ${p.tasks.length ? html`<ul class="r-tasks">${p.tasks.map(reportTask)}</ul>` : html`<p class="big-note">Sem tarefas neste mês.</p>`}</div>
    </section>`)}
  </div>`;
}

/* ---------- conta ---------- */

// Instalar a aplicação. No Chrome e no Edge (computador e Android), o botão "Instalar aplicação" está sempre lá:
// quando o browser já oferece a instalação, instala com um clique; senão, abre os passos (installGuide).
// No iPhone, a Apple só deixa instalar pelo Safari (Partilhar → Adicionar ao ecrã principal); nos outros casos, mostram-se os passos.
const ONE_CLICK = p => (p.desktop ? ['chrome', 'edge'] : p.android ? ['chrome', 'edge', 'opera'] : []).includes(p.browser);
const appWhere = p => (p.system === 'Windows' ? 'no menu Iniciar ou no ambiente de trabalho' : p.system === 'Mac' ? 'no Launchpad ou na pasta Aplicações' : 'na lista das aplicações');
const pinTip = p => (p.system === 'Windows' ? html`<p class="hint">Para a ter sempre à mão: com a aplicação aberta, clique com o botão direito no ícone dela na barra de tarefas e escolha <b>Afixar na barra de tarefas</b>.</p>`
  : p.system === 'Mac' ? html`<p class="hint">Para a ter sempre à mão: com a aplicação aberta, clique com o botão direito no ícone dela na Dock e escolha <b>Opções</b> → <b>Manter na Dock</b>.</p>` : '');

function installCard(p) {
  const copy = html`<button class="btn btn-ghost btn-sm" type="button" data-action="copy-link">${icon('copy', 'ico sm')}Copiar o endereço</button>`;
  const opened = html`<li>Abra a aplicação pelo ícone novo, <b>Gestão HD</b>.</li>`;
  const here = p.desktop ? 'neste computador' : 'neste aparelho';
  let body;
  if (p.standalone) body = html`<div class="notice ok" style="margin:0">${icon('check-circle')}<div><b>Já está instalada ${here}</b><p>Abra-a sempre pelo ícone ${p.desktop ? html`<b>Gestão HD</b>` : 'no ecrã principal'}.</p></div></div>${p.desktop ? pinTip(p) : ''}`;
  else if (p.installed) body = html`<div class="notice ok" style="margin:0">${icon('check-circle')}<div><b>Já está instalada ${here}</b><p>Está a abri-la no browser. Use antes o ícone <b>Gestão HD</b>, ${p.desktop ? appWhere(p) : 'no ecrã principal (ou na lista das aplicações)'}.</p></div></div>`;
  else if (p.canInstall || ONE_CLICK(p)) body = html`<p class="big-note">${p.desktop ? 'Fica com um ícone no computador e abre numa janela própria, como um programa normal.' : 'Fica com um ícone no ecrã principal e abre como uma aplicação normal.'}</p>
    <div><button class="btn btn-primary" type="button" data-action="install">${icon(p.desktop ? 'download' : 'phone')}Instalar aplicação</button></div>`;
  else if (p.browser === 'app') body = html`<p class="big-note">Esta página está aberta dentro de outra aplicação (por exemplo, o Facebook, o Instagram ou a aplicação da Google), onde não é possível instalar.</p>
    <ol class="steps"><li>Copie o endereço: ${copy}</li><li>Abra o <b>${p.ios ? 'Safari' : 'Chrome'}</b>, cole o endereço na barra de cima e entre.</li><li>Volte a esta página (Conta) e siga os passos que aparecerem.</li></ol>`;
  else if (p.ios && p.browser !== 'safari') body = html`<p class="big-note">No ${(p.here || '').startsWith('iPad') ? 'iPad' : 'iPhone'}, a aplicação instala-se pelo Safari.</p>
    <ol class="steps"><li>Copie o endereço: ${copy}</li><li>Abra o <b>Safari</b>, cole o endereço na barra e entre.</li><li>Volte a esta página (Conta) e siga os passos que aparecerem.</li></ol>`;
  else if (p.ios) body = html`<ol class="steps"><li>Toque no botão <b>Partilhar</b> ${icon('share', 'ico sm')} do Safari (no iOS 26, está dentro do botão <b>⋯</b>).</li>
    <li>Escolha <b>Adicionar ao ecrã principal</b> e depois <b>Adicionar</b>.</li><li>Abra a aplicação pelo ícone novo, <b>Gestão HD</b>, e entre outra vez com o seu nome de utilizador e palavra-passe.</li></ol>
    <p class="hint">Aqui não há um botão para instalar: a Apple só permite fazê-lo assim, no Safari.</p>`;
  else if (p.android && p.browser === 'samsung') body = html`<ol class="steps"><li>Toque no menu <b>≡</b> (em baixo, à direita).</li><li>Escolha <b>Adicionar página a</b> e depois <b>Ecrã principal</b>.</li>${opened}</ol>`;
  else if (p.android && p.browser === 'firefox') body = html`<ol class="steps"><li>Toque no menu <b>⋮</b>.</li><li>Escolha <b>Instalar</b> (ou <b>Adicionar ao ecrã principal</b>).</li>${opened}</ol>`;
  else if (p.android) body = html`<p class="big-note">Este browser pode não permitir instalar. Use o Chrome:</p>
    <ol class="steps"><li>Copie o endereço: ${copy}</li><li>Abra o <b>Chrome</b>, cole o endereço e entre.</li><li>Volte a esta página (Conta) e siga os passos que aparecerem.</li></ol>`;
  else if (p.browser === 'safari') body = html`<p class="big-note">No Safari do Mac, abra o menu <b>Ficheiro</b> e escolha <b>Adicionar à Dock</b>.</p>`;
  else body = html`<p class="big-note">Este browser não instala aplicações. No computador, use o Chrome ou o Edge. No telemóvel, abra este endereço e siga os passos que aparecerem aqui.</p>`;
  return html`<section class="card"><div class="card-h"><h2>${p.desktop ? 'Instalar no computador' : 'Instalar no ecrã principal'}</h2></div><div class="card-b">${body}${p.here && !p.standalone ? html`<p class="hint">Este aparelho: ${p.here}</p>` : ''}</div></section>`;
}

// Janela com os passos, quando o Chrome ou o Edge ainda não oferecem a instalação com um clique (por exemplo, porque a
// aplicação só foi usada há pouco tempo, ou porque já está instalada e o browser não o disse). Se entretanto o browser
// a oferecer, a janela mostra logo o botão (app.js, evento "installable").
const BROWSER_LABEL = { chrome: 'Chrome', edge: 'Edge', opera: 'Opera' };
export function installGuide(p) {
  const pc = p.desktop, edge = p.browser === 'edge';
  const steps = pc && edge ? html`<li>Clique no menu <b>⋯</b> do Edge, no canto de cima, à direita.</li><li>Escolha <b>Aplicações</b>.</li>
      <li>Escolha <b>Instalar este site como uma aplicação</b> e confirme em <b>Instalar</b>.</li>`
    : pc ? html`<li>Clique no menu <b>⋮</b> do Chrome, no canto de cima, à direita.</li><li>Escolha <b>Transmitir, guardar e partilhar</b>.</li>
      <li>Escolha <b>Instalar Gestão HD Properties…</b> (nalgumas versões do Chrome, <b>Instalar página como app…</b>) e confirme em <b>Instalar</b>.</li>`
    : html`<li>Toque no menu <b>${p.browser === 'chrome' ? '⋮' : '⋯'}</b> do browser.</li><li>Escolha <b>Instalar aplicação</b> (ou <b>Adicionar ao ecrã principal</b> e depois <b>Instalar</b>).</li>
      <li>Abra a aplicação pelo ícone novo, <b>Gestão HD</b>.</li>`;
  const ready = p.canInstall ? html`<div class="notice ok" style="margin:0">${icon('check-circle')}<div><b>Já pode instalar com um clique</b>
      <p style="margin-top:8px"><button class="btn btn-primary btn-sm" type="button" data-action="install">${icon(pc ? 'download' : 'phone', 'ico sm')}Instalar agora</button></p></div></div>` : '';
  return html`${modalHead(pc ? 'Instalar no computador' : 'Instalar no telemóvel')}
    <div class="modal-b" id="installGuide">${ready}
      <p class="big-note">${p.canInstall ? 'Ou, se preferir, pelo menu do browser:' : `O ${BROWSER_LABEL[p.browser] || 'browser'} ainda não mostrou a instalação com um clique. Faça assim:`}</p>
      <ol class="steps">${steps}</ol>
      ${pc ? html`<div class="notice warn" style="margin:0">${icon('alert')}<div><b>Não escolha «Criar atalho»</b><p>Isso só cria um atalho para um separador do browser: a aplicação não fica instalada no computador.</p></div></div>` : ''}
      <div class="notice info" style="margin:0">${icon('check-circle')}<div><b>Em vez de «Instalar», aparece uma opção para abrir a Gestão HD?</b>
        <p>Então a aplicação já está instalada ${pc ? 'neste computador' : 'neste telemóvel'}: escolha essa opção para a abrir${pc ? html`, ou procure o ícone <b>Gestão HD</b> ${appWhere(p)}` : ''}.</p></div></div>
      ${pc && !p.canInstall ? html`<p class="hint">Também pode aparecer um ícone para instalar à direita, na barra do endereço: clique nele e depois em <b>Instalar</b>.</p>` : ''}
      ${!pc && p.browser === 'chrome' ? html`<p class="hint">Se abriu esta página a partir do email ou de outra aplicação e não encontra esta opção, escolha primeiro <b>Abrir no Chrome</b> no mesmo menu.</p>` : ''}
      ${p.here ? html`<p class="hint">Este aparelho: ${p.here}</p>` : ''}
    </div>
    <div class="modal-f"><button class="btn btn-ghost" type="button" data-close>Fechar</button></div>`;
}
// O que chega ao telemóvel: à conta só dos alojamentos, só os avisos dos seguros.
// O que chega ao telemóvel: os avisos das tarefas (com a manutenção) e os dos seguros (com a Conformidade e seguros).
const pushWhat = s => [
  s.maintenance ? 'um aviso quando lhe atribuem ou mudam uma tarefa e às 8h do dia de cada tarefa' : null,
  s.areas.has('conformidade') ? 'os avisos de renovação dos seguros (antes do fim de cada apólice, nos dias escolhidos em Avisos, e depois uma vez por semana até a renovação ser registada)' : null,
].filter(Boolean).join('; e ') || 'os avisos da aplicação';

function pushCard(s) {
  const p = s.push || { state: 'unsupported' };
  const body = {
    on: html`<div class="notice ok" style="margin:0">${icon('bell')}<div><b>As notificações estão ativas neste aparelho</b><p>Recebe ${pushWhat(s)}.${s.isAdmin ? ' Também recebe um aviso quando alguém conclui uma tarefa e quando o relatório mensal fica pronto.' : ''}</p></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost" type="button" data-action="push-test">${icon('send', 'ico sm')}Enviar notificação de teste</button>
      <button class="btn btn-ghost" type="button" data-action="push-off">${icon('bell-off', 'ico sm')}Desativar</button></div>`,
    off: html`<p class="big-note">Ative para receber ${pushWhat(s)}.</p>
      <div><button class="btn btn-primary" type="button" data-action="push-on">${icon('bell')}Ativar notificações</button></div>`,
    denied: html`<div class="notice warn" style="margin:0">${icon('bell-off')}<div><b>As notificações estão bloqueadas</b><p>${s.push?.ios ? 'Abra Definições → Notificações → Gestão HD e ative "Permitir notificações".' : 'Nas definições do browser ou do telemóvel, permita as notificações deste site e volte aqui.'}</p></div></div>`,
    'needs-install': html`<div class="notice info" style="margin:0">${icon('phone')}<div><b>Primeiro, adicione ao ecrã principal</b><p>No iPhone, as notificações só funcionam com a aplicação aberta pelo ícone do ecrã principal. Siga os passos acima.</p></div></div>`,
    unsupported: html`<p class="big-note">Este browser não permite notificações. No telemóvel, use o Chrome (Android) ou o Safari (iPhone, iOS 16.4 ou mais recente).</p>`,
  }[p.state];
  return html`<section class="card"><div class="card-h"><h2>Notificações neste aparelho</h2></div><div class="card-b">${body}</div></section>`;
}

export function renderAccount(s, welcome = false) {
  const u = s.me.user;
  return html`${welcome ? html`<div class="welcome"><h2>Olá, ${firstName(u.name)}!</h2>
    <p>A sua conta está pronta. Para receber ${s.maintenance ? 'as tarefas' : s.areas.has('conformidade') ? 'os avisos dos seguros' : 'os avisos'} no telemóvel, instale a aplicação no ecrã principal e ative as notificações.</p></div>` : ''}
  <div class="page-head"><div><span class="pill">Conta</span><h1>${u.name}</h1><p class="sub">Nome de utilizador <b>${u.username}</b>${accessNames(u).map(a => ` · ${a}`).join('')}</p></div>
    <div class="actions">${s.managesPeople ? html`<a class="btn btn-ghost" href="#pessoas">${icon('users')}Pessoas e acessos</a>` : ''}<button class="btn btn-ghost" type="button" data-action="logout">${icon('logout')}Sair</button></div></div>
  <div class="stack">
    ${installCard(s.push || {})}
    ${pushCard(s)}
    <section class="card"><div class="card-h"><h2>Palavra-passe</h2></div><div class="card-b">
      <p class="big-note">A palavra-passe nunca sai deste aparelho: a aplicação envia só uma chave calculada a partir dela.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost" type="button" data-action="change-password">${icon('key', 'ico sm')}Mudar palavra-passe</button></div>
    </div></section>
  </div>`;
}
