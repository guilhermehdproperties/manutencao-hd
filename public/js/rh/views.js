// Recursos Humanos: painel (quem tem de marcar consulta, consultas marcadas e por confirmar), lista dos trabalhadores
// (quadro no computador, cartões no telemóvel), ficha de cada um, listas para escolher trabalhadores e página dos avisos.
import { html, raw, icon, fmtDate, plural, norm, highlight } from '../core.js';
import { diffDays } from '../dates.js';
import {
  STATES, STATE_ORDER, URGENT, KINDS, SITUATIONS, EXAM_STATUS, EXAM_CLS, YEARLY_FROM, ADULT_FROM, LONG_LEAVE_DAYS, SOON_DAYS,
  NO_EXAM, ageText, leftText, whyText, whereText, compareRows, bookedOf,
} from './regras.js';

export const stateChip = st => html`<span class="st ${STATES[st].cls}">${STATES[st].label}</span>`;
const opt = (v, label, cur) => html`<option value="${v}"${cur === v ? raw(' selected') : ''}>${label}</option>`;
const periodLabel = r => (r.yearly ? 'Todos os anos' : 'De 2 em 2 anos');
const whyPeriod = r => (r.age === null ? 'sem idade indicada' : r.yearly ? (r.age < ADULT_FROM ? 'menor de 18 anos' : `${YEARLY_FROM} anos ou mais`) : `menos de ${YEARLY_FROM} anos`);
const subLine = r => [ageText(r.age), r.w.job].filter(Boolean).join(' · ');
// Quem está de baixa mas tem consulta marcada aparece como «Marcada»: a baixa fica numa etiqueta.
const leaveTag = r => (r.w.status === 'baixa' && r.state !== 'baixa' ? html`<span class="tag">De baixa</span>` : '');
const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const weekday = day => WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
const RULE = html`<p class="rh-rule">${icon('clock', 'ico sm')}<span>Consulta todos os anos a partir dos ${YEARLY_FROM} anos (e para menores de ${ADULT_FROM}); de 2 em 2 anos para os outros. «Em falta»: sem nenhuma consulta registada. «Em breve»: ${SOON_DAYS} dias ou menos. Avisos por email em <a class="link" href="#rh/avisos">Avisos</a>.</span></p>`;

// Consulta marcada numa linha: "20/12/2026 às 09:30 · Clínica do Parque" (a hora e o local, se houver).
const bookedText = e => `${fmtDate(e.date)}${e.time ? ` às ${e.time}` : ''}${e.place ? ` · ${e.place}` : ''}`;

// Próxima consulta numa linha (cartões e listas para escolher).
export function nextText(r, today) {
  const b = bookedOf(r);
  if (r.state === 'saiu') return 'Saiu da empresa';
  if (r.state === 'confirmar') return `Marcada para ${fmtDate(b.date)}: foi feita?`;
  if (r.state === 'marcada') return `Marcada para ${bookedText(b)} · ${leftText(diffDays(b.date, today))}`;
  if (r.state === 'falta') return 'Marcar já: sem consulta registada';
  if (!r.next.date) return 'Sem data';
  return `Até ${fmtDate(r.next.date)} · ${leftText(r.left)}`;
}

/* ---------- painel ---------- */

const KPIS = [
  ['urgente', 'Urgente', 'open', 'em falta ou em atraso'],
  ['confirmar', 'Por confirmar', 'warn', 'já passou o dia marcado'],
  ['marcada', 'Marcadas', 'brand', 'com consulta marcada'],
  ['breve', 'Em breve', 'warn', `nos próximos ${SOON_DAYS} dias`],
  ['em_dia', 'Em dia', 'done', 'consulta em dia'],
  ['baixa', 'De baixa', 'violet', 'sem avisos'],
];

const nameCell = (r, sub) => html`<span class="dr-t"><a href="#rh/trabalhador-${r.w.id}">${r.w.name}</a><small>${sub}</small></span>`;
const doneButtons = e => html`<button class="btn btn-ghost btn-sm" type="button" data-action="h-exam-done" data-id="${e.id}">${icon('check', 'ico sm')}Feita</button>
  <button class="btn btn-ghost btn-sm" type="button" data-action="h-exam-missed" data-id="${e.id}">${icon('x', 'ico sm')}Não feita</button>`;
