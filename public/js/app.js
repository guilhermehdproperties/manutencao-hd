// Arranque, navegação por endereço (#calendario, #tarefa-3, #orcamento-5, #fornecedor-2, #gastos-2026, #relatorio-2026-10…) e ações dos botões.
// A frota (#frota…), a Conformidade e seguros (#alojamentos…, e #verificacoes), os Recursos Humanos (#rh…) e as Finanças
// (#financas…) têm os seus módulos.
import { api, html, icon, toast, openModal, closeModal, modalOpen, submitModal } from './core.js';
import { monthOf, addMonths, monthWeeks } from './dates.js';
import { FLOW } from './stages.js';
import { renderCalendar, renderTasks, renderHouses, houseCards, houseChips, renderHouse, renderPeople, renderAccount, renderReport, installGuide } from './views.js';
import { emptyHouseFilter, compareText } from './houses.js';
import { AREAS, APP_PAGES, areaOf, areaTabs, areasFor, navLinks, topActions, appLinks, meButton, seesHouses, editsHouses } from './areas.js';
import { parseFleetRoute, loadFleet, drawFleet, fleetTitle, updateBell, fleetActions, fleetInput, fleetChange, fleetKeydown, initFleet } from './fleet/app.js';
import { insuranceActions, insuranceInput, insuranceChange, initInsurance } from './seguros/app.js';
import { isLodging, parseLodgingRoute, fullRouteOf, loadLodging, drawLodging, lodgingTitle, lodgingActions, lodgingInput, lodgingChange, initLodging } from './alojamentos/app.js';
import { isHR, parseHRRoute, loadHR, drawHR, hrTitle, hrActions, hrInput, hrChange, initHR } from './rh/app.js';
import { isFinance, parseFinanceRoute, loadFinance, drawFinance, financeTitle, financeActions, financeInput, financeAfterShow, initFinance } from './financas/app.js';
import { avisosActions, avisosSubmit, initAvisos } from './views-avisos.js';
import { renderHome } from './inicio.js';
import { renderQuotes, quoteResults, renderSuppliers, supplierCards, renderSupplier, renderSpending } from './views-quotes.js';
import { openTaskForm, openTaskDetail, openHouseForm, openPersonForm, openInviteModal, openPasswordForm } from './forms.js';
import { openQuoteForm, openQuoteDetail, openSupplierForm, STAGE_FORMS } from './forms-quotes.js';
import { registerWorker, pushState, enablePush, disablePush, syncSubscription, promptInstall, canInstall } from './push.js';

const view = document.getElementById('view');
const state = {
  me: null, isAdmin: false, maintenance: true, areas: new Set(), managesPeople: false, area: null, chrome: '', route: { name: 'calendario' },
  month: null, selected: null, person: null,
  monthTasks: [], list: [], quotes: [], houses: [], house: null, people: [], report: null,
  suppliers: [], supplier: null, spending: null,
  quoteFilter: { q: '', house: '', stage: 'curso' }, houseFilter: emptyHouseFilter(), supplierQuery: '',
  push: null, flash: null, flashQuote: null, flashHouse: null, loadedAt: 0,
};

