// Alojamentos: marcar os itens das casas. Lista dos itens com o progresso, página de um item (várias casas, com
// filtros e escolha de várias de uma vez), linhas da ficha de uma casa e janelas da marca e da nota.
// Usado na área Conformidade e seguros e nas Verificações da manutenção (quem só tem a manutenção).
import { html, raw, icon, norm, highlight, openModal, modalHead, field, showFormError } from '../core.js';
import { cleanZone, compareText, zonesOf, NO_ZONE } from '../houses.js';
import { ITEMS, ITEM, GROUPS, STATUS, PLATE_ITEM, PLATES, plateText, itemProgress, itemsFor, problemText } from './regras.js';

/* ---------- progresso ---------- */

export function progressText(n) {
  const parts = [`${n.done} de ${n.total} ${n.total === 1 ? 'casa verificada' : 'casas verificadas'}`];
  if (n.falta) parts.push(`${n.falta} em falta`);
  if (n.corrigir) parts.push(`${n.corrigir} a corrigir`);
  return parts.join(' · ');
}

// Barra com uma parte por estado (OK, não se aplica, a corrigir, em falta, por verificar).
export function progressBar(n, label = progressText(n)) {
  const part = (k, cls) => (n[k] ? html`<i class="pb-${cls}" style="flex-grow:${n[k]}"></i>` : '');
  return html`<span class="pbar" role="img" aria-label="${label}">${part('ok', 'ok')}${part('na', 'na')}${part('corrigir', 'warn')}${part('falta', 'crit')}${part('none', 'none')}</span>`;
}

/* ---------- lista dos itens ---------- */

// c: { rows, full, base } — base é "alojamentos/verificar" ou "verificacoes".
export function renderItems(c) {
  const groups = c.full ? ['doc', 'casa'] : ['casa'];
  return html`<div class="page-head">
    <div><span class="pill">${c.full ? 'Conformidade e seguros' : 'Casas'}</span><h1>${c.full ? 'Verificar' : 'Verificações'}</h1>
      <p class="sub">${c.full ? 'Escolha o que vai verificar e marque casa a casa, ou várias casas de uma vez.' : 'O que tem de estar em cada casa. Escolha o item e marque casa a casa, ou várias casas de uma vez.'}</p></div>
  </div>
  ${c.full ? '' : html`<div class="notice info">${icon('home', 'ico sm')}<span>Para marcar tudo de uma só casa, abra a casa (em Casas): a lista está lá.</span></div>`}
  ${groups.map(g => html`<section class="card v-group">
    <div class="card-h"><h2>${GROUPS[g]}</h2><span class="meta">${g === 'doc' ? 'Só com acesso à conformidade' : 'A equipa também vê e marca'}</span></div>
    <div class="vitems">${ITEMS.filter(i => i.group === g).map(it => itemCard(c, it))}</div>
  </section>`)}`;
}

function itemCard(c, it) {
  const n = itemProgress(c.rows, it.key);
  const bad = n.falta + n.corrigir;
  const href = it.key === 'seguro' ? '#alojamentos/seguros' : `#${c.base}/${it.key}`;
  return html`<a class="vitem" href="${href}">
    <span class="vi-t">${it.label}${it.urgent ? html`<span class="tag crit">Urgente</span>` : ''}</span>
    ${progressBar(n)}
    <span class="vi-n">${n.done} de ${n.total} verificadas${bad ? html` · <b class="t-crit">${bad} com problemas</b>` : ''}${n.none ? ` · ${n.none} por verificar` : ''}</span>
  </a>`;
}

/* ---------- página de um item ---------- */

// plate: tamanho da placa (só na página da Placa AL): pequena, grande ou «none» (por indicar).
export const emptyItemFilter = () => ({ q: '', zone: '', status: 'todas', plate: '' });
const STATUS_FILTERS = [['todas', 'Todas'], ['none', 'Por verificar'], ['ok', 'OK'], ['falta', 'Em falta'], ['corrigir', 'A corrigir'], ['na', 'N/A']];

