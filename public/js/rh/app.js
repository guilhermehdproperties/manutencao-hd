// Recursos Humanos (para quem tem esta área): #rh (painel), #rh/trabalhadores (lista), #rh/trabalhador-3 (ficha) e #rh/avisos
// (lembretes por email). Os dados vêm todos de /api/rh (são poucas dezenas de trabalhadores). Os botões têm o prefixo "h-".
import { api, html, icon, toast, confirmDialog, busy, closeModal, openModal, modalHead, field, readForm, showFormError, plural, fmtDate } from '../core.js';
import { buildWorkers, compareRows, ageAt, bookedOf, KINDS, SITUATIONS, EXAM_STATUS } from './regras.js';
import { renderPanel, renderWorkers, workerResults, stateChips, workersCsv, emptyWorkersFilter, renderWorker, renderSettings, pickList } from './views.js';

const hr = { data: null, rows: [], filter: emptyWorkersFilter(), settings: null, route: { name: 'rh' } };
let show = async () => {};

export const isHR = name => name === 'rh' || name.startsWith('rh-');

/* ---------- endereços, dados e páginas ---------- */

export function parseHRRoute(h) {
  let m;
  if ((m = h.match(/^rh\/trabalhador-(\d+)$/))) return { name: 'rh-trabalhador', id: Number(m[1]) };
  if (h === 'rh/trabalhadores') return { name: 'rh-trabalhadores' };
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
const today = () => hr.data?.today || new Date().toISOString().slice(0, 10);

export function drawHR(r) {
  if (r.name === 'rh-avisos') return renderSettings(hr.settings);
  if (r.name === 'rh-trabalhador') {
    const row = rowOf(r.id);
    return row ? renderWorker(row, today()) : html`<div class="empty-big" style="margin-top:24px">${icon('alert')}<h2>Trabalhador não encontrado</h2><p>Pode ter sido apagado.</p><a class="btn btn-ghost" href="#rh/trabalhadores">Voltar aos trabalhadores</a></div>`;
  }
  if (r.name === 'rh-trabalhadores') return renderWorkers(hr.rows, hr.filter, today());
  return renderPanel(hr.rows, today());
}

export function hrTitle(r) {
  if (r.name === 'rh-avisos') return 'Avisos dos Recursos Humanos';
  if (r.name === 'rh-trabalhador') return rowOf(r.id)?.w.name || 'Trabalhador';
  if (r.name === 'rh-trabalhadores') return 'Trabalhadores';
  return 'Recursos Humanos';
}

/* ---------- partes da página que mudam sem a desenhar toda ---------- */

const put = (id, content) => { const el = document.getElementById(id); if (el) el.innerHTML = String(content); };
const redrawList = () => { put('hResults', workerResults(hr.rows, hr.filter, today())); put('hStates', stateChips(hr.rows, hr.filter)); };

export function hrInput(e) {
  if (e.target.id !== 'hSearch') return false;
  hr.filter.q = e.target.value;
  put('hResults', workerResults(hr.rows, hr.filter, today()));
  return true;
}

export function hrChange(e) {
  if (e.target.id !== 'hSort') return false;
  hr.filter.sort = e.target.value;
  put('hResults', workerResults(hr.rows, hr.filter, today()));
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

const kindOptions = Object.entries(KINDS);
const footer = (id, label) => html`<div class="modal-f">
  <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
  <button class="btn btn-primary" type="button" id="${id}">${icon('check', 'ico sm')}${label}</button>
</div>`;
const backCheck = html`<label class="check"><input type="checkbox" name="back" value="1" checked> Voltou ao trabalho (deixa de estar de baixa)</label>`;
const nextField = () => field('Próxima consulta até (opcional)', 'next_due', { type: 'date', hint: 'Só se o médico do trabalho indicar outra data. Se ficar vazio, é daqui a 1 ou 2 anos, conforme a idade.' });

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

// Escolher trabalhadores numa lista, com «Escolher todos»; o botão de guardar diz quantos. Devolve quem está escolhido.
function wirePicks(m, btn, label) {
  const boxes = () => [...m.querySelectorAll('[name=worker]:not(:disabled)')];
  const picked = () => boxes().filter(i => i.checked).map(i => Number(i.value));
  const update = () => {
    const n = picked().length;
    btn.lastChild.textContent = label(n);
    m.querySelector('#hPickAll').textContent = n && n === boxes().length ? 'Tirar todos' : 'Escolher todos';
  };
  m.querySelector('.rh-picks').addEventListener('change', update);
  m.querySelector('#hPickAll').addEventListener('click', () => {
    const all = picked().length !== boxes().length;
    boxes().forEach(i => { i.checked = all; });
    update();
  });
  update();
  return picked;
}

// Marcar consultas: de vários trabalhadores de uma vez (por exemplo, todos os que vão à clínica no mesmo dia) ou de um só
// (`one`). Quem já tem uma consulta marcada não se pode escolher: altera-se essa consulta.
function bookForm(one = null) {
  const rows = hr.rows.filter(r => r.state !== 'saiu').sort(compareRows);
  const off = r => { const b = bookedOf(r); return b ? `Já tem consulta marcada para ${fmtDate(b.date)}` : ''; };
  const leave = one?.w.status === 'baixa';
  const m = openModal(html`${modalHead(one ? 'Marcar consulta' : 'Marcar consultas', one ? one.w.name : 'Escolha o dia e quem vai à consulta de medicina do trabalho. Até ao dia marcado, não saem avisos.')}
    <form class="modal-b" id="hBookForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Dia da consulta', 'date', { type: 'date', attrs: `min="${today()}" required` })}
        ${field('Hora (opcional)', 'time', { type: 'time' })}
        ${field('Local (opcional)', 'place', { attrs: 'maxlength="80"', placeholder: 'Ex.: clínica ou morada' })}
        ${field('Tipo', 'kind', { options: kindOptions, value: leave ? 'ocasional' : 'periodico' })}
      </div>
      ${field('Notas (opcional)', 'notes', { attrs: 'maxlength="500"' })}
      ${one ? '' : html`<div class="rh-pickhead"><span class="rh-picklabel">Quem vai à consulta</span><button class="link" type="button" id="hPickAll">Escolher todos</button></div>
      <div class="rh-picks" role="group" aria-label="Quem vai à consulta">${pickList(rows, today(), { off })}</div>`}
    </form>
    ${footer('hBookSave', 'Marcar')}`, { submit: () => save(), wide: !one });
  const btn = m.querySelector('#hBookSave');
  const picked = one ? () => [one.w.id] : wirePicks(m, btn, n => (n ? `Marcar ${plural(n, 'consulta', 'consultas')}` : 'Marcar'));
  async function save() {
    try {
      const d = readForm(m.querySelector('#hBookForm'));
      const ids = picked();
      if (!d.date) throw new Error('Indique o dia da consulta.');
      if (!ids.length) throw new Error('Escolha quem vai à consulta.');
      await busy(btn, async () => {
        await api('/rh/consultas', { method: 'POST', body: { ...d, status: 'marcada', worker_ids: ids } });
        closeModal();
        toast(ids.length === 1 ? `Consulta marcada para ${fmtDate(d.date)}.` : `${ids.length} consultas marcadas para ${fmtDate(d.date)}.`);
        await show({ keepScroll: true });
      }, 'A marcar…');
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Consultas feitas de vários trabalhadores de uma vez (por exemplo, todos os que foram à clínica no mesmo dia).
// Quem tinha uma consulta marcada fica com essa consulta como feita.
function doneBatchForm() {
  const rows = hr.rows.filter(r => r.state !== 'saiu').sort(compareRows);
  const m = openModal(html`${modalHead('Registar consultas feitas', 'Escolha quem fez a consulta de medicina do trabalho. A próxima de cada um calcula-se sozinha. Quem tinha consulta marcada fica com essa consulta como feita.')}
    <form class="modal-b" id="hExamsForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Data da consulta', 'date', { type: 'date', value: today(), attrs: `max="${today()}" required` })}
        ${field('Tipo', 'kind', { options: kindOptions, value: 'periodico' })}
      </div>
      ${field('Notas (opcional)', 'notes', { attrs: 'maxlength="500"', placeholder: 'Ex.: clínica ou médico' })}
      <div class="rh-pickhead"><span class="rh-picklabel">Quem fez a consulta</span><button class="link" type="button" id="hPickAll">Escolher todos</button></div>
      <div class="rh-picks" role="group" aria-label="Quem fez a consulta">${pickList(rows, today())}</div>
    </form>
    ${footer('hExamsSave', 'Registar')}`, { submit: () => save(), wide: true });
  const btn = m.querySelector('#hExamsSave');
  const picked = wirePicks(m, btn, n => (n ? `Registar ${plural(n, 'consulta', 'consultas')}` : 'Registar'));
  async function save() {
    try {
      const d = readForm(m.querySelector('#hExamsForm'));
      const ids = picked();
      if (!d.date) throw new Error('Indique a data da consulta.');
      if (!ids.length) throw new Error('Escolha quem fez a consulta.');
      await busy(btn, async () => {
        await api('/rh/consultas', { method: 'POST', body: { date: d.date, kind: d.kind, notes: d.notes, status: 'feita', worker_ids: ids } });
        closeModal();
        toast(ids.length === 1 ? 'Consulta registada.' : `${ids.length} consultas registadas.`);
        await show({ keepScroll: true });
      }, 'A registar…');
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Consulta feita de um trabalhador (na ficha), sem estar marcada. Quem está de baixa e fez a consulta do regresso pode
// voltar logo a «A trabalhar».
function examForm(r) {
  const leave = r.w.status === 'baixa';
  const m = openModal(html`${modalHead('Registar consulta feita', r.w.name)}
    <form class="modal-b" id="hExamForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Data da consulta', 'date', { type: 'date', value: today(), attrs: `max="${today()}" required` })}
        ${field('Tipo', 'kind', { options: kindOptions, value: leave ? 'ocasional' : 'periodico' })}
      </div>
      ${field('Notas (opcional)', 'notes', { attrs: 'maxlength="500"', placeholder: 'Ex.: clínica ou médico' })}
      ${nextField()}
      ${leave ? backCheck : ''}
    </form>
    ${footer('hExamSave', 'Registar')}`, { submit: () => save() });
  const btn = m.querySelector('#hExamSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#hExamForm'));
      if (!d.date) throw new Error('Indique a data da consulta.');
      await busy(btn, async () => {
        await api('/rh/consultas', { method: 'POST', body: { date: d.date, kind: d.kind, notes: d.notes, next_due: d.next_due, back: Boolean(d.back), status: 'feita', worker_ids: [r.w.id] } });
        closeModal();
        toast('Consulta registada.');
        await show({ keepScroll: true });
      }, 'A registar…');
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Uma consulta marcada que foi feita: o dia (o marcado, se já passou), a próxima indicada pelo médico e, para quem
// estava de baixa, o regresso ao trabalho.
function doneForm(e, r) {
  const leave = r.w.status === 'baixa';
  const m = openModal(html`${modalHead('Consulta feita', `${r.w.name} · marcada para ${fmtDate(e.date)}`)}
    <form class="modal-b" id="hDoneForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Data da consulta', 'date', { type: 'date', value: e.date <= today() ? e.date : today(), attrs: `max="${today()}" required` })}
        ${field('Tipo', 'kind', { options: kindOptions, value: e.kind })}
      </div>
      ${field('Notas (opcional)', 'notes', { value: e.notes || '', attrs: 'maxlength="500"' })}
      ${nextField()}
      ${leave ? backCheck : ''}
    </form>
    ${footer('hDoneSave', 'Registar como feita')}`, { submit: () => save() });
  const btn = m.querySelector('#hDoneSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#hDoneForm'));
      if (!d.date) throw new Error('Indique a data da consulta.');
      await busy(btn, async () => {
        await api(`/rh/consultas/${e.id}`, { method: 'PUT', body: { status: 'feita', date: d.date, kind: d.kind, notes: d.notes, next_due: d.next_due, back: Boolean(d.back) } });
        closeModal();
        toast('Consulta registada como feita.');
        await show({ keepScroll: true });
      }, 'A registar…');
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Alterar uma consulta marcada (dia, hora, local) ou corrigir uma consulta já feita ou não feita (também o estado).
function examEditForm(e, r) {
  const booked = e.status === 'marcada';
  const m = openModal(html`${modalHead(booked ? 'Alterar a consulta marcada' : 'Corrigir a consulta', r.w.name)}
    <form class="modal-b" id="hExamEditForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Dia da consulta', 'date', { type: 'date', value: e.date, attrs: 'required' })}
        ${field('Estado', 'status', { options: Object.entries(EXAM_STATUS), value: e.status })}
        ${field('Hora (opcional)', 'time', { type: 'time', value: e.time || '' })}
        ${field('Local (opcional)', 'place', { value: e.place || '', attrs: 'maxlength="80"', placeholder: 'Ex.: clínica ou morada' })}
        ${field('Tipo', 'kind', { options: kindOptions, value: e.kind })}
      </div>
      ${field('Notas (opcional)', 'notes', { value: e.notes || '', attrs: 'maxlength="500"' })}
    </form>
    ${footer('hExamEditSave', 'Guardar')}`, { submit: () => save() });
  const btn = m.querySelector('#hExamEditSave');
  async function save() {
    try {
      const d = readForm(m.querySelector('#hExamEditForm'));
      if (!d.date) throw new Error('Indique o dia da consulta.');
      await busy(btn, async () => {
        await api(`/rh/consultas/${e.id}`, { method: 'PUT', body: d });
        closeModal();
        toast(booked ? 'Consulta alterada.' : 'Consulta corrigida.');
        await show({ keepScroll: true });
      });
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
}

// Pedido depois de uma confirmação; a página volta a ser desenhada no fim.
async function confirmed(question, request, done) {
  if (!await confirmDialog(question)) return;
  try { await request(); toast(done); }
  catch (err) { toast(err.message, true); }
  show({ keepScroll: true });
}

// A consulta (e o trabalhador) de um botão com data-id: procura-se em todos, porque o painel mostra consultas de vários.
function examOf(el) {
  const eid = Number(el.dataset.id);
  for (const r of hr.rows) {
    const e = r.exams.find(x => x.id === eid);
    if (e) return { e, r };
  }
  return { e: null, r: null };
}

export const hrActions = {
  'h-new': () => workerForm(),
  'h-edit': () => { const r = current(); if (r) workerForm(r); },
  'h-book': el => {
    const r = el.dataset.worker ? rowOf(Number(el.dataset.worker)) : null;
    if (r && bookedOf(r)) { toast(`${r.w.name} já tem uma consulta marcada para ${fmtDate(bookedOf(r).date)}.`, true); return; }
    bookForm(r);
  },
  'h-done-batch': () => doneBatchForm(),
  'h-exam': () => { const r = current(); if (r) examForm(r); },
  'h-exam-done': el => { const { e, r } = examOf(el); if (e) doneForm(e, r); },
  'h-exam-missed': el => {
    const { e, r } = examOf(el);
    if (e) confirmed({
      title: 'A consulta não foi feita?',
      text: `A consulta de ${r.w.name} marcada para ${fmtDate(e.date)} fica registada como não feita, e ${r.w.name} volta a precisar de consulta. Depois, marque outra.`,
      action: 'Não foi feita', danger: false, ico: 'x',
    }, () => api(`/rh/consultas/${e.id}`, { method: 'PUT', body: { status: 'nao_feita' } }), 'Consulta registada como não feita.');
  },
  'h-exam-cancel': el => {
    const { e, r } = examOf(el);
    if (e) confirmed({ title: 'Desmarcar esta consulta?', text: `A consulta de ${r.w.name} marcada para ${fmtDate(e.date)} é apagada.`, action: 'Desmarcar' },
      () => api(`/rh/consultas/${e.id}`, { method: 'DELETE' }), 'Consulta desmarcada.');
  },
  'h-exam-edit': el => { const { e, r } = examOf(el); if (e) examEditForm(e, r); },
  'h-exam-del': el => {
    const { e } = examOf(el);
    if (e) confirmed({ title: 'Apagar esta consulta?', text: `A consulta de ${fmtDate(e.date)} deixa de contar. A próxima volta a ser calculada pela consulta anterior.` },
      () => api(`/rh/consultas/${e.id}`, { method: 'DELETE' }), 'Consulta apagada.');
  },
  'h-all-done': el => {
    const ids = el.dataset.ids.split(',').map(Number);
    confirmed({
      title: `As ${ids.length} consultas foram feitas?`,
      text: 'Ficam registadas como feitas, no dia em que estavam marcadas. A próxima de cada trabalhador calcula-se sozinha. Se alguma não foi feita, use antes os botões de cada uma.',
      action: 'Foram todas feitas', danger: false,
    }, () => api('/rh/consultas/estado', { method: 'POST', body: { ids, status: 'feita' } }), `${ids.length} consultas registadas como feitas.`);
  },
  'h-delete': async () => {
    const r = current();
    if (!r || !await confirmDialog({
      title: `Apagar ${r.w.name}?`,
      text: 'Só para um registo feito por engano: apaga o trabalhador e as consultas dele. Se a pessoa saiu da empresa, mude a situação para «Saiu da empresa» em «Editar» (fica guardado).',
    })) return;
    try { await api(`/rh/trabalhadores/${r.w.id}`, { method: 'DELETE' }); toast('Trabalhador apagado.'); go('rh/trabalhadores'); }
    catch (err) { toast(err.message, true); }
  },
  // Do painel para a lista, com o filtro do número em que se carregou.
  'h-kpi': el => { hr.filter = { ...emptyWorkersFilter(), sort: hr.filter.sort, state: el.dataset.state || '' }; go('rh/trabalhadores'); },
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