const PAGES = ['inicio', 'calendario', 'tarefas', 'orcamentos', 'fornecedores', 'casas', 'pessoas', 'conta', 'boas-vindas'];
const ADMIN_ONLY = ['relatorio', 'gastos'];
const TITLES = { inicio: 'Início', calendario: 'Calendário', tarefas: 'Tarefas', orcamentos: 'Orçamentos', fornecedores: 'Fornecedores', gastos: 'Gastos', casas: 'Alojamentos', pessoas: 'Pessoas', conta: 'Conta', 'boas-vindas': 'Conta', relatorio: 'Relatório' };
// Páginas que ficam debaixo de outro separador da barra de navegação.
const NAV_OF = {
  casa: 'casas', 'boas-vindas': 'conta', fornecedores: 'orcamentos', fornecedor: 'orcamentos', gastos: 'orcamentos', 'frota-veiculo': 'frota-veiculos',
  'alojamentos-casa': 'alojamentos-casas', 'alojamentos-item': 'alojamentos-verificar', 'verificacoes-item': 'verificacoes',
  'alojamentos-apolices': 'alojamentos-seguros', 'alojamentos-apolice': 'alojamentos-seguros', 'alojamentos-custos': 'alojamentos-seguros',
  'rh-trabalhador': 'rh-trabalhadores', 'financas-gastos': 'financas',
};
const TAB_OF = { relatorio: 'tarefas', 'frota-avisos': 'frota', 'frota-combustivel': 'frota-historico', 'alojamentos-avisos': 'alojamentos-seguros', 'financas-avisos': 'financas' };
// Área de que cada página precisa (os Alojamentos, a Conta e as Pessoas não são de nenhuma; os Alojamentos são para quem tem
// a manutenção ou a conformidade e as Pessoas para quem gere as pessoas).
const areaFor = name => (APP_PAGES.includes(name) ? null : areaOf(name));
// Área de partida (até se escolher uma) e página de entrada: a página inicial, a mesma para todos.
const homeArea = () => areasFor(state)[0] || 'manutencao';
const home = () => 'inicio';

function parseRoute() {
  const h = decodeURIComponent(location.hash.slice(1));
  let m;
  if (h.startsWith('frota')) { const r = parseFleetRoute(h); if (r) return r; }
  if (/^(alojamentos|seguros|verificacoes)/.test(h)) { const r = parseLodgingRoute(h); if (r) return r; }
  if (/^rh(\/|$)/.test(h)) { const r = parseHRRoute(h); if (r) return r; }
  if (/^financas(\/|$)/.test(h)) { const r = parseFinanceRoute(h); if (r) return r; }
  if ((m = h.match(/^tarefa-(\d+)$/))) return { name: 'calendario', task: Number(m[1]) };
  if ((m = h.match(/^orcamento-(\d+)$/))) return { name: 'orcamentos', quote: Number(m[1]) };
  if ((m = h.match(/^casa-(\d+)$/))) return { name: 'casa', id: Number(m[1]) };
  if ((m = h.match(/^fornecedor-(\d+)$/))) return { name: 'fornecedor', id: Number(m[1]) };
  if ((m = h.match(/^gastos(?:-(\d{4}))?$/))) return { name: 'gastos', id: m[1] ? Number(m[1]) : null };
  if ((m = h.match(/^relatorio(?:-(\d{4}-(?:0[1-9]|1[0-2])))?$/))) return { name: 'relatorio', id: m[1] || null };
  return { name: PAGES.includes(h) ? h : 'inicio' };
}

const byPerson = (a, b) => (b.active - a.active) || compareText(a.name, b.name);

const storage = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } },
};

async function loadMe() {
  state.me = await api('/me');
  // Pessoas por ordem alfabética portuguesa ("Élton" antes de "Guilherme"), as ativas primeiro.
  state.me.users.sort(byPerson);
  const u = state.me.user;
  state.isAdmin = u.role === 'admin';
  state.maintenance = u.maintenance !== false;
  state.areas = new Set([...(state.maintenance ? ['manutencao'] : []), ...(u.areas || [])]);
  state.managesPeople = Boolean(u.people);
  state.loadedAt = Date.now();
}

