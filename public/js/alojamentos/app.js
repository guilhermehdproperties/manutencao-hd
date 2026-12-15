// Conformidade e seguros (para quem tem essa área): #alojamentos (painel), #alojamentos/casas, #alojamentos/casa-3 (ficha),
// #alojamentos/verificar e #alojamentos/verificar/extintor. Os seguros (#alojamentos/seguros, …/apolices, …/apolice-3,
// …/custos, …/definicoes) estão em seguros/app.js. Verificações da manutenção (equipa e administração da manutenção):
// #verificacoes e #verificacoes/extintor. Os botões têm o prefixo "a-".
import { api, html, icon, toast, confirmDialog, busy, closeModal, openModal, modalHead, field, readForm, showFormError, plural } from '../core.js';
import { store, loadStore, rebuild, patchChecks } from './store.js';
import { ITEM, STATUS, buildHouses, itemProgress, toMarkOk } from './regras.js';
import { renderItems, renderItemPage, filterIds, itemList, statusChips, bulkBar, progressBar, progressText, emptyItemFilter, openMarkModal, openNoteModal } from './marcar.js';
import {
  renderDashboard, renderHousesPage, houseResults, stateChips, filtersToggle, housesCsv, emptyHousesFilter, renderRecord, allOkQuestion, allOkDone,
} from './views.js';
import { INSURANCE_ROUTES, loadInsurance, drawInsurance, insuranceTitle, showCover } from '../seguros/app.js';
import { zoneField, wireZonePicks } from '../forms.js';

const lod = {
  record: null, // ficha aberta: { house, log, maintenance }
  team: null, teamRows: [], // verificações da manutenção: { houses, checks } e o estado de cada casa
  housesFilter: emptyHousesFilter(),
  filtersOpen: false, // telemóvel: filtros das Casas abertos
  itemFilter: emptyItemFilter(), // o filtro fica ao passar de um item para outro (por exemplo, a mesma zona)
  item: null, ids: null, sel: new Set(), // página de um item: casas mostradas (fixas até mudar o filtro) e escolhidas
};
let show = async () => {};
let hooks = {};
const route = () => hooks.route?.() || { name: '' };

export const isLodging = name => name.startsWith('alojamentos') || name.startsWith('verificacoes');

/* ---------- endereços ---------- */

// Endereços antigos dos seguros (emails e notificações já enviados) passam para os novos.
const LEGACY = { seguros: 'alojamentos/seguros', 'seguros/apolices': 'alojamentos/apolices', 'seguros/custos': 'alojamentos/custos', 'seguros/definicoes': 'alojamentos/definicoes' };

function itemRoute(base, key) {
  const full = base === 'alojamentos';
  // O seguro não tem página de item: o estado vem das apólices.
  if (full && key === 'seguro') { history.replaceState(null, '', '#alojamentos/seguros'); return { name: 'alojamentos-seguros' }; }
  if (!ITEM[key] || (!full && ITEM[key].group !== 'casa')) {
    history.replaceState(null, '', full ? '#alojamentos/verificar' : '#verificacoes');
    return { name: full ? 'alojamentos-verificar' : 'verificacoes' };
  }
  return { name: full ? 'alojamentos-item' : 'verificacoes-item', id: key };
}

export function parseLodgingRoute(h) {
  let m;
  if (h.startsWith('seguros')) {
    const to = LEGACY[h] || ((m = h.match(/^seguros\/apolice-(\d+)$/)) ? `alojamentos/apolice-${m[1]}` : null);
    if (!to) return null;
    history.replaceState(null, '', `#${to}`);
    h = to;
  }
  if (h === 'alojamentos') return { name: 'alojamentos' };
  if (h === 'alojamentos/casas') return { name: 'alojamentos-casas' };
  if ((m = h.match(/^alojamentos\/casa-(\d+)$/))) return { name: 'alojamentos-casa', id: Number(m[1]) };
  if (h === 'alojamentos/verificar') return { name: 'alojamentos-verificar' };
  if ((m = h.match(/^alojamentos\/verificar\/(\w+)$/))) return itemRoute('alojamentos', m[1]);
  if ((m = h.match(/^alojamentos\/apolice-(\d+)$/))) return { name: 'alojamentos-apolice', id: Number(m[1]) };
  if ((m = h.match(/^alojamentos\/(seguros|apolices|custos|definicoes)$/))) return { name: `alojamentos-${m[1]}` };
  if (h === 'verificacoes') return { name: 'verificacoes' };
  if ((m = h.match(/^verificacoes\/(\w+)$/))) return itemRoute('verificacoes', m[1]);
  return null;
}

