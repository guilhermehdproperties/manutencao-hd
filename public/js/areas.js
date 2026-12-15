// Áreas da aplicação (Manutenção, Frota, Conformidade e seguros, Recursos Humanos), os separadores de cada área, o botão
// principal do topo e o que não é de nenhuma área (a Conta e as Pessoas), sempre à mão.
// Cada pessoa vê as áreas a que tem acesso (`state.areas`, dado na página Pessoas); a primeira é a de entrada.
import { html, icon, avatar, firstName } from './core.js';

export const AREAS = {
  manutencao: { label: 'Manutenção', icon: 'wrench', home: 'calendario' },
  frota: { label: 'Frota', icon: 'car', home: 'frota' },
  conformidade: { label: 'Conformidade e seguros', icon: 'shield', home: 'alojamentos' },
  rh: { label: 'Recursos Humanos', icon: 'briefcase', home: 'rh' },
};

// Páginas que não são de nenhuma área: abrem-se sem sair da área em que se está.
export const APP_PAGES = ['conta', 'boas-vindas', 'pessoas'];

// [rota, endereço, ícone, nome, opções]. admin: só a administração da manutenção; team: só sem a Conformidade e seguros
// (quem a tem verifica as casas lá); tab: false fica fora da barra do telemóvel (no máximo 5).
const NAVS = {
  manutencao: [
    ['calendario', 'calendario', 'calendar', 'Calendário'],
    ['tarefas', 'tarefas', 'list', 'Tarefas'],
    ['orcamentos', 'orcamentos', 'file', 'Orçamentos'],
    ['casas', 'casas', 'home', 'Casas'],
    ['verificacoes', 'verificacoes', 'clipboard', 'Verificações', { team: true }],
    ['relatorio', 'relatorio', 'chart', 'Relatório', { admin: true, tab: false }],
  ],
  frota: [
    ['frota', 'frota', 'dash', 'Painel'],
    ['frota-veiculos', 'frota/veiculos', 'car', 'Veículos'],
    ['frota-prazos', 'frota/prazos', 'calendar', 'Prazos'],
    ['frota-historico', 'frota/historico', 'history', 'Histórico'],
    ['frota-definicoes', 'frota/definicoes', 'settings', 'Definições', { tab: false }],
  ],
  conformidade: [
    ['alojamentos', 'alojamentos', 'dash', 'Painel'],
    ['alojamentos-casas', 'alojamentos/casas', 'home', 'Casas'],
    ['alojamentos-verificar', 'alojamentos/verificar', 'clipboard', 'Verificar'],
    ['alojamentos-seguros', 'alojamentos/seguros', 'shield', 'Seguros'],
  ],
  rh: [
    ['rh', 'rh', 'dash', 'Painel'],
    ['rh-trabalhadores', 'rh/trabalhadores', 'users', 'Trabalhadores'],
    ['rh-avisos', 'rh/avisos', 'bell', 'Avisos'],
  ],
};

export const areasFor = s => Object.keys(AREAS).filter(a => s.areas.has(a));

// Área de uma página (as da Conformidade e seguros têm endereços #alojamentos…). A Conta e as Pessoas ficam na área onde se estava.
export function areaOf(routeName, current = 'manutencao') {
  if (routeName.startsWith('frota')) return 'frota';
  if (routeName.startsWith('alojamentos')) return 'conformidade';
  if (routeName === 'rh' || routeName.startsWith('rh-')) return 'rh';
  if (APP_PAGES.includes(routeName)) return current;
  return 'manutencao';
}

// No telemóvel (compact), com mais de 3 áreas, os separadores não cabem lado a lado: passam a um menu com a área atual.
export const MENU_FROM = 4;

export function areaTabs(s, area, compact = false) {
  const list = areasFor(s);
  if (compact && list.length >= MENU_FROM) {
    return html`<details class="area-menu">
      <summary aria-label="Área: ${AREAS[area].label}. Mudar de área">${icon(AREAS[area].icon, 'ico sm')}<span>${AREAS[area].label}</span>${icon('chevron-right', 'ico sm am-chev')}</summary>
      <div class="am-list">${list.map(a => html`<a href="#${AREAS[a].home}" data-area="${a}" aria-current="${a === area}">${icon(AREAS[a].icon, 'ico sm')}${AREAS[a].label}</a>`)}</div>
    </details>`;
  }
  return html`${list.map(a => html`<a href="#${AREAS[a].home}" data-area="${a}" aria-current="${a === area}">${icon(AREAS[a].icon, 'ico sm')}<span>${AREAS[a].label}</span></a>`)}`;
}

export function navLinks(s, area, tabbar = false) {
  const items = NAVS[area].filter(([, , , , o = {}]) => (!o.admin || s.isAdmin) && (!o.team || !s.areas.has('conformidade')) && (!tabbar || o.tab !== false));
  return html`${items.map(([name, hash, ico, label]) => tabbar
    ? html`<a href="#${hash}" data-nav="${name}">${icon(ico)}${label}</a>`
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
  return html`<button class="btn btn-primary" type="button" data-action="new-task" aria-label="Nova tarefa">${icon('plus')}<span>Nova tarefa</span></button>`;
}

// À direita na faixa de cima (computador): as Pessoas, só para quem gere as pessoas, e o nome de quem entrou, que abre a Conta.
// No telemóvel, o botão da conta fica na barra (meButton) e as Pessoas abrem-se a partir da Conta.
export function appLinks(s) {
  const u = s.me.user;
  return html`${s.managesPeople ? html`<a class="app-link" href="#pessoas" data-nav="pessoas">${icon('users', 'ico sm')}<span>Pessoas</span></a>` : ''}
    <a class="app-link me-link" href="#conta" data-nav="conta" title="A minha conta">${avatar(u)}<span>${firstName(u.name)}</span></a>`;
}

export const meButton = s => html`<a class="me-btn" href="#conta" data-nav="conta" aria-label="A minha conta (${s.me.user.name})">${avatar(s.me.user)}</a>`;