const bookButton = r => html`<button class="btn btn-ghost btn-sm" type="button" data-action="h-book" data-worker="${r.w.id}">${icon('calendar', 'ico sm')}Marcar</button>`;
const MAX_ROWS = 8;
const more = (n, state, what) => (n > MAX_ROWS
  ? html`<div class="card-foot"><button class="btn btn-ghost btn-sm" type="button" data-action="h-kpi" data-state="${state}">Ver ${what} (${n})${icon('arrow-right', 'ico sm')}</button></div>` : '');

function urgentCard(list) {
  return html`<section class="card">
    <div class="card-h"><h2>Marcar consulta já</h2><span class="meta">${list.length ? plural(list.length, 'trabalhador', 'trabalhadores') : 'Ninguém'}</span></div>
    ${list.length ? html`<div class="dash-list">${list.slice(0, MAX_ROWS).map(r => html`<div class="dash-row">
        ${nameCell(r, r.state === 'falta' ? 'Sem consulta registada' : `Devia ter sido feita até ${fmtDate(r.next.date)} (${leftText(r.left)})`)}
        <span class="dr-tags">${leaveTag(r)}${stateChip(r.state)}${bookButton(r)}</span>
      </div>`)}</div>${more(list.length, 'urgente', 'todos')}`
      : html`<p class="empty">${icon('check-circle')}Ninguém com consulta em falta ou em atraso.</p>`}
  </section>`;
}

function confirmCard(list) {
  if (!list.length) return '';
  const ids = list.map(r => r.pending[0].id).join(',');
  return html`<section class="card">
    <div class="card-h"><h2>Por confirmar</h2><span class="meta">Já passou o dia marcado: foi feita?</span></div>
    <div class="dash-list">${list.map(r => html`<div class="dash-row">
      ${nameCell(r, `Marcada para ${bookedText(r.pending[0])}`)}
      <span class="dr-tags">${doneButtons(r.pending[0])}</span>
    </div>`)}</div>
    ${list.length > 1 ? html`<div class="card-foot"><button class="btn btn-ghost btn-sm" type="button" data-action="h-all-done" data-ids="${ids}">${icon('check', 'ico sm')}Foram todas feitas</button></div>` : ''}
  </section>`;
}

function bookedCard(list, today) {
  const groups = new Map();
  for (const r of [...list].sort((a, b) => `${a.appt.date} ${a.appt.time || ''}`.localeCompare(`${b.appt.date} ${b.appt.time || ''}`) || a.w.name.localeCompare(b.w.name, 'pt'))) {
    if (!groups.has(r.appt.date)) groups.set(r.appt.date, []);
    groups.get(r.appt.date).push(r);
  }
  const head = day => (day === today ? `Hoje, ${fmtDate(day)}` : `${weekday(day)}, ${fmtDate(day)} · ${leftText(diffDays(day, today))}`);
  return html`<section class="card">
    <div class="card-h"><h2>Consultas marcadas</h2><span class="meta">${list.length ? plural(list.length, 'consulta', 'consultas') : 'Nenhuma'}</span></div>
    ${list.length ? html`${[...groups].map(([day, rows]) => html`<div class="dash-subh">${head(day)}</div>
      <div class="dash-list">${rows.map(r => html`<div class="dash-row">
        ${nameCell(r, [whereText(r.appt), KINDS[r.appt.kind]].filter(Boolean).join(' · '))}
        <span class="dr-tags">${leaveTag(r)}${day === today ? doneButtons(r.appt)
          : html`<button class="btn btn-ghost btn-sm" type="button" data-action="h-exam-edit" data-id="${r.appt.id}">${icon('pencil', 'ico sm')}Alterar</button>`}</span>
      </div>`)}</div>`)}`
      : html`<p class="empty">Não há consultas marcadas.<button class="btn btn-ghost btn-sm" type="button" data-action="h-book">${icon('calendar', 'ico sm')}Marcar consultas</button></p>`}
  </section>`;
}

function soonCard(list) {
  if (!list.length) return '';
  return html`<section class="card">
    <div class="card-h"><h2>Em breve</h2><span class="meta">Prazo nos próximos ${SOON_DAYS} dias</span></div>
    <div class="dash-list">${list.slice(0, MAX_ROWS).map(r => html`<div class="dash-row">
      ${nameCell(r, `Até ${fmtDate(r.next.date)} · ${leftText(r.left)}`)}
      <span class="dr-tags">${bookButton(r)}</span>
    </div>`)}</div>${more(list.length, 'breve', 'todos')}
  </section>`;
}