// Casas que o filtro mostra, por ordem alfabética.
export function filterIds(rows, key, f) {
  const q = norm(f.q).trim();
  const zone = f.zone && f.zone !== NO_ZONE ? norm(cleanZone(f.zone)) : null;
  return rows.filter(r => {
    const ch = r.checks.get(key);
    return (f.status === 'todas' || (ch?.status || 'none') === f.status)
      && (key !== PLATE_ITEM || !f.plate || (PLATES[r.h.al_plate] ? r.h.al_plate : 'none') === f.plate)
      && (!f.zone || (f.zone === NO_ZONE ? !cleanZone(r.h.zone) : norm(cleanZone(r.h.zone)) === zone))
      && (!q || norm(`${r.h.name} ${r.h.zone || ''} ${r.h.al_number || ''} ${ch?.note || ''}`).includes(q));
  }).sort((a, b) => compareText(a.h.name, b.h.name)).map(r => r.h.id);
}

// Botões de cada casa: um por estado (tocar no que está marcado volta a "por verificar") e a nota.
export function marks(it, h, ch) {
  const st = ch?.status || null;
  return html`<div class="v-marks n${it.manual.length}" role="group" aria-label="${it.label}: ${h.name}">
    ${it.manual.map(k => html`<button class="vm vm-${k}" type="button" data-action="a-mark" data-house="${h.id}" data-item="${it.key}" data-status="${k}" aria-pressed="${String(st === k)}" title="${STATUS[k].label}">${STATUS[k].short || STATUS[k].label}</button>`)}
    <button class="vm vm-note${ch?.note ? ' has' : ''}" type="button" data-action="a-note" data-house="${h.id}" data-item="${it.key}" aria-label="${ch?.note ? 'Alterar a nota' : 'Escrever uma nota'}: ${h.name}" title="${ch?.note ? 'Alterar a nota' : 'Escrever uma nota'}">${icon('pencil', 'ico sm')}</button>
  </div>`;
}

const noteLine = (note, q = '') => (note ? html`<span class="v-note">${icon('message', 'ico xs')}<span>${highlight(note, q)}</span></span>` : '');

// Tamanho da placa AL de uma casa: botão que abre a escolha (página da Placa AL).
const plateButton = h => html`<button class="v-plate${PLATES[h.al_plate] ? '' : ' none'}" type="button" data-action="a-plate" data-house="${h.id}" aria-label="${plateText(h.al_plate)}: ${h.name}. Escolher o tamanho" title="Escolher o tamanho da placa">${plateText(h.al_plate)}${icon('pencil', 'ico xs')}</button>`;

