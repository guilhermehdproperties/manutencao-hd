// Áreas da aplicação (Manutenção, Frota, Conformidade e seguros, Recursos Humanos, Finanças), os separadores de cada área, o botão
// principal do topo e o que não é de nenhuma área (os Alojamentos, a Conta e as Pessoas), sempre à mão.
// Cada pessoa vê as áreas a que tem acesso (`state.areas`, dado na página Pessoas); a primeira é a de entrada.
import { html, icon, avatar, firstName } from './core.js';

export const AREAS = {
  manutencao: { label: 'Manutenção', icon: 'wrench', home: 'calendario' },
  frota: { label: 'Frota', icon: 'car', home: 'frota' },
  conformidade: { label: 'Conformidade e seguros', icon: 'shield', home: 'alojamentos' },
  rh: { label: 'Recursos Humanos', icon: 'briefcase', home: 'rh' },
  financas: { label: 'Finanças', icon: 'euro', home: 'financas' },
};

// Páginas que não são de nenhuma área: a página inicial (para todos) e as que se abrem sem sair da área em que se está.
export const APP_PAGES = ['inicio', 'conta', 'boas-vindas', 'pessoas', 'casas'];

// Alojamentos (#casas, a lista de todas as casas): veem quem tem a manutenção ou a conformidade; acrescentam, alteram e
// arquivam a administração da manutenção e quem tem a conformidade (a mesma regra em worker/roles.js).
export const seesHouses = s => s.areas.has('manutencao') || s.areas.has('conformidade');
export const editsHouses = s => s.isAdmin || s.areas.has('conformidade');

// [rota, endereço, ícone, nome, opções]. admin: só a administração da manutenção; team: só sem a Conformidade e seguros
// (quem a tem verifica as casas lá); tab: false fica fora da barra do telemóvel (no máximo 5, contando com os Alojamentos);
// short: nome mais curto na barra do telemóvel.
const NAVS = {
  manutencao: [
    ['calendario', 'calendario', 'calendar', 'Calendário'],
    ['tarefas', 'tarefas', 'list', 'Tarefas'],
    ['orcamentos', 'orcamentos', 'file', 'Orçamentos'],
    ['verificacoes', 'verificacoes', 'clipboard', 'Verificações', { team: true }],
    ['relatorio', 'relatorio', 'chart', 'Relatório', { admin: true, tab: false }],
  ],
  frota: [
    ['frota', 'frota', 'dash', 'Painel'],
    ['frota-veiculos', 'frota/veiculos', 'car', 'Veículos'],
    ['frota-prazos', 'frota/prazos', 'calendar', 'Prazos'],
    ['frota-historico', 'frota/historico', 'history', 'Histórico'],
    ['frota-combustivel', 'frota/combustivel', 'fuel', 'Combustível', { tab: false }],
    ['frota-avisos', 'frota/avisos', 'bell', 'Avisos', { tab: false }],
  ],
  conformidade: [
    ['alojamentos', 'alojamentos', 'dash', 'Painel'],
    ['alojamentos-casas', 'alojamentos/casas', 'check-circle', 'Conformidade'],
    ['alojamentos-verificar', 'alojamentos/verificar', 'clipboard', 'Verificar'],
    ['alojamentos-seguros', 'alojamentos/seguros', 'shield', 'Seguros'],
    ['alojamentos-avisos', 'alojamentos/avisos', 'bell', 'Avisos', { tab: false }],
  ],
  rh: [
    ['rh', 'rh', 'dash', 'Painel'],
    ['rh-trabalhadores', 'rh/trabalhadores', 'users', 'Trabalhadores'],
    ['rh-avisos', 'rh/avisos', 'bell', 'Avisos'],
  ],
  financas: [
    ['financas', 'financas', 'dash', 'Painel'],
    ['financas-rendas', 'financas/rendas', 'key', 'Casas com renda', { short: 'Rendas' }],
    ['financas-comissao', 'financas/comissao', 'tag', 'Casas à comissão', { short: 'Comissões' }],
    ['financas-reservas', 'financas/reservas', 'calendar', 'Reservas'],
    ['financas-avisos', 'financas/avisos', 'bell', 'Avisos', { tab: false }],
  ],
};

export const areasFor = s => Object.keys(AREAS).filter(a => s.areas.has(a));

// Área de uma página (as da Conformidade e seguros têm endereços #alojamentos…). A Conta e as Pessoas ficam na área onde se estava.
export function areaOf(routeName, current = 'manutencao') {
  if (routeName.startsWith('frota')) return 'frota';
  if (routeName.startsWith('alojamentos')) return 'conformidade';
  if (routeName === 'rh' || routeName.startsWith('rh-')) return 'rh';
  if (routeName.startsWith('financas')) return 'financas';
  if (APP_PAGES.includes(routeName)) return current;
  return 'manutencao';
}