function leaveCard(list) {
  if (!list.length) return '';
  return html`<section class="card">
    <div class="card-h"><h2>De baixa</h2><span class="meta">Sem avisos</span></div>
    <div class="dash-list">${list.slice(0, MAX_ROWS).map(r => html`<div class="dash-row">
      ${nameCell(r, 'No regresso: consulta ocasional')}
      <span class="dr-tags">${bookButton(r)}</span>
    </div>`)}</div>${more(list.length, 'baixa', 'todos')}
  </section>`;
}

export function renderPanel(rows, today) {
  const active = rows.filter(r => r.state !== 'saiu');
  const head = html`<div class="page-head">
    <div><span class="pill">Recursos Humanos</span><h1>Painel</h1>
      <p class="sub">Medicina do trabalho: quem tem de marcar consulta, as consultas marcadas e as que falta confirmar.</p></div>
    ${active.length ? html`<div class="actions">
      <button class="btn btn-ghost" type="button" data-action="h-done-batch">${icon('check')}Registar consultas feitas</button>
      <button class="btn btn-primary" type="button" data-action="h-book">${icon('calendar')}Marcar consultas</button>
    </div>` : ''}
  </div>`;
  if (!active.length) return html`${head}<div class="empty-big">${icon('users')}<h2>Ainda não há trabalhadores</h2><p>Acrescente cada trabalhador com a idade e a data da última consulta de medicina do trabalho.</p><button class="btn btn-primary" type="button" data-action="h-new">${icon('plus')}Novo trabalhador</button></div>`;
  const of = k => active.filter(r => (k === 'urgente' ? URGENT.includes(r.state) : r.state === k)).sort(compareRows);
  return html`${head}
  <div class="kpis rh-kpis">${KPIS.map(([k, label, cls, sub]) => html`<button class="kpi k-${cls}${of(k).length ? '' : ' is-zero'}" type="button" data-action="h-kpi" data-state="${k}">
    <span>${label}</span><b>${of(k).length}</b><small>${sub}</small></button>`)}</div>
  <div class="dash-grid rh-dash">
    <div class="stack">${urgentCard(of('urgente'))}</div>
    <div class="stack">${confirmCard(of('confirmar'))}${bookedCard(of('marcada'), today)}${soonCard(of('breve'))}${leaveCard(of('baixa'))}</div>
  </div>
  ${RULE}`;
}

/* ---------- lista ---------- */

export const emptyWorkersFilter = () => ({ q: '', state: '', sort: 'data' });
const filterOn = f => Boolean(norm(f.q).trim() || f.state);
// «Urgente» (do painel): em falta ou em atraso.
const inState = (r, state) => (state === 'urgente' ? URGENT.includes(r.state) : r.state === state);

// Sem filtro de estado, a lista mostra quem está na empresa (quem saiu fica no chip «Saiu»).
export function filterRows(rows, f) {
  const q = norm(f.q).trim();
  const list = rows.filter(r => (f.state ? inState(r, f.state) : r.state !== 'saiu')
    && (!q || norm(r.w.name).includes(q) || norm(r.w.job).includes(q)));
  return list.sort(f.sort === 'nome' ? (a, b) => a.w.name.localeCompare(b.w.name, 'pt') : compareRows);
}

export function stateChips(rows, f) {
  const n = Object.fromEntries(STATE_ORDER.map(k => [k, 0]));
  for (const r of rows) n[r.state]++;
  const urgent = n.falta + n.atraso;
  return html`<button class="chip" type="button" data-action="h-state" data-state="" aria-pressed="${String(!f.state)}">Na empresa<span class="chip-n">${rows.length - n.saiu}</span></button>
    ${f.state === 'urgente' ? html`<button class="chip" type="button" data-action="h-state" data-state="urgente" aria-pressed="true">Urgente<span class="chip-n">${urgent}</span></button>` : ''}
    ${STATE_ORDER.filter(k => n[k] || f.state === k || ['falta', 'atraso'].includes(k)).map(k => html`<button class="chip" type="button" data-action="h-state" data-state="${k}" aria-pressed="${String(f.state === k)}">${STATES[k].label}<span class="chip-n">${n[k]}</span></button>`)}`;
}

