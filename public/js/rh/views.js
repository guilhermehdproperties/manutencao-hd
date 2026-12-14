// Recursos Humanos: lista dos trabalhadores (quadro no computador, cartões no telemóvel), ficha de cada um,
// janelas para registar consultas e página dos avisos por email.
import { html, raw, icon, fmtDate, plural, norm, highlight } from '../core.js';
import { STATES, STATE_ORDER, KINDS, SITUATIONS, YEARLY_FROM, ADULT_FROM, LONG_LEAVE_DAYS, SOON_DAYS, ageText, leftText, whyText, compareRows } from './regras.js';

export const stateChip = st => html`<span class="st ${STATES[st].cls}">${STATES[st].label}</span>`;
const opt = (v, label, cur) => html`<option value="${v}"${cur === v ? raw(' selected') : ''}>${label}</option>`;
const periodLabel = r => (r.yearly ? 'Todos os anos' : 'De 2 em 2 anos');
const whyPeriod = r => (r.age === null ? 'sem idade indicada' : r.yearly ? (r.age < ADULT_FROM ? 'menor de 18 anos' : `${YEARLY_FROM} anos ou mais`) : `menos de ${YEARLY_FROM} anos`);
const subLine = r => [ageText(r.age), r.w.job].filter(Boolean).join(' · ');

// Próxima consulta numa linha: "27/05/2027 · daqui a 164 dias" (ou o que falta saber).
function nextText(r) {
  if (r.state === 'saiu') return 'Saiu da empresa';
  if (!r.next.date) return 'Sem data: registe a última consulta ou indique a próxima';
  return `${fmtDate(r.next.date)} · ${leftText(r.left)}`;
}

/* ---------- lista ---------- */

export const emptyWorkersFilter = () => ({ q: '', state: '', sort: 'data' });
const filterOn = f => Boolean(norm(f.q).trim() || f.state);

// Sem filtro de estado, a lista mostra quem está na empresa (quem saiu fica no chip «Saiu»).
export function filterRows(rows, f) {
  const q = norm(f.q).trim();
  const list = rows.filter(r => (f.state ? r.state === f.state : r.state !== 'saiu')
    && (!q || norm(r.w.name).includes(q) || norm(r.w.job).includes(q)));
  return list.sort(f.sort === 'nome' ? (a, b) => a.w.name.localeCompare(b.w.name, 'pt') : compareRows);
}

export function stateChips(rows, f) {
  const n = Object.fromEntries(STATE_ORDER.map(k => [k, 0]));
  for (const r of rows) n[r.state]++;
  return html`<button class="chip" type="button" data-action="h-state" data-state="" aria-pressed="${String(!f.state)}">Na empresa<span class="chip-n">${rows.length - n.saiu}</span></button>
    ${STATE_ORDER.filter(k => n[k] || f.state === k || ['atraso', 'breve'].includes(k)).map(k => html`<button class="chip" type="button" data-action="h-state" data-state="${k}" aria-pressed="${String(f.state === k)}">${STATES[k].label}<span class="chip-n">${n[k]}</span></button>`)}`;
}

function table(list, f) {
  return html`<div class="table-wrap" style="border-top:0"><table class="data rh-table">
    <thead><tr><th scope="col">Trabalhador</th><th scope="col">Idade</th><th scope="col">Consulta</th><th scope="col">Última consulta</th><th scope="col">Próxima consulta até</th><th scope="col">Estado</th></tr></thead>
    <tbody>${list.map(r => html`<tr>
      <th scope="row"><a class="link" href="#rh/trabalhador-${r.w.id}">${highlight(r.w.name, f.q)}</a>${r.w.job ? html`<small>${highlight(r.w.job, f.q)}</small>` : ''}</th>
      <td>${r.age === null ? html`<span class="muted">Por indicar</span>` : r.age}</td>
      <td>${periodLabel(r)}</td>
      <td>${r.last ? fmtDate(r.last.date) : html`<span class="muted">Sem registo</span>`}</td>
      <td>${r.next.date && r.state !== 'saiu' ? html`<b>${fmtDate(r.next.date)}</b><small>${leftText(r.left)}</small>` : html`<span class="muted">—</span>`}</td>
      <td>${stateChip(r.state)}</td>
    </tr>`)}</tbody>
  </table></div>`;
}

function card(r, f) {
  return html`<div class="acard">
    <span class="ac-top"><a class="ac-t" href="#rh/trabalhador-${r.w.id}">${highlight(r.w.name, f.q)}</a>${stateChip(r.state)}</span>
    <span class="ac-s">${highlight(subLine(r), f.q)}</span>
    <span class="ac-ins"><span>Próxima: <b>${nextText(r)}</b></span></span>
    <span class="ac-u">${r.last ? `Última a ${fmtDate(r.last.date)}` : 'Sem consultas registadas'} · ${periodLabel(r).toLowerCase()}</span>
  </div>`;
}

