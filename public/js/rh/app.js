// Recursos Humanos (só com acesso total): #rh (trabalhadores), #rh/trabalhador-3 (ficha) e #rh/avisos (lembretes por email).
// Os dados vêm todos de /api/rh (são poucas dezenas de trabalhadores). Os botões têm o prefixo "h-".
import { api, html, icon, toast, confirmDialog, busy, closeModal, openModal, modalHead, field, readForm, showFormError, plural, fmtDate } from '../core.js';
import { buildWorkers, compareRows, ageAt, KINDS, SITUATIONS } from './regras.js';
import { renderWorkers, workerResults, stateChips, workersCsv, emptyWorkersFilter, renderWorker, renderSettings, pickList } from './views.js';

const hr = { data: null, rows: [], filter: emptyWorkersFilter(), settings: null, route: { name: 'rh' } };
let show = async () => {};

export const isHR = name => name === 'rh' || name.startsWith('rh-');

/* ---------- endereços, dados e páginas ---------- */

export function parseHRRoute(h) {
  let m;
  if ((m = h.match(/^rh\/trabalhador-(\d+)$/))) return { name: 'rh-trabalhador', id: Number(m[1]) };
  if (h === 'rh/avisos') return { name: 'rh-avisos' };
  return h === 'rh' || h.startsWith('rh/') ? { name: 'rh' } : null;
}

export async function loadHR(r) {
  hr.route = r;
  if (r.name === 'rh-avisos') { hr.settings = await api('/rh/definicoes'); return; }
  hr.data = await api('/rh');
  hr.rows = buildWorkers(hr.data.workers, hr.data.exams, hr.data.today);
}

const rowOf = wid => hr.rows.find(r => r.w.id === wid) || null;
const current = () => (hr.route.name === 'rh-trabalhador' ? rowOf(hr.route.id) : null);

export function drawHR(r) {
  if (r.name === 'rh-avisos') return renderSettings(hr.settings);
  if (r.name === 'rh-trabalhador') {
    const row = rowOf(r.id);
    return row ? renderWorker(row) : html`<div class="empty-big" style="margin-top:24px">${icon('alert')}<h2>Trabalhador não encontrado</h2><p>Pode ter sido apagado.</p><a class="btn btn-ghost" href="#rh">Voltar aos trabalhadores</a></div>`;
  }
  return renderWorkers(hr.rows, hr.filter);
}

export function hrTitle(r) {
  if (r.name === 'rh-avisos') return 'Avisos dos Recursos Humanos';
  if (r.name === 'rh-trabalhador') return rowOf(r.id)?.w.name || 'Trabalhador';
  return 'Trabalhadores';
}

/* ---------- partes da página que mudam sem a desenhar toda ---------- */

const put = (id, content) => { const el = document.getElementById(id); if (el) el.innerHTML = String(content); };
const redrawList = () => { put('hResults', workerResults(hr.rows, hr.filter)); put('hStates', stateChips(hr.rows, hr.filter)); };

export function hrInput(e) {
  if (e.target.id !== 'hSearch') return false;
  hr.filter.q = e.target.value;
  put('hResults', workerResults(hr.rows, hr.filter));
  return true;
}

export function hrChange(e) {
  if (e.target.id !== 'hSort') return false;
  hr.filter.sort = e.target.value;
  put('hResults', workerResults(hr.rows, hr.filter));
  return true;
}

export function hrSubmit(e) {
  if (e.target.id !== 'hrSettingsForm') return false;
  e.preventDefault();
  saveSettings(e.target);
  return true;
}

async function saveSettings(form) {
  const btn = document.getElementById('hrSettingsSave'), box = form.querySelector('.form-error');
  btn.disabled = true;
  box.hidden = true;
  try {
    await api('/rh/definicoes', { method: 'PUT', body: { recipients: form.querySelector('[name=recipients]').value } });
    toast('Definições guardadas.');
    show({ keepScroll: true });
  } catch (err) { box.textContent = err.message; box.hidden = false; }
  finally { btn.disabled = false; }
}