async function load(route) {
  if (route.name.startsWith('frota')) return loadFleet(route);
  if (isLodging(route.name)) return loadLodging(route);
  if (isHR(route.name)) return loadHR(route);
  if (isFinance(route.name)) return loadFinance(route);
  if (route.name === 'inicio') { state.home = await api('/inicio'); return; }
  const who = state.isAdmin && state.person ? `&user=${state.person}` : '';
  if (route.name === 'calendario') {
    const weeks = monthWeeks(state.month);
    state.monthTasks = (await api(`/tasks?from=${weeks[0][0]}&to=${weeks.at(-1)[6]}${who}`)).tasks;
  }
  if (route.name === 'tarefas') state.list = (await api(`/tasks/list?v=1${who}`)).tasks;
  if (route.name === 'orcamentos') state.quotes = (await api('/quotes')).quotes;
  if (route.name === 'fornecedores') state.suppliers = (await api('/suppliers')).suppliers;
  if (route.name === 'fornecedor') state.supplier = await api(`/suppliers/${route.id}`);
  if (route.name === 'gastos') state.spending = await api(`/spending?year=${route.id || state.me.today.slice(0, 4)}`);
  if (route.name === 'casas') state.houses = (await api('/houses')).houses;
  if (route.name === 'casa') state.house = await api(`/houses/${route.id}`);
  if (route.name === 'pessoas') state.people = (await api('/users')).users.sort(byPerson);
  if (route.name === 'relatorio') state.report = await api(`/report?month=${route.id || monthOf(state.me.today)}`);
}

function draw() {
  const r = state.route;
  const out = r.name.startsWith('frota') ? drawFleet(r) : isLodging(r.name) ? drawLodging(r) : isHR(r.name) ? drawHR(r) : isFinance(r.name) ? drawFinance(r) : {
    inicio: renderHome, calendario: renderCalendar, tarefas: renderTasks, orcamentos: renderQuotes, fornecedores: renderSuppliers, fornecedor: renderSupplier, gastos: renderSpending,
    casas: renderHouses, casa: renderHouse, pessoas: renderPeople, conta: s => renderAccount(s), 'boas-vindas': s => renderAccount(s, true), relatorio: renderReport,
  }[r.name](state);
  view.innerHTML = String(out);
  // Na página inicial (e nas páginas fora das áreas abertas a partir dela), sem os separadores de nenhuma área.
  drawChrome(r.name === 'inicio' ? 'inicio' : areaOf(r.name, state.area || homeArea()));
  updateBell();
  const nav = NAV_OF[r.name] || r.name;
  document.querySelectorAll('[data-nav]').forEach(a => a.setAttribute('aria-current', a.dataset.nav === nav ? 'page' : 'false'));
  // No telemóvel, as páginas sem separador ficam no separador de onde se lá chega (o relatório nas Tarefas, os avisos da
  // frota no Painel, o combustível no Histórico e os avisos da conformidade nos Seguros).
  const tab = TAB_OF[nav];
  if (tab) document.querySelectorAll(`.tabbar [data-nav="${tab}"]`).forEach(a => a.setAttribute('aria-current', 'page'));
  const title = r.name.startsWith('frota') ? fleetTitle(r) : isLodging(r.name) ? lodgingTitle(r) : isHR(r.name) ? hrTitle(r) : isFinance(r.name) ? financeTitle(r) : r.name === 'casa' && state.house ? state.house.house.name : r.name === 'fornecedor' && state.supplier ? state.supplier.supplier.name : TITLES[r.name];
  document.body.classList.toggle('report-page', r.name === 'relatorio');
  document.title = `${title} · Gestão HD Properties`;
}

// Cabeçalho e barra de separadores da área atual (só mudam quando se muda de área ou de acessos), com a Conta e as Pessoas.
// area 'inicio': a página inicial, sem os separadores nem o botão de nenhuma área.
function drawChrome(area) {
  const start = area === 'inicio';
  const key = JSON.stringify([area, [...state.areas], state.isAdmin, state.managesPeople, state.me.user.name, state.me.user.color]);
  if (key === state.chrome) return;
  state.chrome = key;
  state.area = area;
  document.getElementById('appLinks').innerHTML = String(appLinks(state));
  document.getElementById('meSlot').innerHTML = String(meButton(state));
  // Os separadores das áreas só aparecem a quem tem mais do que uma área.
  const many = areasFor(state).length > 1;
  document.body.classList.toggle('has-areas', many);
  document.body.dataset.area = area;
  document.body.classList.toggle('home-page', start);
  document.querySelectorAll('[data-areas]').forEach(el => { el.innerHTML = many ? String(areaTabs(state, area, el.classList.contains('compact'))) : ''; });
  document.getElementById('areaName').textContent = start ? 'Início' : AREAS[area].label;
  document.getElementById('brand').setAttribute('href', '#inicio');
  document.getElementById('nav').innerHTML = start ? '' : String(navLinks(state, area));
  const tabbar = document.getElementById('tabbar');
  tabbar.innerHTML = start ? '' : String(navLinks(state, area, true));
  tabbar.style.setProperty('--tabs', tabbar.children.length || 1);
  document.getElementById('topActions').innerHTML = start ? '' : String(topActions(area));
}