export const wideScreen = () => matchMedia('(min-width: 861px)').matches;

export function workerResults(rows, f) {
  const list = filterRows(rows, f);
  const total = f.state ? rows.filter(r => r.state === f.state).length : rows.filter(r => r.state !== 'saiu').length;
  const head = html`<p class="result-count">${list.length === total ? plural(total, 'trabalhador', 'trabalhadores') : `${list.length} de ${plural(total, 'trabalhador', 'trabalhadores')}`}
    ${filterOn(f) ? html`<button class="link" type="button" data-action="h-clear">Limpar filtros</button>` : ''}
    ${list.length ? html`<button class="link" type="button" data-action="h-csv">${icon('download', 'ico sm')}Descarregar (Excel)</button>` : ''}</p>`;
  if (!rows.length) return html`<div class="empty-big">${icon('users')}<h2>Ainda não há trabalhadores</h2><p>Acrescente cada trabalhador com a idade e a data da última consulta de medicina do trabalho.</p><button class="btn btn-primary" type="button" data-action="h-new">${icon('plus')}Novo trabalhador</button></div>`;
  if (!list.length) return html`${head}<div class="empty-big"><p>Nenhum trabalhador com estes filtros.</p></div>`;
  return html`${head}${wideScreen() ? html`<section class="card">${table(list, f)}</section>` : html`<div class="acards">${list.map(r => card(r, f))}</div>`}`;
}

export function renderWorkers(rows, f) {
  return html`<div class="page-head">
    <div><span class="pill">Recursos Humanos</span><h1>Trabalhadores</h1>
      <p class="sub">Medicina do trabalho: quando foi a última consulta e até quando tem de ser feita a próxima.</p></div>
    ${rows.some(r => r.state !== 'saiu') ? html`<div class="actions"><button class="btn btn-primary" type="button" data-action="h-exams">${icon('check')}Registar consultas</button></div>` : ''}
  </div>
  <div class="toolbar">
    <label class="search">${icon('search')}<input id="hSearch" type="search" value="${f.q}" placeholder="Pesquisar por nome ou função" aria-label="Pesquisar trabalhadores" autocomplete="off"></label>
    <select class="inline" id="hSort" aria-label="Ordenar">${opt('data', 'Ordenar pela próxima consulta', f.sort)}${opt('nome', 'Ordenar por nome', f.sort)}</select>
  </div>
  <div class="chips rh-chips" id="hStates" role="group" aria-label="Estado">${stateChips(rows, f)}</div>
  <div id="hResults">${workerResults(rows, f)}</div>
  <p class="rh-rule">${icon('clock', 'ico sm')}<span>Consulta todos os anos a partir dos ${YEARLY_FROM} anos (e para menores de ${ADULT_FROM}); de 2 em 2 anos para os outros. «Em breve»: ${SOON_DAYS} dias ou menos. Avisos por email em <a class="link" href="#rh/avisos">Avisos</a>.</span></p>`;
}

// Folha para o Excel (separador ";", como as outras da aplicação), com os trabalhadores que o filtro mostra.
export function workersCsv(rows, f) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Trabalhador', 'Função', 'Idade', 'Data de nascimento', 'Entrada na empresa', 'Situação', 'Consulta', 'Última consulta', 'Tipo', 'Próxima consulta até', 'Estado', 'Notas'];
  const lines = [head.map(cell).join(';')];
  for (const r of filterRows(rows, f)) {
    lines.push([
      r.w.name, r.w.job, r.age ?? '', fmtDate(r.w.birth_date), fmtDate(r.w.start_date), SITUATIONS[r.w.status], periodLabel(r),
      r.last ? fmtDate(r.last.date) : '', r.last ? KINDS[r.last.kind] : '', r.state === 'saiu' ? '' : fmtDate(r.next.date), STATES[r.state].label, r.w.notes,
    ].map(cell).join(';'));
  }
  return '﻿' + lines.join('\r\n');
}

/* ---------- ficha ---------- */

function stateNotice(r) {
  if (r.state === 'atraso') return html`<div class="notice crit">${icon('alert', 'ico sm')}<span>A consulta de medicina do trabalho devia ter sido feita até ${fmtDate(r.next.date)} (${leftText(r.left)}). Marque-a e, depois de feita, registe-a aqui.</span></div>`;
  if (r.state === 'breve') return html`<div class="notice warn">${icon('clock', 'ico sm')}<span>A consulta tem de ser feita até ${fmtDate(r.next.date)} (${leftText(r.left)}).</span></div>`;
  if (r.state === 'sem_data') return html`<div class="notice info">${icon('alert', 'ico sm')}<span>Sem data para a próxima consulta. Registe a última consulta (a próxima calcula-se sozinha) ou indique a data em «Editar».</span></div>`;
  if (r.state === 'baixa') return html`<div class="notice info">${icon('alert', 'ico sm')}<span>De baixa: não saem avisos. Depois de uma baixa de mais de ${LONG_LEAVE_DAYS} dias, a pessoa tem de fazer uma consulta no regresso (ocasional). No regresso, mude a situação para «A trabalhar» e indique a data da consulta em «Próxima consulta até».</span></div>`;
  if (r.state === 'saiu') return html`<div class="notice info">${icon('archive', 'ico sm')}<span>Saiu da empresa: fica guardado, sem avisos.</span></div>`;
  return '';
}