function download(text, name) {
  const href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

function go(hash) {
  if (location.hash === `#${hash}`) show();
  else location.hash = hash;
}

/* ---------- janelas ---------- */

const today = () => hr.data?.today || new Date().toISOString().slice(0, 10);
const kindOptions = Object.entries(KINDS);
const footer = (id, label) => html`<div class="modal-f">
  <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
  <button class="btn btn-primary" type="button" id="${id}">${icon('check', 'ico sm')}${label}</button>
</div>`;

// Com a data de nascimento, a idade calcula-se (e não se escreve).
function wireAge(m) {
  const birth = m.querySelector('[name=birth_date]'), age = m.querySelector('[name=age]');
  const sync = () => {
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(birth.value);
    age.disabled = ok;
    if (ok) age.value = Math.max(0, ageAt({ birth_date: birth.value }, today()));
  };
  birth.addEventListener('input', sync);
  birth.addEventListener('change', sync);
  sync();
}

// Corpo do pedido para guardar os dados de um trabalhador (também ao mudar só a situação).
const workerBody = (w, age) => ({ name: w.name, birth_date: w.birth_date || '', age: w.birth_date ? '' : age ?? '', job: w.job || '', start_date: w.start_date || '', status: w.status, next_due: w.next_due || '', notes: w.notes || '' });

function workerForm(r = null) {
  const w = r?.w;
  const m = openModal(html`${modalHead(w ? 'Dados do trabalhador' : 'Novo trabalhador', w ? w.name : 'Basta o nome e a idade. Com a última consulta, a próxima calcula-se sozinha.')}
    <form class="modal-b" id="hWorkerForm" novalidate>
      <div class="form-error" hidden></div>
      ${field('Nome', 'name', { value: w?.name, attrs: 'required maxlength="80" autocomplete="off"', placeholder: 'Nome e apelido' })}
      <div class="form-grid">
        ${field('Data de nascimento', 'birth_date', { type: 'date', value: w?.birth_date || '', attrs: `max="${today()}"` })}
        ${field('Idade', 'age', { type: 'number', value: r?.age ?? '', attrs: 'min="14" max="100" step="1" inputmode="numeric"', hint: 'Se não souber a data de nascimento.' })}
        ${field('Função (opcional)', 'job', { value: w?.job || '', attrs: 'maxlength="80"', placeholder: 'Ex.: limpeza, manutenção, escritório' })}
        ${field('Entrada na empresa (opcional)', 'start_date', { type: 'date', value: w?.start_date || '' })}
        ${w ? '' : html`${field('Última consulta (opcional)', 'last_exam', { type: 'date', attrs: `max="${today()}"`, hint: 'A mais recente, se já fez alguma.' })}
        ${field('Tipo', 'last_kind', { options: kindOptions, value: 'periodico' })}`}
        ${w ? field('Situação', 'status', { options: Object.entries(SITUATIONS), value: w.status }) : ''}
        ${field('Próxima consulta até (opcional)', 'next_due', { type: 'date', value: w?.next_due || '', full: true, hint: 'Só se for outra data: a que o médico do trabalho indicou, ou no regresso de uma baixa. Se ficar vazio, calcula-se pela última consulta.' })}
      </div>
      ${field('Notas (opcional)', 'notes', { type: 'textarea', value: w?.notes || '', attrs: 'maxlength="1000"' })}
    </form>
    ${footer('hWorkerSave', w ? 'Guardar' : 'Acrescentar')}`, { submit: () => save() });
  wireAge(m);
  const btn = m.querySelector('#hWorkerSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#hWorkerForm'));
      if (!d.name) throw new Error('Escreva o nome.');
      if (!d.birth_date && !d.age) throw new Error('Indique a data de nascimento ou a idade.');
      await busy(btn, async () => {
        const res = await api(w ? `/rh/trabalhadores/${w.id}` : '/rh/trabalhadores', { method: w ? 'PUT' : 'POST', body: d });
        closeModal();
        toast(w ? 'Dados guardados.' : `${d.name} acrescentado.`);
        if (w) await show({ keepScroll: true });
        else go(`rh/trabalhador-${res.id}`);
      });
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Consultas de vários trabalhadores de uma vez (por exemplo, todos os que foram à clínica no mesmo dia).
function examsForm() {
  const rows = hr.rows.filter(r => r.state !== 'saiu').sort(compareRows);
  const m = openModal(html`${modalHead('Registar consultas', 'Escolha quem fez a consulta de medicina do trabalho. A próxima de cada um calcula-se sozinha.')}
    <form class="modal-b" id="hExamsForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Data da consulta', 'date', { type: 'date', value: today(), attrs: `max="${today()}" required` })}
        ${field('Tipo', 'kind', { options: kindOptions, value: 'periodico' })}
      </div>
      ${field('Notas (opcional)', 'notes', { attrs: 'maxlength="500"', placeholder: 'Ex.: clínica ou médico' })}
      <div class="rh-pickhead"><span class="rh-picklabel">Quem fez a consulta</span><button class="link" type="button" id="hPickAll">Escolher todos</button></div>
      <div class="rh-picks" role="group" aria-label="Quem fez a consulta">${pickList(rows)}</div>
    </form>
    ${footer('hExamsSave', 'Registar')}`, { submit: () => save(), wide: true });
  const btn = m.querySelector('#hExamsSave');
  const picked = () => [...m.querySelectorAll('[name=worker]:checked')].map(i => Number(i.value));
  const label = () => {
    const n = picked().length;
    btn.lastChild.textContent = n ? `Registar ${plural(n, 'consulta', 'consultas')}` : 'Registar';
    m.querySelector('#hPickAll').textContent = n === rows.length ? 'Tirar todos' : 'Escolher todos';
  };
  m.querySelector('.rh-picks').addEventListener('change', label);
  m.querySelector('#hPickAll').addEventListener('click', () => {
    const all = picked().length !== rows.length;
    m.querySelectorAll('[name=worker]').forEach(i => { i.checked = all; });
    label();
  });
  async function save() {
    try {
      const d = readForm(m.querySelector('#hExamsForm'));
      const ids = picked();
      if (!d.date) throw new Error('Indique a data da consulta.');
      if (!ids.length) throw new Error('Escolha quem fez a consulta.');
      await busy(btn, async () => {
        await api('/rh/consultas', { method: 'POST', body: { date: d.date, kind: d.kind, notes: d.notes, worker_ids: ids } });
        closeModal();
        toast(ids.length === 1 ? 'Consulta registada.' : `${ids.length} consultas registadas.`);
        await show({ keepScroll: true });
      }, 'A registar…');
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Consulta de um trabalhador (na ficha). Quem está de baixa e fez a consulta do regresso pode voltar logo a «A trabalhar».
function examForm(r) {
  const leave = r.w.status === 'baixa';
  const m = openModal(html`${modalHead('Registar consulta', r.w.name)}
    <form class="modal-b" id="hExamForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Data da consulta', 'date', { type: 'date', value: today(), attrs: `max="${today()}" required` })}
        ${field('Tipo', 'kind', { options: kindOptions, value: leave ? 'ocasional' : 'periodico' })}
      </div>
      ${field('Notas (opcional)', 'notes', { attrs: 'maxlength="500"', placeholder: 'Ex.: clínica ou médico' })}
      ${field('Próxima consulta até (opcional)', 'next_due', { type: 'date', hint: 'Só se o médico do trabalho indicar outra data. Se ficar vazio, é daqui a 1 ou 2 anos, conforme a idade.' })}
      ${leave ? html`<label class="check"><input type="checkbox" name="back" value="1" checked> Voltou ao trabalho (deixa de estar de baixa)</label>` : ''}
    </form>
    ${footer('hExamSave', 'Registar')}`, { submit: () => save() });
  const btn = m.querySelector('#hExamSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#hExamForm'));
      if (!d.date) throw new Error('Indique a data da consulta.');
      await busy(btn, async () => {
        await api('/rh/consultas', { method: 'POST', body: { date: d.date, kind: d.kind, notes: d.notes, next_due: d.next_due, worker_ids: [r.w.id] } });
        if (leave && d.back) {
          await api(`/rh/trabalhadores/${r.w.id}`, { method: 'PUT', body: { ...workerBody(r.w, r.age), status: 'ativo', next_due: d.next_due || '' } });
        }
        closeModal();
        toast('Consulta registada.');
        await show({ keepScroll: true });
      }, 'A registar…');
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

function examEditForm(e) {
  const m = openModal(html`${modalHead('Corrigir a consulta', current()?.w.name || '')}
    <form class="modal-b" id="hExamEditForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Data da consulta', 'date', { type: 'date', value: e.date, attrs: `max="${today()}" required` })}
        ${field('Tipo', 'kind', { options: kindOptions, value: e.kind })}
      </div>
      ${field('Notas (opcional)', 'notes', { value: e.notes || '', attrs: 'maxlength="500"' })}
    </form>
    ${footer('hExamEditSave', 'Guardar')}`, { submit: () => save() });
  const btn = m.querySelector('#hExamEditSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#hExamEditForm'));
      if (!d.date) throw new Error('Indique a data da consulta.');
      await busy(btn, async () => {
        await api(`/rh/consultas/${e.id}`, { method: 'PUT', body: d });
        closeModal();
        toast('Consulta corrigida.');
        await show({ keepScroll: true });
      });
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

const examOf = el => current()?.exams.find(e => e.id === Number(el.dataset.id));

export const hrActions = {
  'h-new': () => workerForm(),
  'h-edit': () => { const r = current(); if (r) workerForm(r); },
  'h-exams': () => examsForm(),
  'h-exam': () => { const r = current(); if (r) examForm(r); },
  'h-exam-edit': el => { const e = examOf(el); if (e) examEditForm(e); },
  'h-exam-del': async el => {
    const e = examOf(el);
    if (!e || !await confirmDialog({ title: 'Apagar esta consulta?', text: `A consulta de ${fmtDate(e.date)} deixa de contar. A próxima volta a ser calculada pela consulta anterior.` })) return;
    try { await api(`/rh/consultas/${e.id}`, { method: 'DELETE' }); toast('Consulta apagada.'); }
    catch (err) { toast(err.message, true); }
    show({ keepScroll: true });
  },
  'h-delete': async () => {
    const r = current();
    if (!r || !await confirmDialog({
      title: `Apagar ${r.w.name}?`,
      text: 'Só para um registo feito por engano: apaga o trabalhador e as consultas dele. Se a pessoa saiu da empresa, mude a situação para «Saiu da empresa» em «Editar» (fica guardado).',
    })) return;
    try { await api(`/rh/trabalhadores/${r.w.id}`, { method: 'DELETE' }); toast('Trabalhador apagado.'); go('rh'); }
    catch (err) { toast(err.message, true); }
  },
  'h-state': el => { hr.filter.state = el.dataset.state || ''; redrawList(); },
  'h-clear': () => {
    hr.filter = { ...emptyWorkersFilter(), sort: hr.filter.sort };
    const search = document.getElementById('hSearch');
    if (search) search.value = '';
    redrawList();
  },
  'h-csv': () => download(workersCsv(hr.rows, hr.filter), `trabalhadores-${today()}.csv`),
  'h-test-email': async el => {
    el.disabled = true;
    try { await api('/rh/definicoes/teste', { method: 'POST' }); toast(`Email de teste enviado para ${hr.settings.settings.recipients}.`); }
    catch (err) { toast(err.message, true); }
    finally { el.disabled = false; }
  },
};

// A aplicação dá a função que volta a desenhar a página atual.
export function initHR(fn) { show = fn; }