// Célula «Próxima consulta» do quadro: o prazo ou, com consulta marcada, o dia marcado.
function nextCell(r, today) {
  const b = bookedOf(r);
  if (r.state === 'saiu') return html`<span class="muted">—</span>`;
  if (r.state === 'falta') return html`<b class="rh-urgent">Marcar já</b><small>sem consulta registada</small>`;
  if (r.state === 'confirmar') return html`<b>${fmtDate(b.date)}</b><small>marcada · foi feita?</small>`;
  if (r.state === 'marcada') return html`<b>${fmtDate(b.date)}${b.time ? ` às ${b.time}` : ''}</b><small>marcada · ${leftText(diffDays(b.date, today))}</small>`;
  if (!r.next.date) return html`<span class="muted">—</span>`;
  return html`<b>Até ${fmtDate(r.next.date)}</b><small>${leftText(r.left)}</small>`;
}

function table(list, f, today) {
  return html`<div class="table-wrap" style="border-top:0"><table class="data rh-table">
    <thead><tr><th scope="col">Trabalhador</th><th scope="col">Idade</th><th scope="col">Consulta</th><th scope="col">Última consulta</th><th scope="col">Próxima consulta</th><th scope="col">Estado</th></tr></thead>
    <tbody>${list.map(r => html`<tr>
      <th scope="row"><a class="link" href="#rh/trabalhador-${r.w.id}">${highlight(r.w.name, f.q)}</a>${r.w.job ? html`<small>${highlight(r.w.job, f.q)}</small>` : ''}</th>
      <td>${r.age === null ? html`<span class="muted">Por indicar</span>` : r.age}</td>
      <td>${periodLabel(r)}</td>
      <td>${r.last ? fmtDate(r.last.date) : html`<span class="muted">Sem registo</span>`}</td>
      <td>${nextCell(r, today)}</td>
      <td><span class="rh-states">${stateChip(r.state)}${leaveTag(r)}</span></td>
    </tr>`)}</tbody>
  </table></div>`;
}

function card(r, f, today) {
  return html`<div class="acard">
    <span class="ac-top"><a class="ac-t" href="#rh/trabalhador-${r.w.id}">${highlight(r.w.name, f.q)}</a><span class="rh-states">${leaveTag(r)}${stateChip(r.state)}</span></span>
    <span class="ac-s">${highlight(subLine(r), f.q)}</span>
    <span class="ac-ins"><span>Próxima: <b>${nextText(r, today)}</b></span></span>
    <span class="ac-u">${r.last ? `Última a ${fmtDate(r.last.date)}` : 'Sem consultas registadas'} · ${periodLabel(r).toLowerCase()}</span>
  </div>`;
}

export const wideScreen = () => matchMedia('(min-width: 861px)').matches;

export function workerResults(rows, f, today) {
  const list = filterRows(rows, f);
  const total = f.state ? rows.filter(r => inState(r, f.state)).length : rows.filter(r => r.state !== 'saiu').length;
  const head = html`<p class="result-count">${list.length === total ? plural(total, 'trabalhador', 'trabalhadores') : `${list.length} de ${plural(total, 'trabalhador', 'trabalhadores')}`}
    ${filterOn(f) ? html`<button class="link" type="button" data-action="h-clear">Limpar filtros</button>` : ''}
    ${list.length ? html`<button class="link" type="button" data-action="h-csv">${icon('download', 'ico sm')}Descarregar (Excel)</button>` : ''}</p>`;
  if (!rows.length) return html`<div class="empty-big">${icon('users')}<h2>Ainda não há trabalhadores</h2><p>Acrescente cada trabalhador com a idade e a data da última consulta de medicina do trabalho.</p><button class="btn btn-primary" type="button" data-action="h-new">${icon('plus')}Novo trabalhador</button></div>`;
  if (!list.length) return html`${head}<div class="empty-big"><p>Nenhum trabalhador com estes filtros.</p></div>`;
  return html`${head}${wideScreen() ? html`<section class="card">${table(list, f, today)}</section>` : html`<div class="acards">${list.map(r => card(r, f, today))}</div>`}`;
}