function examsCard(r) {
  if (!r.exams.length) return html`<section class="card"><p class="empty">Ainda não há consultas registadas.</p></section>`;
  return html`<section class="card"><div class="table-wrap" style="border-top:0"><table class="data rh-exams">
    <thead><tr><th scope="col">Data</th><th scope="col">Tipo</th><th scope="col">Notas</th><th scope="col"><span class="sr-only">Ações</span></th></tr></thead>
    <tbody>${r.exams.map(e => html`<tr>
      <th scope="row" class="num">${fmtDate(e.date)}</th>
      <td>${KINDS[e.kind] || e.kind}</td>
      <td class="rh-note">${e.notes || ''}</td>
      <td class="rh-acts"><button class="icon-btn sm" type="button" data-action="h-exam-edit" data-id="${e.id}" aria-label="Corrigir a consulta de ${fmtDate(e.date)}">${icon('pencil', 'ico sm')}</button><button class="icon-btn sm" type="button" data-action="h-exam-del" data-id="${e.id}" aria-label="Apagar a consulta de ${fmtDate(e.date)}">${icon('trash', 'ico sm')}</button></td>
    </tr>`)}</tbody>
  </table></div></section>`;
}

export function renderWorker(r) {
  const w = r.w;
  const nextWhy = r.next.why === 'indicada' ? 'data indicada à mão' : whyText(r.next.why);
  return html`<a class="back" href="#rh">${icon('arrow-left', 'ico sm')}Todos os trabalhadores</a>
  <div class="page-head" style="margin-top:12px">
    <div><span class="pill">Recursos Humanos</span><h1>${w.name}</h1>
      <p class="sub">${[ageText(r.age), w.job, SITUATIONS[w.status]].filter(Boolean).join(' · ')}</p></div>
    <div class="actions">
      <button class="btn btn-ghost" type="button" data-action="h-edit">${icon('pencil')}Editar</button>
      ${w.status === 'saiu' ? '' : html`<button class="btn btn-primary" type="button" data-action="h-exam">${icon('check')}Registar consulta</button>`}
    </div>
  </div>
  ${stateNotice(r)}
  <div class="two">
    <section class="card">
      <div class="card-h"><h2>Medicina do trabalho</h2>${stateChip(r.state)}</div>
      <div class="card-b"><dl class="kv">
        <dt>Próxima consulta</dt><dd>${r.next.date && r.state !== 'saiu' ? html`até ${fmtDate(r.next.date)}<span class="kv-sub">${leftText(r.left)} · ${nextWhy}</span>` : html`<span class="muted">Sem data</span>`}</dd>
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
  <div class="section-title"><h2>Consultas</h2>${w.status === 'saiu' ? '' : html`<button class="link" type="button" data-action="h-exam">${icon('plus', 'ico sm')}Registar consulta</button>`}</div>
  ${examsCard(r)}
  <p class="rh-del"><button class="link danger" type="button" data-action="h-delete">${icon('trash', 'ico sm')}Apagar este trabalhador</button></p>`;
}

/* ---------- janelas ---------- */

// Lista para escolher quem fez a consulta (os mais urgentes primeiro).
export function pickList(rows, picked = new Set()) {
  return html`${rows.map(r => html`<label class="rh-pick"><input type="checkbox" name="worker" value="${r.w.id}"${picked.has(r.w.id) ? raw(' checked') : ''}>
    <span><b>${r.w.name}</b><small>${r.next.date ? `Próxima até ${fmtDate(r.next.date)} · ${leftText(r.left)}` : 'Sem data'}</small></span>${stateChip(r.state)}</label>`)}`;
}

/* ---------- avisos ---------- */

const STEP = s => (s > 0 ? `${s} dias antes` : `Em atraso (${-s}.ª semana)`);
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
        <dt>Antes da data</dt><dd>30 e 7 dias antes da data da próxima consulta</dd>
        <dt>Depois da data</dt><dd>Uma vez por semana, até a consulta ser registada</dd>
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
      <td>${STEP(l.step)} · ${fmtDate(l.due_date)}</td>
      <td><span class="st ${l.status === 'enviado' ? 'done' : 'open'}" title="${l.status === 'erro' ? l.detail || '' : ''}">${l.status === 'enviado' ? 'Enviado' : 'Falhou'}</span></td>
    </tr>`)}</tbody></table></div>` : html`<p class="empty">Ainda não saiu nenhum aviso.</p>`}</section>`;
}
