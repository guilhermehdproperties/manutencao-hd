// Áreas da aplicação (Manutenção, Frota, Alojamentos e Recursos Humanos), os separadores de cada área e o botão principal do topo.
// A manutenção é de toda a gente menos a conta só dos alojamentos; a frota e os Recursos Humanos só aparecem a quem tem
// acesso total e os alojamentos a quem tem acesso total ou o acesso aos alojamentos (`needs`: a marca da conta, em `state`,
// de que a área precisa).
// A primeira área a que a conta tem acesso é a de entrada.
import { html, icon } from './core.js';

export const AREAS = {
  manutencao: { label: 'Manutenção', icon: 'wrench', home: 'calendario', needs: 'maintenance' },
  frota: { label: 'Frota', icon: 'car', home: 'frota', needs: 'full' },
  alojamentos: { label: 'Alojamentos', icon: 'key', home: 'alojamentos', needs: 'lodging' },
  rh: { label: 'Recursos Humanos', icon: 'briefcase', home: 'rh', needs: 'full' },
};

// [rota, endereço, ícone, nome, opções]. admin: só administração; team: só sem acesso aos alojamentos (quem o tem usa os alojamentos);
// tab: false fica fora da barra do telemóvel (no máximo 5).
const NAVS = {
  manutencao: [
    ['calendario', 'calendario', 'calendar', 'Calendário'],
    ['tarefas', 'tarefas', 'list', 'Tarefas'],
    ['orcamentos', 'orcamentos', 'file', 'Orçamentos'],
    ['casas', 'casas', 'home', 'Casas'],
    ['verificacoes', 'verificacoes', 'clipboard', 'Verificações', { team: true, tab: false }],
    ['relatorio', 'relatorio', 'chart', 'Relatório', { admin: true, tab: false }],
    ['pessoas', 'pessoas', 'users', 'Pessoas', { admin: true, tab: false }],
    ['conta', 'conta', 'user', 'Conta'],
  ],
  frota: [
    ['frota', 'frota', 'dash', 'Painel'],
    ['frota-veiculos', 'frota/veiculos', 'car', 'Veículos'],
    ['frota-prazos', 'frota/prazos', 'calendar', 'Prazos'],
    ['frota-historico', 'frota/historico', 'history', 'Histórico'],
    ['frota-definicoes', 'frota/definicoes', 'settings', 'Definições', { tab: false }],
    ['conta', 'conta', 'user', 'Conta'],
  ],
  alojamentos: [
    ['alojamentos', 'alojamentos', 'dash', 'Painel'],
    ['alojamentos-casas', 'alojamentos/casas', 'home', 'Casas'],
    ['alojamentos-verificar', 'alojamentos/verificar', 'clipboard', 'Verificar'],
    ['alojamentos-seguros', 'alojamentos/seguros', 'shield', 'Seguros'],
    ['conta', 'conta', 'user', 'Conta'],
  ],
  rh: [
    ['rh', 'rh', 'dash', 'Painel'],
    ['rh-trabalhadores', 'rh/trabalhadores', 'users', 'Trabalhadores'],
    ['rh-avisos', 'rh/avisos', 'bell', 'Avisos'],
    ['conta', 'conta', 'user', 'Conta'],
  ],
};

export const areasFor = s => Object.keys(AREAS).filter(a => !AREAS[a].needs || s[AREAS[a].needs]);

// Área de uma página. A conta fica na área onde se estava.
export function areaOf(routeName, current = 'manutencao') {
  if (routeName.startsWith('frota')) return 'frota';
  if (routeName.startsWith('alojamentos')) return 'alojamentos';
  if (routeName === 'rh' || routeName.startsWith('rh-')) return 'rh';
  if (routeName === 'conta' || routeName === 'boas-vindas') return current;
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
  const items = NAVS[area].filter(([, , , , o = {}]) => (!o.admin || s.isAdmin) && (!o.team || !s.lodging) && (!tabbar || o.tab !== false));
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
  if (area === 'alojamentos') {
    return html`<button class="btn btn-primary" type="button" data-action="i-new" aria-label="Nova apólice">${icon('plus')}<span>Nova apólice</span></button>`;
  }
  return html`<button class="btn btn-primary" type="button" data-action="new-task" aria-label="Nova tarefa">${icon('plus')}<span>Nova tarefa</span></button>`;
}