export function renderWorkers(rows, f, today) {
  return html`<div class="page-head">
    <div><span class="pill">Recursos Humanos</span><h1>Trabalhadores</h1>
      <p class="sub">Medicina do trabalho: a última consulta, a próxima e as consultas marcadas.</p></div>
    ${rows.some(r => r.state !== 'saiu') ? html`<div class="actions">
      <button class="btn btn-ghost" type="button" data-action="h-done-batch">${icon('check')}Registar consultas feitas</button>
      <button class="btn btn-primary" type="button" data-action="h-book">${icon('calendar')}Marcar consultas</button>
    </div>` : ''}
  </div>
  <div class="toolbar">
    <label class="search">${icon('search')}<input id="hSearch" type="search" value="${f.q}" placeholder="Pesquisar por nome ou função" aria-label="Pesquisar trabalhadores" autocomplete="off"></label>
    <select class="inline" id="hSort" aria-label="Ordenar">${opt('data', 'Ordenar pelo mais urgente', f.sort)}${opt('nome', 'Ordenar por nome', f.sort)}</select>
  </div>
  <div class="chips rh-chips" id="hStates" role="group" aria-label="Estado">${stateChips(rows, f)}</div>
  <div id="hResults">${workerResults(rows, f, today)}</div>
  ${RULE}`;
}

// Folha para o Excel (separador ";", como as outras da aplicação), com os trabalhadores que o filtro mostra.
export function workersCsv(rows, f) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Trabalhador', 'Função', 'Idade', 'Data de nascimento', 'Entrada na empresa', 'Situação', 'Consulta', 'Última consulta', 'Tipo',
    'Próxima consulta até', 'Consulta marcada', 'Hora', 'Local', 'Estado', 'Notas'];
  const lines = [head.map(cell).join(';')];
  for (const r of filterRows(rows, f)) {
    const b = r.state === 'saiu' ? null : bookedOf(r);
    lines.push([
      r.w.name, r.w.job, r.age ?? '', fmtDate(r.w.birth_date), fmtDate(r.w.start_date), SITUATIONS[r.w.status], periodLabel(r),
      r.last ? fmtDate(r.last.date) : '', r.last ? KINDS[r.last.kind] : '', ['saiu', 'falta'].includes(r.state) ? '' : fmtDate(r.next.date),
      b ? fmtDate(b.date) : '', b?.time || '', b?.place || '', STATES[r.state].label, r.w.notes,
    ].map(cell).join(';'));
  }
  return '﻿' + lines.join('\r\n');
}

/* ---------- ficha ---------- */

function stateNotice(r, today) {
  const b = bookedOf(r);
  if (r.state === 'falta') return html`<div class="notice crit">${icon('alert', 'ico sm')}<span>Ainda não há nenhuma consulta de medicina do trabalho registada. Marque a consulta quanto antes.</span>
    <span class="n-act"><button class="btn btn-primary btn-sm" type="button" data-action="h-book" data-worker="${r.w.id}">${icon('calendar', 'ico sm')}Marcar consulta</button></span></div>`;
  if (r.state === 'atraso') return html`<div class="notice crit">${icon('alert', 'ico sm')}<span>A consulta de medicina do trabalho devia ter sido feita até ${fmtDate(r.next.date)} (${leftText(r.left)}). Marque-a quanto antes.</span>
    <span class="n-act"><button class="btn btn-primary btn-sm" type="button" data-action="h-book" data-worker="${r.w.id}">${icon('calendar', 'ico sm')}Marcar consulta</button></span></div>`;
  if (r.state === 'confirmar') return html`<div class="notice warn">${icon('clock', 'ico sm')}<span>A consulta estava marcada para ${bookedText(b)}. Foi feita?</span>
    <span class="n-act">${doneButtons(b)}</span></div>`;
  if (r.state === 'marcada') {
    const late = r.last && r.next.date && b.date > r.next.date;
    return html`<div class="notice info">${icon('calendar', 'ico sm')}<span>Consulta marcada para ${bookedText(b)} (${leftText(diffDays(b.date, today))}).${late ? ` Atenção: é depois do prazo (${fmtDate(r.next.date)}).` : ''}</span>
      <span class="n-act">${b.date === today ? doneButtons(b) : html`<button class="btn btn-ghost btn-sm" type="button" data-action="h-exam-edit" data-id="${b.id}">${icon('pencil', 'ico sm')}Alterar</button>`}</span></div>`;
  }
  if (r.state === 'breve') return html`<div class="notice warn">${icon('clock', 'ico sm')}<span>A consulta tem de ser feita até ${fmtDate(r.next.date)} (${leftText(r.left)}).</span>
    <span class="n-act"><button class="btn btn-ghost btn-sm" type="button" data-action="h-book" data-worker="${r.w.id}">${icon('calendar', 'ico sm')}Marcar consulta</button></span></div>`;
  if (r.state === 'baixa') return html`<div class="notice info">${icon('alert', 'ico sm')}<span>De baixa: não saem avisos. Depois de uma baixa de mais de ${LONG_LEAVE_DAYS} dias, a pessoa tem de fazer uma consulta no regresso (ocasional): marque-a aqui e, quando a registar como feita, a pessoa volta a «A trabalhar».</span></div>`;
  if (r.state === 'saiu') return html`<div class="notice info">${icon('archive', 'ico sm')}<span>Saiu da empresa: fica guardado, sem avisos.</span></div>`;
  return '';
}