// Cada mudança de página tem um número: se, entretanto, se abriu outra página, a resposta atrasada da anterior já não desenha nada.
let showSeq = 0;

async function show({ keepScroll = false, noLoad = false } = {}) {
  // Ainda a arrancar (sem se saber quem entrou): o arranque abre depois a página do endereço atual.
  if (!state.me) return;
  const next = parseRoute();
  // Quem tem a Conformidade e seguros marca lá as verificações: as da manutenção levam para lá.
  const fullHash = state.areas.has('conformidade') && fullRouteOf(next);
  if (fullHash) { history.replaceState(null, '', `#${fullHash}`); return show({ keepScroll, noLoad }); }
  if (ADMIN_ONLY.includes(next.name) && !state.isAdmin) { location.hash = home(); return; }
  if (next.name === 'pessoas' && !state.managesPeople) { location.hash = home(); return; }
  if (next.name === 'casas' && !seesHouses(state)) { location.hash = home(); return; }
  // Cada área só para quem tem acesso a ela.
  const need = areaFor(next.name);
  if (need && !state.areas.has(need)) { location.hash = home(); return; }
  // Filtros e separadores dentro da página: só se volta a desenhar, sem pedir os dados outra vez.
  if (noLoad && next.name === state.route.name && next.id === state.route.id) { draw(); return; }
  const changed = next.name !== state.route.name || next.id !== state.route.id;
  const seq = ++showSeq;
  state.route = next;
  if (changed) view.style.opacity = '.55';
  try {
    // Endereço vindo de uma notificação: abre o mês da tarefa (ou o pipeline) e o detalhe por cima.
    let task = null, quote = null;
    if (next.task) {
      task = (await api(`/tasks/${next.task}`)).task;
      state.month = monthOf(task.due_date);
      state.selected = task.due_date;
      history.replaceState(null, '', '#calendario');
      state.route = { name: 'calendario' };
    }
    if (next.quote) {
      quote = next.quote;
      history.replaceState(null, '', '#orcamentos');
      state.route = { name: 'orcamentos' };
    }
    await load(state.route);
    if (seq !== showSeq) return;
    draw();
    if (changed && !keepScroll) window.scrollTo(0, 0);
    if (task) openTaskDetail(state, state.monthTasks.find(t => t.id === task.id) || task, after);
    if (quote) openQuoteDetail(state, quote, after);
    // Nas Finanças, um contrato ou uma casa escolhidos no painel abrem-se por cima da página.
    if (isFinance(state.route.name)) financeAfterShow();
  } catch (err) {
    if (seq !== showSeq) return;
    view.innerHTML = String(html`<div class="empty-big" style="margin-top:24px">${icon('alert')}<h2>Não foi possível abrir esta página</h2><p>${err.message}</p><a class="btn btn-ghost" href="#${home()}">Voltar ao início</a></div>`);
  } finally {
    if (seq === showSeq) view.style.opacity = '';
  }
}

// Depois de guardar num formulário: no calendário, salta para o dia da tarefa; realça a tarefa ou o orçamento.
async function after(opts = {}) {
  if (opts.reloadMe) await loadMe().catch(() => {});
  if (opts.date && state.route.name === 'calendario') { state.selected = opts.date; state.month = monthOf(opts.date); }
  state.flash = opts.taskId || null;
  state.flashQuote = opts.quoteId || null;
  await show({ keepScroll: true });
  state.flash = null;
  state.flashQuote = null;
}