// Quem tem a área Conformidade e seguros marca lá as verificações: as da manutenção levam para lá.
export const fullRouteOf = r => (r.name.startsWith('verificacoes') ? `alojamentos/verificar${r.id ? `/${r.id}` : ''}` : null);

/* ---------- dados e páginas ---------- */

const teamRows = d => buildHouses({ ...d, policies: [] });

export async function loadLodging(r) {
  if (INSURANCE_ROUTES.includes(r.name)) return loadInsurance(r);
  if (r.name.startsWith('verificacoes')) {
    lod.team = await api('/verificacoes');
    lod.teamRows = teamRows(lod.team);
  } else if (r.name === 'alojamentos-casa') {
    const [, rec] = await Promise.all([loadStore(), api(`/alojamentos/casas/${r.id}`)]);
    lod.record = rec;
  } else await loadStore();
  // Página de um item: a lista volta a ser calculada e nada fica escolhido.
  lod.ids = null;
  lod.sel = new Set();
}

function itemContext(r = route()) {
  const full = r.name === 'alojamentos-item';
  const rows = full ? store.rows : lod.teamRows;
  if (lod.item !== r.id) { lod.item = r.id; lod.sel = new Set(); lod.ids = null; }
  if (!lod.ids) lod.ids = filterIds(rows, r.id, lod.itemFilter);
  return { item: r.id, rows, full, base: full ? 'alojamentos/verificar' : 'verificacoes', f: lod.itemFilter, sel: lod.sel, ids: lod.ids };
}

export function drawLodging(r) {
  if (INSURANCE_ROUTES.includes(r.name)) return drawInsurance(r);
  switch (r.name) {
    case 'alojamentos': return renderDashboard(store.data, store.rows);
    case 'alojamentos-casas': return renderHousesPage(store.rows, lod.housesFilter, { open: lod.filtersOpen });
    case 'alojamentos-casa': return renderRecord(store.data, lod.record);
    case 'alojamentos-verificar': return renderItems({ rows: store.rows, full: true, base: 'alojamentos/verificar' });
    case 'verificacoes': return renderItems({ rows: lod.teamRows, full: false, base: 'verificacoes' });
    default: return renderItemPage(itemContext(r));
  }
}

const TITLES = { alojamentos: 'Conformidade e seguros', 'alojamentos-casas': 'Casas da conformidade', 'alojamentos-verificar': 'Verificar', verificacoes: 'Verificações' };

export function lodgingTitle(r) {
  if (INSURANCE_ROUTES.includes(r.name)) return insuranceTitle(r);
  if (r.name === 'alojamentos-casa') return lod.record?.house.name || 'Alojamento';
  if (r.name.endsWith('-item')) return ITEM[r.id]?.label || 'Verificar';
  return TITLES[r.name] || 'Conformidade e seguros';
}

/* ---------- partes da página que mudam sem a desenhar toda ---------- */

const put = (id, content) => { const el = document.getElementById(id); if (el) el.innerHTML = String(content); };

function drawBulk(c) {
  const bar = document.getElementById('vBulk');
  if (!bar) return;
  bar.hidden = !c.sel.size;
  bar.innerHTML = c.sel.size ? String(bulkBar(c)) : '';
}

function redrawItem() {
  const c = itemContext();
  const n = itemProgress(c.rows, c.item);
  put('vSub', progressText(n));
  put('vBar', progressBar(n));
  put('vChips', statusChips(c));
  put('vList', itemList(c));
  drawBulk(c);
}

// Filtro mudado: a lista volta a ser calculada e só ficam escolhidas as casas que se veem.
function refilter() {
  lod.ids = null;
  const c = itemContext();
  for (const hid of [...lod.sel]) if (!c.ids.includes(hid)) lod.sel.delete(hid);
  redrawItem();
}

function redrawHouses({ chips = false } = {}) {
  put('aResults', houseResults(store.rows, lod.housesFilter));
  put('aFiltersBtn', filtersToggle(lod.housesFilter, lod.filtersOpen));
  if (chips) put('aStates', stateChips(store.rows, lod.housesFilter));
}