// Estado de uma consulta: marcada (ou por confirmar, se o dia já passou), feita ou não feita.
const examChip = (e, today) => (e.status === 'marcada' && e.date < today
  ? html`<span class="st warn">Por confirmar</span>` : html`<span class="st ${EXAM_CLS[e.status]}">${EXAM_STATUS[e.status]}</span>`);

function examActions(e, today) {
  const day = fmtDate(e.date);
  const iconBtn = (action, ico, label) => html`<button class="icon-btn sm" type="button" data-action="${action}" data-id="${e.id}" aria-label="${label}" title="${label}">${icon(ico, 'ico sm')}</button>`;
  if (e.status === 'marcada') {
    return html`${e.date <= today ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="h-exam-done" data-id="${e.id}">${icon('check', 'ico sm')}Feita</button><button class="btn btn-ghost btn-sm" type="button" data-action="h-exam-missed" data-id="${e.id}">${icon('x', 'ico sm')}Não feita</button>` : ''}
      ${iconBtn('h-exam-edit', 'pencil', `Alterar a consulta de ${day}`)}${iconBtn('h-exam-cancel', 'trash', `Desmarcar a consulta de ${day}`)}`;
  }
  return html`${iconBtn('h-exam-edit', 'pencil', `Corrigir a consulta de ${day}`)}${iconBtn('h-exam-del', 'trash', `Apagar a consulta de ${day}`)}`;
}

function examsCard(r, today) {
  if (!r.exams.length) return html`<section class="card"><p class="empty">Ainda não há consultas registadas.</p></section>`;
  // As marcadas primeiro (a mais próxima no topo); depois as outras, da mais recente para a mais antiga.
  const list = [...r.exams.filter(e => e.status === 'marcada').reverse(), ...r.exams.filter(e => e.status !== 'marcada')];
  return html`<section class="card"><div class="table-wrap" style="border-top:0"><table class="data rh-exams">
    <thead><tr><th scope="col">Data</th><th scope="col">Estado</th><th scope="col">Tipo</th><th scope="col">Notas</th><th scope="col"><span class="sr-only">Ações</span></th></tr></thead>
    <tbody>${list.map(e => html`<tr>
      <th scope="row" class="num">${fmtDate(e.date)}${e.time ? html`<small>às ${e.time}</small>` : ''}</th>
      <td>${examChip(e, today)}</td>
      <td>${KINDS[e.kind] || e.kind}</td>
      <td class="rh-note">${e.place ? html`<span class="rh-place">${icon('pin', 'ico sm')}${e.place}</span>` : ''}${e.notes || ''}</td>
      <td class="rh-acts">${examActions(e, today)}</td>
    </tr>`)}</tbody>
  </table></div></section>`;
}

export function renderWorker(r, today) {
  const w = r.w;
  const b = bookedOf(r);
  const open = Boolean(b);
  const nextWhy = r.next.why === 'indicada' ? 'data indicada à mão' : whyText(r.next.why);
  return html`<a class="back" href="#rh/trabalhadores">${icon('arrow-left', 'ico sm')}Todos os trabalhadores</a>
  <div class="page-head" style="margin-top:12px">
    <div><span class="pill">Recursos Humanos</span><h1>${w.name}</h1>
      <p class="sub">${[ageText(r.age), w.job, SITUATIONS[w.status]].filter(Boolean).join(' · ')}</p></div>
    <div class="actions">
      <button class="btn btn-ghost" type="button" data-action="h-edit">${icon('pencil')}Editar</button>
      ${w.status === 'saiu' ? '' : html`<button class="btn btn-ghost" type="button" data-action="h-exam">${icon('check')}Registar consulta feita</button>
        ${open ? '' : html`<button class="btn btn-primary" type="button" data-action="h-book" data-worker="${w.id}">${icon('calendar')}Marcar consulta</button>`}`}
    </div>
  </div>
  ${stateNotice(r, today)}
  <div class="two">
    <section class="card">
      <div class="card-h"><h2>Medicina do trabalho</h2>${stateChip(r.state)}</div>
      <div class="card-b"><dl class="kv">
        <dt>Próxima consulta</dt><dd>${r.state === 'saiu' ? html`<span class="muted">—</span>`
          : !r.last && open ? html`Quanto antes<span class="kv-sub">Sem consulta registada · já está marcada</span>`
          : !r.last && w.status === 'baixa' ? html`No regresso<span class="kv-sub">Sem consulta registada · consulta ocasional</span>`
          : !r.last ? html`<span class="rh-urgent">Marcar já</span><span class="kv-sub">Sem consulta registada${r.next.date ? ` · ${nextWhy} até ${fmtDate(r.next.date)}` : ''}</span>`
          : html`até ${fmtDate(r.next.date)}<span class="kv-sub">${leftText(r.left)} · ${nextWhy}</span>`}</dd>
        ${open && w.status !== 'saiu' ? html`<dt>Consulta marcada</dt><dd>${fmtDate(b.date)}<span class="kv-sub">${[whereText(b), b.date < today ? 'por confirmar' : leftText(diffDays(b.date, today))].filter(Boolean).join(' · ')}</span></dd>` : ''}
        <dt>Última consulta</dt><dd>${r.last ? html`${fmtDate(r.last.date)}<span class="kv-sub">${KINDS[r.last.kind] || ''}</span>` : html`<span class="muted">Sem consultas registadas</span>`}</dd>
        <dt>Periodicidade</dt><dd>${periodLabel(r)}<span class="kv-sub">${whyPeriod(r)}</span></dd>
      </dl></div>
    </section>
    <section class="card">
      <div class="card-h"><h2>Dados</h2><button class="link" type="button" data-action="h-edit">${icon('pencil', 'ico sm')}Editar</button></div>
      <div class="card-b"><dl class="kv">
        <dt>Idade</dt><dd>${ageText(r.age)}<span class="kv-sub">${w.birth_date ? `Nasceu a ${fmtDate(w.birth_date)}` : 'Data de nascimento por indicar'}</span></dd>
        <dt>Função</dt><dd>${w.job || html`<span class="muted">Por indicar</span>`}</dd>
        <dt>Entrada</dt><dd>${w.start_date ? fmtDate(w.start_date) : html`<span class="muted">Por indicar</span>`}</dd>
        <dt>Situação</dt><dd>${SITUATIONS[w.status]}</dd>
        ${w.notes ? html`<dt>Notas</dt><dd class="rh-note">${w.notes}</dd>` : ''}
      </dl></div>
    </section>
  </div>
  <div class="section-title"><h2>Consultas</h2>${w.status === 'saiu' ? '' : html`<span class="rh-links">${open ? '' : html`<button class="link" type="button" data-action="h-book" data-worker="${w.id}">${icon('calendar', 'ico sm')}Marcar consulta</button>`}<button class="link" type="button" data-action="h-exam">${icon('plus', 'ico sm')}Registar consulta feita</button></span>`}</div>
  ${examsCard(r, today)}
  <p class="rh-del"><button class="link danger" type="button" data-action="h-delete">${icon('trash', 'ico sm')}Apagar este trabalhador</button></p>`;
}

/* ---------- janelas ---------- */

// Lista para escolher trabalhadores (os mais urgentes primeiro). `off(r)`: razão para não se poder escolher (ou nada).
export function pickList(rows, today, { picked = new Set(), off = () => '' } = {}) {
  return html`${rows.map(r => {
    const why = off(r);
    return html`<label class="rh-pick${why ? ' is-off' : ''}"><input type="checkbox" name="worker" value="${r.w.id}"${picked.has(r.w.id) && !why ? raw(' checked') : ''}${why ? raw(' disabled') : ''}>
      <span><b>${r.w.name}</b><small>${why || nextText(r, today)}</small></span>${stateChip(r.state)}</label>`;
  })}`;
}

/* ---------- avisos ---------- */

// O que foi cada aviso: antes do prazo, em atraso, sem consulta registada ou consulta marcada por confirmar.
function logText(l) {
  if (l.due_date === NO_EXAM) return 'Em falta (sem consulta registada)';
  if (l.due_date.startsWith('marcada:')) return `Por confirmar · marcada para ${fmtDate(l.due_date.slice(8))}`;
  return `${l.step > 0 ? `${l.step} dias antes` : `Em atraso (${-l.step}.ª semana)`} · ${fmtDate(l.due_date)}`;
}
const sentAt = s => `${fmtDate(s.slice(0, 10))} ${s.slice(11, 16)}`;

export function renderSettings(sd) {
  const s = sd.settings;
  return html`<div class="page-head">
    <div><span class="pill">Recursos Humanos</span><h1>Avisos</h1><p class="sub">Lembretes por email das consultas de medicina do trabalho.</p></div>
  </div>
  <div class="two">
    <section class="card">
      <div class="card-h"><h2>Avisos por email</h2>${s.email_configured ? html`<span class="st done">${icon('check')}Envio configurado</span>` : html`<span class="st warn">${icon('alert')}Envio por configurar</span>`}</div>
      <form class="card-b" id="hrSettingsForm" novalidate>
        ${s.email_configured ? '' : html`<div class="notice warn" style="margin:0">${icon('alert', 'ico sm')}<span>O envio de email ainda não está configurado (é o mesmo da frota). Até lá, não saem avisos.</span></div>`}
        <div class="field"><label for="f-recipients">Enviar para</label><input id="f-recipients" name="recipients" value="${s.recipients}" autocomplete="email" autocapitalize="none"><span class="hint">Vários endereços separados por vírgulas.</span></div>
        <div class="form-error" hidden></div>
        <div class="detail-acts">
          <button class="btn btn-primary" type="submit" id="hrSettingsSave">${icon('check', 'ico sm')}Guardar</button>
          <button class="btn btn-ghost" type="button" data-action="h-test-email">${icon('send', 'ico sm')}Enviar email de teste</button>
        </div>
      </form>
    </section>
    <section class="card">
      <div class="card-h"><h2>Quando saem os avisos</h2></div>
      <div class="card-b"><dl class="kv">
        <dt>Em falta</dt><dd>Sem nenhuma consulta registada: uma vez por semana (à segunda-feira), até a consulta ser marcada</dd>
        <dt>Antes da data</dt><dd>30 e 7 dias antes da data da próxima consulta</dd>
        <dt>Em atraso</dt><dd>Depois da data, uma vez por semana, até a consulta ser marcada ou registada</dd>
        <dt>Consulta marcada</dt><dd>Sem avisos até ao dia marcado; depois desse dia, uma vez por semana até se dizer se foi feita</dd>
        <dt>Hora</dt><dd>A partir das 8h, numa só mensagem com todos os trabalhadores desse dia</dd>
        <dt>Sem avisos</dt><dd>Quem está de baixa ou saiu da empresa</dd>
      </dl></div>
    </section>
  </div>
  <div class="section-title"><h2>Últimos avisos</h2></div>
  <section class="card">${sd.log.length ? html`<div class="table-wrap" style="border-top:0"><table class="data rh-log">
    <thead><tr><th scope="col">Quando</th><th scope="col">Trabalhador</th><th scope="col">Aviso</th><th scope="col">Estado</th></tr></thead>
    <tbody>${sd.log.map(l => html`<tr>
      <th scope="row" class="num">${sentAt(l.sent_at)}</th>
      <td>${l.worker_name ? html`<a class="link" href="#rh/trabalhador-${l.worker_id}">${l.worker_name}</a>` : 'Trabalhador apagado'}</td>
      <td>${logText(l)}</td>
      <td><span class="st ${l.status === 'enviado' ? 'done' : 'open'}" title="${l.status === 'erro' ? l.detail || '' : ''}">${l.status === 'enviado' ? 'Enviado' : 'Falhou'}</span></td>
    </tr>`)}</tbody></table></div>` : html`<p class="empty">Ainda não saiu nenhum aviso.</p>`}</section>`;
}