// Depois de acrescentar, alterar, arquivar ou reativar uma casa: a lista das casas das tarefas e dos orçamentos também muda.
// Na página Alojamentos, a casa fica realçada (uma casa nova aparece com os filtros limpos).
async function afterHouse({ houseId, created = false }) {
  await loadMe().catch(() => {});
  if (created) state.houseFilter = emptyHouseFilter();
  state.flashHouse = houseId;
  await show({ keepScroll: true });
  state.flashHouse = null;
  if (created) document.querySelector(`[data-house-row="${houseId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

const allTasks = () => [...state.monthTasks, ...state.list, ...(state.house?.tasks || [])];
const today = () => state.me.today;

// Botões das fases ("Já chegou", "Aprovar"…): vão buscar o orçamento atualizado e abrem a janela certa.
const quoteAction = form => async el => {
  el.disabled = true;
  try { form(state, await api(`/quotes/${el.dataset.id}`), after); }
  catch (err) { toast(err.message, true); }
  finally { if (el.isConnected) el.disabled = false; }
};

async function complete(el, done) {
  const id = Number(el.dataset.id);
  el.disabled = true;
  try {
    await api(`/tasks/${id}/${done ? 'done' : 'reopen'}`, { method: 'POST' });
    if (modalOpen()) closeModal();
    toast(done ? 'Tarefa concluída.' : 'Tarefa reaberta.');
    state.flash = done ? id : null;
    await show({ keepScroll: true });
    state.flash = null;
  } catch (err) {
    toast(err.message, true);
    if (el.isConnected) el.disabled = false;
  }
}

async function refreshPush() {
  const dismissed = storage.get('push-dismissed') === '1';
  state.push = { ...await pushState(), dismissed };
}

const actions = {
  'new-task': el => openTaskForm(state, {
    date: el.dataset.date || (state.route.name === 'calendario' ? state.selected : null),
    house: el.dataset.house ? Number(el.dataset.house) : null,
    title: el.dataset.title || '',
  }, after),
  'open-task': el => { const t = allTasks().find(x => x.id === Number(el.dataset.id)); if (t) openTaskDetail(state, t, after); },
  done: el => complete(el, true),
  reopen: el => complete(el, false),
  'pick-day': el => {
    const d = el.dataset.day;
    state.selected = d;
    if (monthOf(d) !== state.month) { state.month = monthOf(d); show({ keepScroll: true }); return; }
    draw();
    if (matchMedia('(max-width: 1060px)').matches) document.querySelector('.day-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  month: el => {
    const step = Number(el.dataset.step);
    if (!step) { state.month = monthOf(today()); state.selected = today(); }
    else { state.month = addMonths(state.month, step); state.selected = state.month === monthOf(today()) ? today() : `${state.month}-01`; }
    show({ keepScroll: true });
  },
  person: el => { const v = el.dataset.id; state.person = v === 'todos' ? 'todos' : v ? Number(v) : null; show({ keepScroll: true }); },
  'report-month': el => {
    const step = Number(el.dataset.step);
    const month = step ? addMonths(state.report.month, step) : monthOf(today());
    location.hash = month === monthOf(today()) ? 'relatorio' : `relatorio-${month}`;
  },
  'report-print': () => window.print(),
  'open-report-task': async el => {
    try { openTaskDetail(state, (await api(`/tasks/${el.dataset.id}`)).task, after); } catch (err) { toast(err.message, true); }
  },
  'new-quote': el => openQuoteForm(state, {
    house: el.dataset.house ? Number(el.dataset.house) : state.route.name === 'orcamentos' && state.quoteFilter.house ? Number(state.quoteFilter.house) : null,
    supplier: el.dataset.supplier ? Number(el.dataset.supplier) : null,
  }, after),
  'open-quote': el => openQuoteDetail(state, Number(el.dataset.id), after),
  // Tocar outra vez na fase escolhida volta aos orçamentos em curso.
  'quote-stage': el => {
    const k = el.dataset.key;
    state.quoteFilter.stage = state.quoteFilter.stage === k && FLOW.includes(k) ? 'curso' : k;
    draw();
  },
  ...Object.fromEntries(Object.entries(STAGE_FORMS).map(([k, form]) => [k, quoteAction(form)])),
  'new-supplier': () => openSupplierForm(state, null, after),
  'edit-supplier': () => openSupplierForm(state, state.supplier.supplier, after),
  'spending-year': el => {
    const thisYear = Number(today().slice(0, 4));
    const year = Number(el.dataset.step) ? state.spending.year + Number(el.dataset.step) : thisYear;
    location.hash = year === thisYear ? 'gastos' : `gastos-${year}`;
  },
  'house-chip': el => {
    const k = el.dataset.key;
    state.houseFilter[k] = !state.houseFilter[k];
    redrawHouses();
  },
  'house-clear': () => {
    state.houseFilter = { ...emptyHouseFilter(), archived: state.houseFilter.archived };
    const search = document.getElementById('houseSearch'), zone = document.getElementById('houseZone');
    if (search) search.value = '';
    if (zone) zone.value = '';
    redrawHouses();
  },
  'new-house': () => { if (editsHouses(state)) openHouseForm(null, afterHouse, { houses: state.houses }); },
  // Na página Alojamentos (com Arquivar e Reativar) ou na página da casa na manutenção.
  'edit-house': el => {
    if (!editsHouses(state)) return;
    const onList = state.route.name === 'casas';
    const h = onList ? state.houses.find(x => x.id === Number(el.dataset.id)) : state.house?.house;
    if (h) openHouseForm(h, afterHouse, { houses: onList ? state.houses : state.me.houses, archive: onList });
  },
  'new-person': () => openPersonForm(state, null, async () => { await loadMe(); show({ keepScroll: true }); }),
  'edit-person': el => openPersonForm(state, state.people.find(p => p.id === Number(el.dataset.id)), async () => { await loadMe(); show({ keepScroll: true }); }),
  invite: async el => {
    const p = state.people.find(x => x.id === Number(el.dataset.id));
    el.disabled = true;
    try {
      const r = await api(`/users/${p.id}/invite`, { method: 'POST' });
      await show({ keepScroll: true });
      openInviteModal({ name: p.name, username: r.username, invite_url: r.invite_url, reset: p.has_password });
    } catch (err) { toast(err.message, true); if (el.isConnected) el.disabled = false; }
  },
  'push-on': async el => {
    el.disabled = true;
    try { await enablePush(state.me.vapid); toast('Notificações ativadas neste aparelho.'); }
    catch (err) { toast(err.message, true); }
    await refreshPush();
    draw();
  },
  'push-off': async () => { await disablePush(); await refreshPush(); toast('Notificações desativadas neste aparelho.'); draw(); },
  'push-test': async el => {
    el.disabled = true;
    try {
      const r = await api('/push/test', { method: 'POST' });
      toast(r.sent ? 'Notificação enviada. Deve aparecer dentro de segundos.' : 'O serviço de notificações não aceitou o envio. Desative e ative de novo.', !r.sent);
    } catch (err) { toast(err.message, true); }
    if (el.isConnected) el.disabled = false;
  },
  'dismiss-push': () => { storage.set('push-dismissed', '1'); state.push.dismissed = true; draw(); },
  // Com um clique quando o browser já o permite; senão, os passos para instalar pelo menu do browser.
  install: async () => {
    if (!canInstall()) { openModal(installGuide(state.push || {}), { focus: false }); return; }
    if (modalOpen()) closeModal();
    if (await promptInstall()) toast('Aplicação instalada. Abra-a pelo ícone Gestão HD.');
    await refreshPush(); draw();
  },
  // Para abrir a aplicação noutro browser (por exemplo, quando a página foi aberta dentro do Facebook).
  'copy-link': async () => {
    const url = `${location.origin}/`;
    try { await navigator.clipboard.writeText(url); toast('Endereço copiado. Agora cole-o no browser.'); }
    catch { toast(`Não foi possível copiar. O endereço é ${url}`, true); }
  },
  'change-password': () => openPasswordForm(state),
  logout: async () => {
    await disablePush().catch(() => {});
    await api('/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login';
  },
};

// Botões da frota (com o prefixo "f-"), dos seguros ("i-"), dos alojamentos ("a-"), dos Recursos Humanos ("h-"), das Finanças
// ("fin-") e da página Avisos, que é a mesma em todas as áreas ("avisos-").
for (const more of [fleetActions, insuranceActions, lodgingActions, hrActions, financeActions, avisosActions]) {
  for (const k of Object.keys(more)) if (k in actions) throw new Error(`Ação repetida: ${k}`);
  Object.assign(actions, more);
}
initFleet(show);
initInsurance(show);
initHR(show);
initFinance(show, { hasArea: a => state.areas.has(a) });
initAvisos(show);
initLodging(show, { route: () => state.route, houseChecks: () => state.house?.checks, house: () => state.house?.house, reloadMe: () => loadMe().catch(() => {}) });

document.addEventListener('click', e => {
  // Menu das áreas (telemóvel): fecha ao escolher uma área ou ao tocar fora dele.
  const menu = e.target.closest('.area-menu');
  document.querySelectorAll('.area-menu[open]').forEach(d => { if (d !== menu || e.target.closest('.am-list a')) d.open = false; });
  const closer = e.target.closest('[data-close]');
  // O fundo escuro só fecha a janela quando o toque é mesmo no fundo.
  if (closer && (!closer.matches('.scrim') || e.target === closer)) { e.preventDefault(); closeModal(); return; }
  // Tocar no separador da página que já está aberta atualiza-a (por exemplo, para ver o que os outros mudaram).
  const link = e.target.closest('a[href^="#"]');
  if (link && link.getAttribute('href') === location.hash && !modalOpen()) show({ keepScroll: true });
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  // Na frota, uma ligação dentro de uma linha com ação (por exemplo, a matrícula) abre a ligação.
  const anyLink = e.target.closest('a[href]');
  if (el.dataset.action.startsWith('f-') && anyLink && !anyLink.matches('[data-action]') && el.contains(anyLink)) return;
  e.preventDefault();
  actions[el.dataset.action](el);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.querySelector('.area-menu[open]')) { document.querySelector('.area-menu[open]').open = false; return; }
  if (e.key === 'Escape' && modalOpen()) return closeModal();
  if (fleetKeydown(e)) return;
  if (e.key === 'Enter' && modalOpen() && e.target.matches('.modal-b input:not([type=checkbox]):not([type=file])')) { e.preventDefault(); submitModal(); }
});

// Casas: só se volta a desenhar a lista e os botões de filtro (a pesquisa mantém o teclado aberto no telemóvel).
function redrawHouses() {
  const results = document.getElementById('houseResults'), chips = document.getElementById('houseChips');
  if (results) results.innerHTML = String(houseCards(state));
  if (chips) chips.innerHTML = String(houseChips(state));
}

// Pesquisas: só se volta a desenhar a lista, para o teclado não fechar no telemóvel.
document.addEventListener('input', e => {
  if (fleetInput(e) || insuranceInput(e) || lodgingInput(e) || hrInput(e) || financeInput(e)) return;
  if (e.target.id === 'quoteSearch') { state.quoteFilter.q = e.target.value; document.getElementById('quoteResults').innerHTML = String(quoteResults(state)); }
  if (e.target.id === 'houseSearch') { state.houseFilter.q = e.target.value; redrawHouses(); }
  if (e.target.id === 'supplierSearch') { state.supplierQuery = e.target.value; document.getElementById('supplierResults').innerHTML = String(supplierCards(state)); }
});

// Gráfico dos gastos: o valor de cada mês aparece ao passar o rato ou ao tocar na coluna.
function chartTip(e) {
  const chart = e.target.closest?.('[data-chart]');
  if (!chart) return;
  const tip = chart.querySelector('.mc-tip'), col = e.target.closest('.mc-col');
  // Os meses sem valor (os que ainda não contam) não têm nada para mostrar.
  if (!col?.dataset.tip) { tip.hidden = true; return; }
  const plot = tip.parentElement.getBoundingClientRect(), r = col.getBoundingClientRect();
  tip.textContent = col.dataset.tip;
  tip.hidden = false;
  const half = tip.offsetWidth / 2;
  tip.style.left = `${Math.min(Math.max(r.left + r.width / 2 - plot.left, half), plot.width - half)}px`;
}
document.addEventListener('pointerover', chartTip);
document.addEventListener('focusin', chartTip);
document.addEventListener('pointerout', e => {
  const chart = e.target.closest?.('[data-chart]');
  if (chart && !chart.contains(e.relatedTarget)) chart.querySelector('.mc-tip').hidden = true;
});
document.addEventListener('focusout', e => {
  const chart = e.target.closest?.('[data-chart]');
  if (chart && !chart.contains(e.relatedTarget)) chart.querySelector('.mc-tip').hidden = true;
});

document.addEventListener('change', e => {
  if (fleetChange(e) || insuranceChange(e) || lodgingChange(e) || hrChange(e)) return;
  if (e.target.id === 'quoteHouse') { state.quoteFilter.house = e.target.value; document.getElementById('quoteResults').innerHTML = String(quoteResults(state)); }
  if (e.target.id === 'houseZone') { state.houseFilter.zone = e.target.value; redrawHouses(); }
});

// O único formulário fora das janelas é o da página Avisos (igual nas três áreas).
document.addEventListener('submit', avisosSubmit);

window.addEventListener('hashchange', () => { if (modalOpen()) closeModal(); show(); });

// Ao tocar numa notificação com a aplicação já aberta.
navigator.serviceWorker?.addEventListener('message', e => {
  if (e.data?.type !== 'open') return;
  const hash = new URL(e.data.url, location.origin).hash;
  if (hash && hash !== location.hash) location.hash = hash; else show({ keepScroll: true });
});

// Quando se volta à aplicação depois de algum tempo, atualiza (pode já ser outro dia).
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !state.me || modalOpen() || Date.now() - state.loadedAt < 5 * 60_000) return;
  const before = state.me.today;
  await loadMe().catch(() => {});
  if (state.me.today !== before && state.selected === before) { state.selected = state.me.today; state.month = monthOf(state.me.today); }
  show({ keepScroll: true });
});

// O browser passou a oferecer a instalação (ou a aplicação acabou de ser instalada): atualiza a página Conta e,
// se a janela com os passos estiver aberta, mostra nela o botão para instalar com um clique.
document.addEventListener('installable', async () => {
  if (!state.me) return;
  await refreshPush();
  const guide = document.getElementById('installGuide')?.closest('.modal');
  if (guide) guide.innerHTML = String(installGuide(state.push));
  if (['conta', 'boas-vindas'].includes(state.route.name)) draw();
});

(async () => {
  registerWorker();
  try { await loadMe(); } catch (err) {
    view.innerHTML = String(html`<div class="empty-big" style="margin-top:24px">${icon('alert')}<h2>Não foi possível abrir a aplicação</h2><p>${err.message}</p></div>`);
    return;
  }
  state.month = monthOf(state.me.today);
  state.selected = state.me.today;
  await refreshPush().catch(() => { state.push = { state: 'unsupported' }; });
  await show();
  syncSubscription(state.me.vapid).then(async () => {
    const before = state.push?.state;
    await refreshPush();
    if (state.push.state !== before && ['calendario', 'conta', 'boas-vindas'].includes(state.route.name) && !modalOpen()) draw();
  }).catch(() => {});
})();