function itemRow(c, it, r) {
  const ch = r.checks.get(it.key);
  const picked = c.sel.has(r.h.id);
  const sub = [cleanZone(r.h.zone), r.h.al_number].filter(Boolean).join(' · ');
  return html`<div class="vrow${picked ? ' picked' : ''}">
    <label class="v-pick"><input type="checkbox" data-pick="${r.h.id}"${picked ? raw(' checked') : ''} aria-label="Escolher ${r.h.name}"></label>
    <div class="v-main">
      <a class="v-t" href="${c.full ? `#alojamentos/casa-${r.h.id}` : `#casa-${r.h.id}`}">${highlight(r.h.name, c.f.q)}</a>
      ${sub ? html`<span class="v-s">${highlight(sub, c.f.q)}</span>` : ''}
      ${it.key === PLATE_ITEM ? plateButton(r.h) : ''}
      ${noteLine(ch?.note, c.f.q)}
    </div>
    ${marks(it, r.h, ch)}
  </div>`;
}

export function itemList(c) {
  const it = ITEM[c.item];
  const byId = new Map(c.rows.map(r => [r.h.id, r]));
  const list = c.ids.map(hid => byId.get(hid)).filter(Boolean);
  if (!list.length) return html`<p class="empty">Nenhuma casa com estes filtros.</p>`;
  const all = list.every(r => c.sel.has(r.h.id));
  return html`<div class="v-listhead">
    <label class="check"><input type="checkbox" data-pick-all${all ? raw(' checked') : ''}> ${list.length === 1 ? 'Escolher a casa' : `Escolher as ${list.length} casas`}</label>
    <span class="meta">Escolha várias para marcar de uma vez</span>
  </div>
  <div class="vrows">${list.map(r => itemRow(c, it, r))}</div>`;
}

export function statusChips(c) {
  const it = ITEM[c.item];
  const n = itemProgress(c.rows, it.key);
  return html`${STATUS_FILTERS.filter(([k]) => k === 'todas' || k === 'none' || it.manual.includes(k)).map(([k, l]) => html`<button class="chip" type="button" data-action="a-vstatus" data-key="${k}" aria-pressed="${String(c.f.status === k)}">${l}<span class="chip-n">${k === 'todas' ? n.total : n[k]}</span></button>`)}`;
}

export function bulkBar(c) {
  const it = ITEM[c.item];
  const n = c.sel.size;
  return html`<div class="wrap bb-in">
    <div class="bb-top">
      <span class="bb-n"><b>${n}</b> ${n === 1 ? 'casa escolhida' : 'casas escolhidas'}</span>
      <button class="btn btn-sm btn-ghost btn-icon bb-x" type="button" data-action="a-unpick" aria-label="Deixar de escolher" title="Deixar de escolher">${icon('x', 'ico sm')}</button>
    </div>
    <div class="bb-acts">
      ${it.manual.map(k => html`<button class="btn btn-sm bb-b vm-${k}" type="button" data-action="a-bulk" data-status="${k}">${STATUS[k].label}</button>`)}
      <button class="btn btn-sm btn-ghost" type="button" data-action="a-bulk" data-status="">Por verificar</button>
      <button class="btn btn-sm btn-ghost" type="button" data-action="a-bulk-note">${icon('message', 'ico sm')}Nota</button>
      ${it.key === PLATE_ITEM ? html`<button class="btn btn-sm btn-ghost" type="button" data-action="a-bulk-plate">Tamanho</button>` : ''}
    </div>
  </div>`;
}

// Filtro do tamanho da placa (página da Placa AL), com o número de casas de cada tamanho.
export function plateOptions(c) {
  const n = { pequena: 0, grande: 0, none: 0 };
  for (const r of c.rows) n[PLATES[r.h.al_plate] ? r.h.al_plate : 'none']++;
  return html`<option value="">Todos os tamanhos</option>
    ${[...Object.keys(PLATES), 'none'].map(k => html`<option value="${k}"${c.f.plate === k ? raw(' selected') : ''}>${plateText(k === 'none' ? null : k)} (${n[k]})</option>`)}`;
}

// c: { item, rows, full, base, f, sel, ids }
export function renderItemPage(c) {
  const it = ITEM[c.item];
  const n = itemProgress(c.rows, it.key);
  const zones = zonesOf(c.rows.map(r => r.h));
  const noZone = c.rows.filter(r => !cleanZone(r.h.zone)).length;
  const choices = itemsFor(c.full);
  return html`<a class="back" href="#${c.base}">${icon('arrow-left', 'ico sm')}Todos os itens</a>
  <div class="page-head" style="margin-top:12px">
    <div><span class="pill">${GROUPS[it.group]}</span><h1>${it.label}</h1>
      <p class="sub" id="vSub">${progressText(n)}</p></div>
    <div class="actions"><select class="inline" id="vItem" aria-label="Mudar de item">
      ${(c.full ? ['doc', 'casa'] : ['casa']).map(g => html`<optgroup label="${GROUPS[g]}">${choices.filter(x => x.group === g).map(x => html`<option value="${x.key}"${x.key === it.key ? raw(' selected') : ''}>${x.label}${x.key === 'seguro' ? ' (página dos seguros)' : ''}</option>`)}</optgroup>`)}
    </select></div>
  </div>
  <div id="vBar" class="v-bar">${progressBar(n)}</div>
  ${it.urgent ? html`<p class="v-hint">${icon('alert', 'ico xs')}Item urgente: em falta ou a corrigir deixa a casa urgente.</p>` : it.hint ? html`<p class="v-hint">${it.hint}</p>` : ''}
  <div class="toolbar">
    <label class="search">${icon('search')}<input id="vSearch" type="search" value="${c.f.q}" placeholder="Pesquisar por casa, zona, nº de registo ou nota" aria-label="Pesquisar casas" autocomplete="off"></label>
    ${zones.length ? html`<select class="inline" id="vZone" aria-label="Zona"><option value="">Todas as zonas</option>
      ${zones.map(z => html`<option value="${z.zone}"${c.f.zone === z.zone ? raw(' selected') : ''}>${z.zone} (${z.n})</option>`)}
      ${noZone ? html`<option value="${NO_ZONE}"${c.f.zone === NO_ZONE ? raw(' selected') : ''}>Sem zona (${noZone})</option>` : ''}</select>` : ''}
    ${it.key === PLATE_ITEM ? html`<select class="inline" id="vPlate" aria-label="Tamanho da placa">${plateOptions(c)}</select>` : ''}
  </div>
  <div class="chips v-chips" id="vChips" role="group" aria-label="Mostrar">${statusChips(c)}</div>
  <section class="card v-card" id="vList">${itemList(c)}</section>
  <div class="bulkbar" id="vBulk"${c.sel.size ? '' : raw(' hidden')}>${c.sel.size ? bulkBar(c) : ''}</div>`;
}

/* ---------- ficha de uma casa: um item por linha ---------- */

// Linha de um item numa casa, com os botões. Em falta ou a corrigir: atalho para criar uma tarefa.
// sub: texto por baixo do nome (por exemplo, o número de registo); extra: botão a mais ao lado do atalho.
// Na Placa AL, o tamanho da placa (por baixo do nome) e o botão para o escolher.
export function checkRow(h, it, ch, { task = true, sub = '', extra = '' } = {}) {
  const st = ch?.status || null;
  const problem = st === 'falta' || st === 'corrigir';
  if (it.key === PLATE_ITEM) {
    sub = plateText(h.al_plate);
    extra = html`${extra}<button class="link c-task" type="button" data-action="a-plate" data-house="${h.id}">${icon('pencil', 'ico xs')}${PLATES[h.al_plate] ? 'Mudar o tamanho' : 'Escolher o tamanho'}</button>`;
  }
  const acts = html`${problem && task ? html`<button class="link c-task" type="button" data-action="new-task" data-house="${h.id}" data-title="${problemText({ key: it.key, status: st })}">${icon('plus', 'ico xs')}Criar tarefa</button>` : ''}${extra}`;
  return html`<div class="crow">
    <div class="c-main">
      <span class="c-t">${it.label}${it.urgent ? html`<span class="c-urg" title="Item urgente">${icon('alert', 'ico xs')}</span>` : ''}</span>
      ${sub ? html`<span class="v-s">${sub}</span>` : ''}
      ${noteLine(ch?.note)}
      ${String(acts) ? html`<span class="c-acts">${acts}</span>` : ''}
    </div>
    ${marks(it, h, ch)}
  </div>`;
}

export function checkRows(h, checks, keys, opts) {
  return html`<div class="crows">${keys.map(k => checkRow(h, ITEM[k], checks.get(k), opts))}</div>`;
}

/* ---------- janelas ---------- */

// Escolha do tamanho da placa AL (na janela da marca e na do tamanho). `current` undefined: nenhum escolhido.
const plateChoice = current => html`<fieldset class="choice mark-choice"><legend>Tamanho da placa</legend>
  ${[...Object.keys(PLATES), ''].map(k => html`<label><input type="radio" name="plate" value="${k}"${current !== undefined && (PLATES[current] ? current : '') === k ? raw(' checked') : ''}>
    <span>${k ? PLATES[k] : 'Por indicar'}</span></label>`)}
</fieldset>`;
const pickedPlate = m => m.querySelector('input[name=plate]:checked')?.value || null;

// Marca e nota de um item numa casa (quadro das casas). Na Placa AL, também o tamanho da placa.
export function openMarkModal(h, it, ch, save) {
  const st = ch?.status || '';
  const plate = it.key === PLATE_ITEM;
  const m = openModal(html`${modalHead(it.label, h.name)}
    <form class="modal-b" id="markForm" novalidate>
      <div class="form-error" hidden></div>
      <fieldset class="choice mark-choice"><legend>Estado</legend>
        ${[...it.manual, ''].map(k => html`<label><input type="radio" name="status" value="${k}"${st === k ? raw(' checked') : ''}>
          <span class="st ${k ? STATUS[k].cls : 'none'}">${k ? STATUS[k].label : 'Por verificar'}</span></label>`)}
      </fieldset>
      ${plate ? plateChoice(h.al_plate ?? null) : ''}
      ${field('Nota', 'note', { type: 'textarea', value: ch?.note || '', full: true, attrs: 'maxlength="300"', placeholder: 'Ex.: Pedi ao proprietário; falta o sinal na cozinha…' })}
    </form>
    <div class="modal-f">
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="markSave">${icon('check', 'ico sm')}Guardar</button>
    </div>`, { submit: () => go(), focus: false });
  const btn = m.querySelector('#markSave');
  // O tamanho só vai se mudou (não se apaga o que outra pessoa escolheu entretanto).
  const go = () => save({
    status: m.querySelector('input[name=status]:checked')?.value || null, note: m.querySelector('#f-note').value.trim(),
    ...(plate && pickedPlate(m) !== (h.al_plate ?? null) ? { plate: pickedPlate(m) } : {}),
  }, btn);
  btn.addEventListener('click', go);
}

// Tamanho da placa AL, numa casa ou em várias (`current`: o tamanho que a casa tem; nas várias, undefined: nada escolhido).
export function openPlateModal(sub, current, save) {
  const m = openModal(html`${modalHead('Tamanho da placa AL', sub)}
    <form class="modal-b" id="plateForm" novalidate>
      <div class="form-error" hidden></div>
      ${plateChoice(current)}
    </form>
    <div class="modal-f">
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="plateSave">${icon('check', 'ico sm')}Guardar</button>
    </div>`, { submit: () => go(), focus: false });
  const btn = m.querySelector('#plateSave');
  const go = () => {
    if (!m.querySelector('input[name=plate]:checked')) { showFormError('Escolha o tamanho da placa.'); return; }
    save(pickedPlate(m), btn);
  };
  btn.addEventListener('click', go);
}

// Nota de um item, numa casa ou em várias.
export function openNoteModal(title, sub, note, save) {
  const m = openModal(html`${modalHead(title, sub)}
    <form class="modal-b" id="noteForm" novalidate>
      <div class="form-error" hidden></div>
      ${field('Nota', 'note', { type: 'textarea', value: note || '', full: true, attrs: 'maxlength="300"', placeholder: 'Ex.: Pedi ao proprietário; comprar na próxima ida…' })}
    </form>
    <div class="modal-f">
      ${note ? html`<button class="btn btn-danger left" type="button" id="noteClear">${icon('trash', 'ico sm')}Apagar a nota</button>` : ''}
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="noteSave">${icon('check', 'ico sm')}Guardar</button>
    </div>`, { submit: () => go() });
  const btn = m.querySelector('#noteSave');
  const go = () => save(m.querySelector('#f-note').value.trim(), btn);
  btn.addEventListener('click', go);
  m.querySelector('#noteClear')?.addEventListener('click', e => save('', e.currentTarget));
}