function go(hash) {
  if (location.hash === `#${hash}`) show();
  else location.hash = hash;
}

function download(text, name) {
  const href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/* ---------- marcar ---------- */

// Verificações da página aberta: na casa da manutenção vêm dessa página; na equipa, das verificações da manutenção.
function checksNow() {
  const r = route();
  if (r.name === 'casa') return hooks.houseChecks?.() || [];
  if (r.name.startsWith('verificacoes')) return lod.team?.checks || [];
  return store.data?.checks || [];
}
const findCheck = (hid, key) => checksNow().find(c => c.house_id === hid && c.item === key) || null;

function houseOf(hid) {
  const r = route();
  const list = r.name === 'casa' ? [hooks.house?.()] : r.name.startsWith('verificacoes') ? lod.team?.houses : store.data?.houses;
  return list?.find(h => h?.id === hid) || { id: hid, name: '' };
}

// Junta as verificações gravadas aos dados que estiverem carregados, sem os pedir outra vez.
function patchLoaded(rows) {
  if (store.data) { patchChecks(store.data.checks, rows); rebuild(); }
  if (lod.team) { patchChecks(lod.team.checks, rows); lod.teamRows = teamRows(lod.team); }
  patchChecks(hooks.houseChecks?.(), rows);
}

async function saveMarks(b) {
  const r = await api('/verificacoes', { method: 'PUT', body: b });
  patchLoaded(r.rows);
  return r;
}

// Depois de marcar: volta a desenhar o que mudou e devolve o foco ao botão (útil com o teclado).
async function afterSave(focus) {
  const r = route();
  if (r.name.endsWith('-item')) redrawItem();
  else if (r.name === 'alojamentos-casas') redrawHouses({ chips: true });
  else {
    // Na ficha, o histórico também mudou.
    if (r.name === 'alojamentos-casa') lod.record = await api(`/alojamentos/casas/${r.id}`).catch(() => lod.record);
    await show({ keepScroll: true, noLoad: true });
  }
  if (focus) document.querySelector(focus)?.focus();
}

const markSel = (hid, key, status) => `[data-action="a-mark"][data-house="${hid}"][data-item="${key}"][data-status="${status}"]`;

// Nota de um item numa casa (ou em várias), com a janela da nota.
function noteFor(houses, it, note, sub, focus) {
  openNoteModal(`Nota: ${it.label}`, sub, note, async (text, btn) => {
    try {
      await busy(btn, async () => {
        const r = await saveMarks({ item: it.key, houses, note: text });
        closeModal();
        if (houses.length > 1) lod.sel.clear();
        toast(houses.length > 1 ? `Nota ${text ? 'guardada' : 'apagada'} em ${plural(r.changed, 'casa', 'casas')}.` : text ? 'Nota guardada.' : 'Nota apagada.');
        await afterSave(focus);
      });
    } catch (err) { showFormError(err.message); }
  });
}

// Nova casa, ou os dados de uma casa (na ficha). A casa é a mesma da manutenção: o nome, a zona e a morada
// mudam também lá. `focus`: o campo a mostrar primeiro (o número de registo, ou as notas do alojamento).
function houseModal(h = null, focus = '') {
  const m = openModal(html`${modalHead(h ? 'Dados da casa' : 'Nova casa', h ? 'O nome, a zona e a morada são os mesmos na manutenção.' : 'A casa fica também na manutenção, com o mesmo nome.')}
    <form class="modal-b" id="alForm" novalidate>
      <div class="form-error" hidden></div>
      ${field('Nome da casa', 'name', { value: h?.name, attrs: 'required maxlength="80" autocomplete="off"', placeholder: 'Ex.: Casa da Praia' })}
      ${zoneField(store.data?.houses || [], h?.zone)}
      ${field('Morada (opcional)', 'address', { value: h?.address, attrs: 'maxlength="200"' })}
      ${field('Número de registo (RNAL)', 'al_number', { value: h?.al_number || '', attrs: 'maxlength="40" autocomplete="off"', placeholder: 'Ex.: 12345/AL', hint: '«12345» ou «12345 AL» ficam «12345/AL».' })}
      ${field('Notas do alojamento', 'al_notes', { type: 'textarea', value: h?.al_notes || '', attrs: 'maxlength="2000"', placeholder: 'Ex.: licença em nome do proprietário, contactos, o que ficou combinado…' })}
    </form>
    <div class="modal-f">
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="alSave">${icon('check', 'ico sm')}${h ? 'Guardar' : 'Criar casa'}</button>
    </div>`, { submit: () => save() });
  wireZonePicks(m);
  const first = focus && m.querySelector(`[name="${focus}"]`);
  if (first) {
    if (matchMedia('(min-width: 861px)').matches) first.focus();
    else first.scrollIntoView({ block: 'center' });
  }
  const btn = m.querySelector('#alSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#alForm'));
      if (!d.name) throw new Error('Escreva o nome da casa.');
      await busy(btn, async () => {
        const r = await api(h ? `/alojamentos/casas/${h.id}` : '/alojamentos/casas', { method: h ? 'PUT' : 'POST', body: d });
        closeModal();
        toast(h ? 'Dados guardados.' : 'Casa criada.');
        // A lista das casas da manutenção (tarefas, orçamentos) também passa a ter a casa como ficou.
        await hooks.reloadMe?.();
        if (h) await show({ keepScroll: true });
        else go(`alojamentos/casa-${r.id}`);
      });
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

export const lodgingActions = {
  // Tocar no estado que já está marcado volta a "por verificar".
  'a-mark': async el => {
    const { item, status } = el.dataset, hid = Number(el.dataset.house);
    const on = el.getAttribute('aria-pressed') === 'true';
    el.disabled = true;
    try {
      await saveMarks({ item, houses: [hid], status: on ? null : status });
      await afterSave(markSel(hid, item, status));
    } catch (err) {
      toast(err.message, true);
      if (el.isConnected) el.disabled = false;
    }
  },
  'a-note': el => {
    const hid = Number(el.dataset.house), it = ITEM[el.dataset.item];
    noteFor([hid], it, findCheck(hid, it.key)?.note || '', houseOf(hid).name, `[data-action="a-note"][data-house="${hid}"][data-item="${it.key}"]`);
  },
  // Quadro das casas: estado e nota de um item numa casa.
  'a-cell': el => {
    const hid = Number(el.dataset.house), it = ITEM[el.dataset.item];
    openMarkModal(houseOf(hid), it, findCheck(hid, it.key), async (v, btn) => {
      try {
        await busy(btn, async () => {
          await saveMarks({ item: it.key, houses: [hid], status: v.status, note: v.note });
          closeModal();
          await afterSave(`[data-action="a-cell"][data-house="${hid}"][data-item="${it.key}"]`);
        });
      } catch (err) { showFormError(err.message); }
    });
  },
  'a-bulk': async el => {
    const it = ITEM[lod.item], ids = [...lod.sel], status = el.dataset.status || null;
    if (!it || !ids.length) return;
    const n = plural(ids.length, 'casa', 'casas');
    if (!await confirmDialog({
      title: `Marcar ${n}`, text: `${it.label}: «${status ? STATUS[status].label : 'Por verificar'}» em ${n}.`, action: 'Marcar', danger: false,
    })) return;
    try {
      const r = await saveMarks({ item: it.key, houses: ids, status });
      lod.sel.clear();
      toast(r.changed ? `Marcado em ${plural(r.changed, 'casa', 'casas')}.` : 'Nada mudou: já estava assim.');
      redrawItem();
    } catch (err) { toast(err.message, true); }
  },
  'a-bulk-note': () => {
    const it = ITEM[lod.item], ids = [...lod.sel];
    if (!it || !ids.length) return;
    noteFor(ids, it, '', `Em ${plural(ids.length, 'casa escolhida', 'casas escolhidas')}. Fica no lugar da nota que já tiverem.`);
  },
  // «Tudo OK» numa casa (quadro, cartões e ficha): pergunta o que muda e marca tudo de uma vez.
  // Vai a lista dos itens da pergunta: o que outra pessoa marcar entretanto não muda sem se ver.
  'a-all-ok': async el => {
    const hid = Number(el.dataset.house), r = store.byId.get(hid);
    const keys = r ? toMarkOk(r.checks) : [];
    if (!keys.length) { toast('Já está tudo OK nesta casa.'); return; }
    if (!await confirmDialog({ ...allOkQuestion(r, keys), action: 'Marcar tudo OK', danger: false })) return;
    if (el.isConnected) el.disabled = true;
    try {
      const res = await api(`/alojamentos/casas/${hid}/tudo-ok`, { method: 'POST', body: { items: keys } });
      patchLoaded(res.rows);
      toast(allOkDone(store.byId.get(hid) || r, res.changed));
      await afterSave(`a[href="#alojamentos/casa-${hid}"]`);
    } catch (err) {
      toast(err.message, true);
      if (el.isConnected) el.disabled = false;
    }
  },
  'a-unpick': () => { lod.sel.clear(); redrawItem(); },
  'a-vstatus': el => { lod.itemFilter.status = el.dataset.key; refilter(); },
  // Casas: estado da casa, limpar filtros e folha para o Excel.
  'a-state': el => { lod.housesFilter.state = el.dataset.state; redrawHouses({ chips: true }); },
  'a-filters': el => {
    lod.filtersOpen = !lod.filtersOpen;
    document.getElementById('aFilters')?.classList.toggle('open', lod.filtersOpen);
    el.setAttribute('aria-expanded', String(lod.filtersOpen));
    put('aFiltersBtn', filtersToggle(lod.housesFilter, lod.filtersOpen));
  },
  'a-clear': () => { lod.housesFilter = { ...emptyHousesFilter(), sort: lod.housesFilter.sort }; show({ keepScroll: true, noLoad: true }); },
  'a-csv': () => download(housesCsv(store.rows, lod.housesFilter), `alojamentos-${store.data.today}.csv`),
  // Painel: números que abrem as casas (ou os seguros) já filtrados.
  'a-houses': el => { lod.housesFilter = { ...emptyHousesFilter(), state: el.dataset.state || '' }; go('alojamentos/casas'); },
  'a-ins': el => { showCover(el.dataset.state); go('alojamentos/seguros'); },
  // Casas: nova casa (a mesma lista da manutenção). Ficha: dados da casa, a abrir no número de registo ou nas notas.
  'a-new-house': () => houseModal(),
  'a-edit-house': el => { if (lod.record?.house) houseModal(lod.record.house, el.dataset.focus); },
};

/* ---------- campos (chamados pelos eventos da aplicação) ---------- */

function pick(hid, on) {
  if (on) lod.sel.add(hid); else lod.sel.delete(hid);
  document.querySelector(`[data-pick="${hid}"]`)?.closest('.vrow')?.classList.toggle('picked', on);
  const all = document.querySelector('[data-pick-all]');
  if (all) all.checked = lod.ids.every(x => lod.sel.has(x));
  drawBulk(itemContext());
}

function pickAll(on) {
  for (const hid of lod.ids) { if (on) lod.sel.add(hid); else lod.sel.delete(hid); }
  put('vList', itemList(itemContext()));
  drawBulk(itemContext());
  document.querySelector('[data-pick-all]')?.focus();
}

const HOUSE_SELECTS = { aZone: 'zone', aItem: 'item', aSeguro: 'seguro', aSeguradora: 'seguradora', aTitular: 'titular', aSort: 'sort' };

export function lodgingChange(e) {
  const t = e.target;
  if (t.matches('[data-pick]')) { pick(Number(t.dataset.pick), t.checked); return true; }
  if (t.matches('[data-pick-all]')) { pickAll(t.checked); return true; }
  if (t.id === 'vItem') { location.hash = t.value === 'seguro' ? 'alojamentos/seguros' : `${itemContext().base}/${t.value}`; return true; }
  if (t.id === 'vZone') { lod.itemFilter.zone = t.value; refilter(); return true; }
  if (HOUSE_SELECTS[t.id]) { lod.housesFilter[HOUSE_SELECTS[t.id]] = t.value; redrawHouses(); return true; }
  return false;
}

// Pesquisas: só se volta a desenhar a lista, para o teclado não fechar no telemóvel.
export function lodgingInput(e) {
  if (e.target.id === 'vSearch') { lod.itemFilter.q = e.target.value; refilter(); return true; }
  if (e.target.id === 'aSearch') { lod.housesFilter.q = e.target.value; redrawHouses(); return true; }
  return false;
}

// A aplicação dá a função que volta a desenhar a página e o acesso à página aberta (e à casa da manutenção).
export function initLodging(fn, h) {
  show = fn;
  hooks = h;
  // Casas: quadro no computador, cartões no telemóvel (ao rodar o tablet ou mudar o tamanho da janela).
  matchMedia('(min-width: 1061px)').addEventListener('change', () => { if (route().name === 'alojamentos-casas') redrawHouses(); });
}