// No telemóvel (compact), com o Início e mais de 2 áreas, os separadores não cabem lado a lado: passam a um menu com a área atual.
export const MENU_FROM = 4;

// O "Início" (a página inicial) vem antes das áreas.
const START = { label: 'Início', icon: 'grid', home: 'inicio' };
const tabOf = a => (a === 'inicio' ? START : AREAS[a]);

export function areaTabs(s, area, compact = false) {
  const list = ['inicio', ...areasFor(s)];
  const cur = tabOf(area);
  if (compact && list.length >= MENU_FROM) {
    return html`<details class="area-menu">
      <summary aria-label="${area === 'inicio' ? 'Página inicial' : `Área: ${cur.label}`}. Mudar de área">${icon(cur.icon, 'ico sm')}<span>${cur.label}</span>${icon('chevron-right', 'ico sm am-chev')}</summary>
      <div class="am-list">${list.map(a => html`<a href="#${tabOf(a).home}" data-area="${a}" aria-current="${a === area}">${icon(tabOf(a).icon, 'ico sm')}${tabOf(a).label}</a>`)}</div>
    </details>`;
  }
  return html`${list.map(a => html`<a href="#${tabOf(a).home}" data-area="${a}" aria-current="${a === area}">${icon(tabOf(a).icon, 'ico sm')}<span>${tabOf(a).label}</span></a>`)}`;
}

// No telemóvel, os Alojamentos ficam no fim da barra de baixo de todas as áreas (no computador, na faixa de cima: appLinks).
const HOUSES_TAB = ['casas', 'casas', 'home', 'Alojamentos'];

export function navLinks(s, area, tabbar = false) {
  const items = NAVS[area].filter(([, , , , o = {}]) => (!o.admin || s.isAdmin) && (!o.team || !s.areas.has('conformidade')) && (!tabbar || o.tab !== false));
  if (tabbar && seesHouses(s)) items.push(HOUSES_TAB);
  return html`${items.map(([name, hash, ico, label, o = {}]) => tabbar
    ? html`<a href="#${hash}" data-nav="${name}">${icon(ico)}${o.short || label}</a>`
    : html`<a class="navlink" href="#${hash}" data-nav="${name}">${icon(ico, 'ico sm')}${label}</a>`)}`;
}

// Botão principal do topo de cada área.
export function topActions(area) {
  if (area === 'frota') {
    return html`<a class="icon-btn" href="#frota/prazos" aria-label="Prazos da frota que precisam de atenção">${icon('bell')}<span class="badge" id="bellCount" hidden></span></a>
      <button class="btn btn-primary" type="button" data-action="f-new-vehicle" aria-label="Novo veículo">${icon('plus')}<span>Novo veículo</span></button>`;
  }
  if (area === 'rh') {
    return html`<button class="btn btn-primary" type="button" data-action="h-new" aria-label="Novo trabalhador">${icon('plus')}<span>Novo trabalhador</span></button>`;
  }
  if (area === 'conformidade') {
    return html`<button class="btn btn-primary" type="button" data-action="i-new" aria-label="Nova apólice">${icon('plus')}<span>Nova apólice</span></button>`;
  }
  // Nas Finanças, os botões de cada página (novo contrato, acrescentar casa) ficam na própria página.
  if (area === 'financas') return '';
  return html`<button class="btn btn-primary" type="button" data-action="new-task" aria-label="Nova tarefa">${icon('plus')}<span>Nova tarefa</span></button>`;
}

// À direita na faixa de cima (computador): os Alojamentos, as Pessoas (só para quem gere as pessoas) e o nome de quem entrou,
// que abre a Conta. No telemóvel, os Alojamentos ficam na barra de baixo, o botão da conta na barra de cima (meButton) e as
// Pessoas abrem-se a partir da Conta.
export function appLinks(s) {
  const u = s.me.user;
  return html`${seesHouses(s) ? html`<a class="app-link" href="#casas" data-nav="casas">${icon('home', 'ico sm')}<span>Alojamentos</span></a>` : ''}
    ${s.managesPeople ? html`<a class="app-link" href="#pessoas" data-nav="pessoas">${icon('users', 'ico sm')}<span>Pessoas</span></a>` : ''}
    <a class="app-link me-link" href="#conta" data-nav="conta" title="A minha conta">${avatar(u)}<span>${firstName(u.name)}</span></a>`;
}

export const meButton = s => html`<a class="me-btn" href="#conta" data-nav="conta" aria-label="A minha conta (${s.me.user.name})">${avatar(s.me.user)}</a>`;
