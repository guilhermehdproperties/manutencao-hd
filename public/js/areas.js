// Áreas da aplicação (Manutenção, Frota e Seguros), os separadores de cada área e o botão principal do topo.
// A frota e os seguros só aparecem a quem tem acesso total; a manutenção é de toda a gente.
import { html, icon } from './core.js';

export const AREAS = {
  manutencao: { label: 'Manutenção', icon: 'wrench', home: 'calendario' },
  frota: { label: 'Frota', icon: 'car', home: 'frota', full: true },
  seguros: { label: 'Seguros', icon: 'shield', home: 'seguros', full: true },
};

// [rota, endereço, ícone, nome, opções]. admin: só administração; tab: false fica fora da barra do telemóvel (no máximo 5).
const NAVS = {
  manutencao: [
    ['calendario', 'calendario', 'calendar', 'Calendário'],
    ['tarefas', 'tarefas', 'list', 'Tarefas'],
    ['orcamentos', 'orcamentos', 'file', 'Orçamentos'],
    ['casas', 'casas', 'home', 'Casas'],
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
  seguros: [
    ['seguros', 'seguros', 'dash', 'Painel'],
    ['seguros-apolices', 'seguros/apolices', 'shield', 'Apólices'],
    ['seguros-custos', 'seguros/custos', 'euro', 'Custos'],
    ['seguros-definicoes', 'seguros/definicoes', 'settings', 'Definições', { tab: false }],
    ['conta', 'conta', 'user', 'Conta'],
  ],
};

export const areasFor = s => Object.keys(AREAS).filter(a => !AREAS[a].full || s.full);

// Área de uma página. A conta fica na área onde se estava.
export function areaOf(routeName, current = 'manutencao') {
  if (routeName.startsWith('frota')) return 'frota';
  if (routeName.startsWith('seguros')) return 'seguros';
  if (routeName === 'conta' || routeName === 'boas-vindas') return current;
  return 'manutencao';
}

export function areaTabs(s, area) {
  return html`${areasFor(s).map(a => html`<a href="#${AREAS[a].home}" data-area="${a}" aria-current="${a === area}">${icon(AREAS[a].icon, 'ico sm')}<span>${AREAS[a].label}</span></a>`)}`;
}

export function navLinks(s, area, tabbar = false) {
  const items = NAVS[area].filter(([, , , , o = {}]) => (!o.admin || s.isAdmin) && (!tabbar || o.tab !== false));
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
  if (area === 'seguros') {
    return html`<button class="btn btn-primary" type="button" data-action="i-new" aria-label="Nova apólice">${icon('plus')}<span>Nova apólice</span></button>`;
  }
  return html`<button class="btn btn-primary" type="button" data-action="new-task" aria-label="Nova tarefa">${icon('plus')}<span>Nova tarefa</span></button>`;
}
