// Conformidade e seguros (para quem tem essa área): painel, conformidade das casas (quadro no computador, cartões no telemóvel) e ficha de cada casa.
import { html, raw, icon, plural, norm, highlight, fmtDate } from '../core.js';
import { cleanZone, compareText, zonesOf, NO_ZONE } from '../houses.js';
import { diffDays, todayLisbon } from '../dates.js';
import { policyName, insurerName, PAYERS, STATES as POLICY_STATES, policyState, replacedIds, insurersOf, insurerKey, cleanInsurer } from '../seguros/regras.js';
import {
  ITEMS, ITEM, GROUPS, STATUS, INSURANCE, HOUSE_STATES, STATE_ORDER, TEAM_ITEMS, PLATE_ITEM, PLATES, plateText, itemProgress, problemText,
  repeatedNumbers, insuranceOf, houseState, checksByHouse, toMarkOk,
} from './regras.js';
import { progressBar, checkRows, checkRow, marks } from './marcar.js';

/* ---------- peças comuns ---------- */

export const stateChip = st => html`<span class="st ${HOUSE_STATES[st].cls}">${HOUSE_STATES[st].label}</span>`;
export const insuranceChip = ins => html`<span class="st ${INSURANCE[ins.state].cls}">${INSURANCE[ins.state].label}</span>`;
const subLine = h => [cleanZone(h.zone), h.al_number].filter(Boolean).join(' · ');
const listText = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} e ${a.at(-1)}` : a[0] || '');

/* ---------- «Tudo OK» numa casa ---------- */

// Botão de uma casa em uso com alguma coisa por marcar: pequeno no quadro e nos cartões, normal na ficha.
function allOkButton(r, { big = false } = {}) {
  if (!r.h.active || !toMarkOk(r.checks).length) return '';
  return html`<button class="${big ? 'btn btn-ghost allok-btn' : 'allok'}" type="button" data-action="a-all-ok" data-house="${r.h.id}" aria-label="Tudo OK: ${r.h.name}" title="Marcar todos os itens desta casa como OK">${icon('check', big ? 'ico' : 'ico sm')}Tudo OK</button>`;
}

// Pergunta antes de marcar: o que passa a OK (o que estava em falta ou a corrigir, pelo nome) e o que fica como está.
export function allOkQuestion(r, keys) {
  const statusOf = k => r.checks.get(k)?.status || null;
  const problems = keys.filter(k => ['falta', 'corrigir'].includes(statusOf(k))).map(k => problemText({ key: k, status: statusOf(k) }));
  const unknown = keys.filter(k => !['falta', 'corrigir'].includes(statusOf(k)));
  const parts = [
    unknown.length === 1 ? `${ITEM[unknown[0]].label} por verificar` : unknown.length ? `${unknown.length} itens por verificar` : null,
    ...(problems.length > 4 ? [...problems.slice(0, 3), `mais ${problems.length - 3} em falta ou a corrigir`] : problems),
  ].filter(Boolean);
  const na = [...r.checks.values()].some(c => c.status === 'na');
  const text = [
    `${keys.length === 1 ? 'Passa' : 'Passam'} a OK: ${listText(parts)}.`,
    na ? 'Os itens «Não se aplica» ficam como estão.' : '',
    INSURANCE[r.insurance.state].level === 'ok' ? '' : 'O seguro não muda: vem das apólices.',
    'Depois pode mudar qualquer item, como sempre.',
  ].filter(Boolean).join(' ');
  return { title: `Tudo OK: ${r.h.name}`, text };
}

// Mensagem depois de marcar (r: o estado da casa já atualizado).
export function allOkDone(r, changed) {
  if (!changed) return 'Nada mudou: já estava tudo OK.';
  const ins = INSURANCE[r.insurance.state];
  return `Tudo OK em ${r.h.name}.${ins.level === 'ok' ? '' : ` Falta tratar do seguro: ${ins.label.toLowerCase()}.`}`;
}

// "até 01/04/2027 · HD Properties", "acabou a 30/11/2026", "sem apólice registada".
export function insuranceText(ins, { insurer = false } = {}) {
  const p = ins.policy;
  if (!p) return ins.had ? 'a apólice foi terminada' : ins.state === 'falta' ? 'sem seguro' : 'sem apólice registada';
  const end = fmtDate(p.end_date);
  const when = ins.state === 'valido' ? `até ${end}`
    : ins.state === 'a_acabar' ? `${p.auto_renew ? 'renova-se' : 'acaba'} a ${end}`
    : ins.state === 'por_registar' ? `renovação de ${end} por registar`
    : ins.state === 'expirado' ? `acabou a ${end}` : `começa a ${fmtDate(p.start_date)}`;
  return [insurer ? insurerName(p) : null, when, PAYERS[p.payer]].filter(Boolean).join(' · ');
}

// Data e hora de uma mudança (guardada em UTC): "hoje, 14:05", "ontem, 09:10" ou "03/12/2026, 18:00".
export function whenText(s, today = todayLisbon()) {
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  const day = todayLisbon(d);
  const time = d.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
  const diff = diffDays(today, day);
  return `${diff === 0 ? 'hoje' : diff === 1 ? 'ontem' : fmtDate(day)}, ${time}`;
}

const statusLabel = s => (s ? STATUS[s]?.label || s : 'por verificar');
const plateLabel = v => PLATES[v] || 'por indicar';

/* ---------- painel ---------- */

function changeText(r, names, houses) {
  if (String(r.batch).startsWith('importacao')) return html`<b>Importação do Excel de conformidade</b> · ${plural(r.houses, 'casa', 'casas')}`;
  const who = names.get(r.user_id) || 'Alguém';
  const where = r.houses === 1 ? houses.get(r.house_id)?.name || 'uma casa' : plural(r.houses, 'casa', 'casas');
  const it = r.item && r.item === r.item_max ? ITEM[r.item] : null;
  if (r.kind === 'criada' && r.kind_max === 'criada') return html`<b>${who}</b> acrescentou a casa · ${where}`;
  if (r.kind === 'arquivada' && r.kind_max === 'arquivada') return html`<b>${who}</b> arquivou a casa · ${where}`;
  if (r.kind === 'reativada' && r.kind_max === 'reativada') return html`<b>${who}</b> voltou a usar a casa · ${where}`;
  if (!r.item && !r.item_max) return html`<b>${who}</b> alterou os dados da casa · ${where}`;
  if (it && r.kind === 'estado' && r.kind_max === 'estado' && r.to_value === r.to_value_max) return html`<b>${who}</b> marcou ${it.label}: ${statusLabel(r.to_value)} · ${where}`;
  if (it && r.kind === 'nota' && r.kind_max === 'nota') return html`<b>${who}</b> escreveu uma nota em ${it.label} · ${where}`;
  if (it && r.kind === 'placa' && r.kind_max === 'placa' && r.to_value === r.to_value_max) return html`<b>${who}</b> marcou o tamanho da placa AL: ${plateLabel(r.to_value)} · ${where}`;
  // Vários itens a OK de uma vez numa casa: o botão «Tudo OK».
  if (!it && r.houses === 1 && r.kind === 'estado' && r.kind_max === 'estado' && r.to_value === 'ok' && r.to_value_max === 'ok') return html`<b>${who}</b> marcou tudo OK · ${where}`;
  return html`<b>${who}</b> alterou ${it ? it.label : 'a verificação'} · ${where}`;
}

function dashKpis(rows) {
  const n = Object.fromEntries(STATE_ORDER.map(k => [k, 0]));
  for (const r of rows) n[r.state]++;
  return html`<div class="kpis al-kpis" role="group" aria-label="Casas por estado">
    ${STATE_ORDER.map(k => html`<button class="kpi k-${HOUSE_STATES[k].cls}" type="button" data-action="a-houses" data-state="${k}">
      <span>${HOUSE_STATES[k].label}</span><b>${n[k]}</b><small>${HOUSE_STATES[k].sub}</small></button>`)}
  </div>`;
}

function urgentCard(rows) {
  const list = rows.filter(r => r.state === 'urgente').sort((a, b) => b.urgent.length - a.urgent.length || compareText(a.h.name, b.h.name));
  return html`<section class="card">
    <div class="card-h"><h2>Casas urgentes</h2><span class="meta">${list.length ? plural(list.length, 'casa', 'casas') : 'Nenhuma'}</span></div>
    ${list.length ? html`<div class="dash-list">${list.slice(0, 8).map(r => html`<a class="dash-row" href="#alojamentos/casa-${r.h.id}">
        <span class="dr-t">${r.h.name}${cleanZone(r.h.zone) ? html`<small>${cleanZone(r.h.zone)}</small>` : ''}</span>
        <span class="dr-tags">${r.urgent.map(p => html`<span class="tag crit">${problemText(p)}</span>`)}</span>
      </a>`)}</div>
      ${list.length > 8 ? html`<div class="card-foot"><button class="btn btn-ghost btn-sm" type="button" data-action="a-houses" data-state="urgente">Ver as ${list.length} casas urgentes${icon('arrow-right', 'ico sm')}</button></div>` : ''}`
      : html`<p class="empty">${icon('check-circle')}Nenhuma casa urgente: o seguro, o registo, o livro de reclamações e a segurança estão em ordem (ou por verificar).</p>`}
  </section>`;
}

function insuranceCard(d, rows) {
  const n = Object.fromEntries(Object.keys(INSURANCE).map(k => [k, 0]));
  for (const r of rows) n[r.insurance.state]++;
  // Apólices que acabam nos próximos 30 dias (as que dão avisos).
  const replaced = replacedIds(d.policies);
  const active = new Set(rows.map(r => r.h.id));
  const soon = d.policies
    .filter(p => active.has(p.house_id) && p.status === 'ativa' && !replaced.has(p.id) && p.start_date <= d.today)
    .map(p => ({ p, left: diffDays(p.end_date, d.today) }))
    .filter(x => x.left >= 0 && x.left <= 30)
    .sort((a, b) => a.left - b.left);
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  const order = ['falta', 'expirado', 'por_registar', 'a_acabar', 'valido', 'por_verificar'];
  return html`<section class="card">
    <div class="card-h"><h2>Seguros</h2><a class="link" href="#alojamentos/seguros">Ver os seguros${icon('arrow-right', 'ico sm')}</a></div>
    <div class="dash-stats">${order.map(k => html`<button class="ds ${INSURANCE[k].cls}" type="button" data-action="a-ins" data-state="${k}">
      <b>${n[k]}</b><span>${INSURANCE[k].label}</span></button>`)}</div>
    <div class="dash-subh">Acabam nos próximos 30 dias</div>
    ${soon.length ? html`<div class="dash-list">${soon.slice(0, 6).map(({ p, left }) => html`<a class="dash-row" href="#alojamentos/apolice-${p.id}">
        <span class="dr-t">${names.get(p.house_id) || ''}<small>${insurerName(p)} · ${PAYERS[p.payer]}</small></span>
        <span class="dr-due num">${left === 0 ? 'hoje' : left === 1 ? 'amanhã' : `daqui a ${left} dias`}<small>${fmtDate(p.end_date)}</small></span>
      </a>`)}</div>${soon.length > 6 ? html`<p class="dash-more">e mais ${soon.length - 6}</p>` : ''}`
      : html`<p class="empty">Nenhuma apólice acaba nos próximos 30 dias.</p>`}
  </section>`;
}

function itemsCard(rows) {
  return html`<section class="card">
    <div class="card-h"><h2>Verificações</h2><a class="link" href="#alojamentos/verificar">Verificar${icon('arrow-right', 'ico sm')}</a></div>
    ${['doc', 'casa'].map(g => html`<div class="dash-subh">${GROUPS[g]}</div>
      <div class="prog-list">${ITEMS.filter(i => i.group === g).map(it => {
        const n = itemProgress(rows, it.key);
        const bad = n.falta + n.corrigir;
        return html`<a class="prog-row" href="${it.key === 'seguro' ? '#alojamentos/seguros' : `#alojamentos/verificar/${it.key}`}">
          <span class="pr-t">${it.label}${it.urgent ? html`<span class="c-urg" title="Item urgente">${icon('alert', 'ico xs')}</span>` : ''}</span>
          ${progressBar(n)}
          <span class="pr-n num">${n.done}/${n.total}${bad ? html`<b class="t-crit">${bad} com problemas</b>` : ''}</span>
        </a>`;
      })}</div>`)}
  </section>`;
}

function recentCard(d) {
  const names = new Map(d.users.map(u => [u.id, u.name]));
  const houses = new Map(d.houses.map(h => [h.id, h]));
  return html`<section class="card">
    <div class="card-h"><h2>Últimas alterações</h2></div>
    ${d.recent.length ? html`<ul class="changes">${d.recent.map(r => html`<li>
        <span class="ch-w">${changeText(r, names, houses)}</span><time class="num">${whenText(r.at, d.today)}</time></li>`)}</ul>`
      : html`<p class="empty">Ainda não há alterações.</p>`}
  </section>`;
}

// Vários apartamentos do mesmo prédio podem partilhar um registo; os outros casos são, quase sempre, um engano.
function repeatedCard(d) {
  const groups = [...repeatedNumbers(d.houses).values()]
    .sort((a, b) => b.length - a.length || compareText(a[0].al_number, b[0].al_number));
  if (!groups.length) return '';
  const houses = groups.reduce((n, list) => n + list.length, 0);
  return html`<section class="card">
    <div class="card-h"><h2>Mesmo número de registo</h2><span class="meta">${plural(groups.length, 'número', 'números')} · ${plural(houses, 'casa', 'casas')}</span></div>
    <p class="card-p">Pode estar certo (um registo para vários apartamentos do mesmo prédio). Se não estiver, corrija na ficha da casa.</p>
    <div class="reps">${groups.map(list => html`<details class="rep">
      <summary><b class="num">${list[0].al_number}</b><span class="rep-n">${plural(list.length, 'casa', 'casas')}</span><span class="rep-names">${list.map(h => h.name).join(', ')}</span>${icon('chevron-right', 'ico sm rep-i')}</summary>
      <ul>${list.map(h => html`<li><a class="link" href="#alojamentos/casa-${h.id}">${h.name}</a></li>`)}</ul>
    </details>`)}</div>
  </section>`;
}

export function renderDashboard(d, rows) {
  if (!rows.length) {
    return html`<div class="page-head"><div><span class="pill">Conformidade e seguros</span><h1>Painel</h1></div></div>
    <div class="empty-big">${icon('home')}<h2>Ainda não há casas</h2><p>As casas acrescentam-se em Alojamentos e aparecem logo aqui, nos seguros e na manutenção.</p>
      <a class="btn btn-primary" href="#casas">${icon('home')}Ir para Alojamentos</a></div>`;
  }
  const policies = d.policies.filter(p => p.status === 'ativa').length;
  return html`<div class="page-head">
    <div><span class="pill">Conformidade e seguros</span><h1>Painel</h1>
      <p class="sub">${plural(rows.length, 'casa', 'casas')} em alojamento local · ${plural(policies, 'apólice ativa', 'apólices ativas')}</p></div>
    <div class="actions">
      <a class="btn btn-ghost hide-tab" href="#alojamentos/casas">${icon('home')}Casas</a>
      <a class="btn btn-primary hide-tab" href="#alojamentos/verificar">${icon('clipboard')}Verificar</a>
    </div>
  </div>
  ${dashKpis(rows)}
  <div class="dash-grid">
    <div class="stack">${urgentCard(rows)}${itemsCard(rows)}</div>
    <div class="stack">${insuranceCard(d, rows)}${recentCard(d)}${repeatedCard(d)}</div>
  </div>`;
}

/* ---------- casas ---------- */

export const emptyHousesFilter = () => ({ q: '', zone: '', state: '', item: '', seguro: '', seguradora: '', titular: '', sort: 'nome' });
const filterOn = f => Boolean(norm(f.q).trim() || f.zone || f.state || f.item || f.seguro || f.seguradora || f.titular);
const hasProblem = (r, key) => [...r.urgent, ...r.pending].some(p => p.key === key);

// Filtro da seguradora: o nome sem acentos nem maiúsculas (insurerKey) ou NO_INSURER, para as apólices sem seguradora.
export const NO_INSURER = '__por_indicar__';
const insurerOf = r => cleanInsurer(r.insurance.policy?.insurer);
const insurerMatch = (r, k) => Boolean(r.insurance.policy) && (k === NO_INSURER ? !insurerOf(r) : insurerKey(insurerOf(r)) === k);

export function filterRows(rows, f) {
  const q = norm(f.q).trim();
  const zone = f.zone && f.zone !== NO_ZONE ? norm(cleanZone(f.zone)) : null;
  const list = rows.filter(r => (!f.state || r.state === f.state)
    && (!f.zone || (f.zone === NO_ZONE ? !cleanZone(r.h.zone) : norm(cleanZone(r.h.zone)) === zone))
    && (!f.item || (f.item === 'qualquer' ? r.urgent.length + r.pending.length > 0 : hasProblem(r, f.item)))
    && (!f.seguro || r.insurance.state === f.seguro)
    && (!f.seguradora || insurerMatch(r, f.seguradora))
    && (!f.titular || (f.titular === 'sem' ? !r.insurance.policy : r.insurance.policy?.payer === f.titular))
    && (!q || norm(`${r.h.name} ${r.h.zone || ''} ${r.h.al_number || ''} ${r.h.address || ''} ${insurerOf(r)}`).includes(q)));
  const byState = (a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  return list.sort((a, b) => (f.sort === 'estado' ? byState(a, b) : 0) || compareText(a.h.name, b.h.name));
}

const MX_KEYS = [...ITEMS.filter(i => i.group === 'doc' && i.key !== 'seguro').map(i => i.key), ...TEAM_ITEMS];
const SYMBOL = { ok: '✓', falta: '✕', corrigir: '!', na: '–' };

function cell(r, k) {
  const ch = r.checks.get(k), st = ch?.status || null;
  const label = `${ITEM[k].label}: ${st ? STATUS[st].label : 'por verificar'}${k === PLATE_ITEM ? ` · ${plateText(r.h.al_plate)}` : ''}${ch?.note ? ` · ${ch.note}` : ''}`;
  return html`<td class="mx-c"><button class="mxb ${st || 'none'}${ch?.note ? ' noted' : ''}" type="button" data-action="a-cell" data-house="${r.h.id}" data-item="${k}" title="${label}" aria-label="${r.h.name}, ${label}">${st ? SYMBOL[st] : ''}</button></td>`;
}

// Seguradora da apólice: em destaque (com o texto pesquisado marcado) ou «Seguradora por indicar», a cinzento.
function insurerTag(p, q) {
  const name = cleanInsurer(p.insurer);
  return name ? html`<b class="ins-co">${highlight(name, q)}</b>` : html`<span class="ins-co none">Seguradora por indicar</span>`;
}

function insuranceCell(r, f) {
  const p = r.insurance.policy;
  const body = html`${insuranceChip(r.insurance)}${p ? insurerTag(p, f.q) : ''}<small>${insuranceText(r.insurance)}</small>`;
  return p ? html`<a class="mx-ins" href="#alojamentos/apolice-${p.id}">${body}</a>` : html`<span class="mx-ins">${body}</span>`;
}

function matrix(list, f) {
  const doc = MX_KEYS.filter(k => ITEM[k].group === 'doc');
  return html`<div class="mx-wrap"><table class="mx">
    <thead>
      <tr><th class="mx-h" rowspan="2" scope="col">Casa</th><th rowspan="2" scope="col">Estado</th><th rowspan="2" scope="col">Seguro</th>
        <th class="mx-g" colspan="${doc.length}" scope="colgroup">Documentação</th><th class="mx-g" colspan="${TEAM_ITEMS.length}" scope="colgroup">Na casa</th></tr>
      <tr>${MX_KEYS.map(k => html`<th class="mx-v" scope="col" title="${ITEM[k].label}"><span>${ITEM[k].short}</span></th>`)}</tr>
    </thead>
    <tbody>${list.map(r => html`<tr>
      <th class="mx-h" scope="row"><a href="#alojamentos/casa-${r.h.id}">${highlight(r.h.name, f.q)}</a>${subLine(r.h) ? html`<small>${highlight(subLine(r.h), f.q)}</small>` : ''}</th>
      <td><span class="mx-st">${stateChip(r.state)}${allOkButton(r)}</span></td>
      <td>${insuranceCell(r, f)}</td>
      ${MX_KEYS.map(k => cell(r, k))}
    </tr>`)}</tbody>
  </table></div>`;
}

// Cartão de uma casa: o nome abre a ficha (e o cartão todo, com o CSS); o botão «Tudo OK» fica fora do link.
function houseCard(r, f) {
  const problems = [...r.urgent.map(p => [p, 'crit']), ...r.pending.map(p => [p, 'warn'])];
  const ok = allOkButton(r);
  return html`<div class="acard">
    <span class="ac-top"><a class="ac-t" href="#alojamentos/casa-${r.h.id}">${highlight(r.h.name, f.q)}</a>${stateChip(r.state)}</span>
    ${subLine(r.h) ? html`<span class="ac-s">${highlight(subLine(r.h), f.q)}</span>` : ''}
    <span class="ac-ins">${insuranceChip(r.insurance)}<span>${r.insurance.policy ? html`${insurerTag(r.insurance.policy, f.q)} · ` : ''}${insuranceText(r.insurance)}</span></span>
    ${problems.length ? html`<span class="ac-p">${problems.map(([p, cls]) => html`<span class="tag ${cls}">${problemText(p)}</span>`)}</span>` : ''}
    ${r.unknown.length || ok ? html`<span class="ac-f">${r.unknown.length ? html`<span class="ac-u">${plural(r.unknown.length, 'item por verificar', 'itens por verificar')}</span>` : ''}${ok}</span>` : ''}
  </div>`;
}

export const wideScreen = () => matchMedia('(min-width: 1061px)').matches;

export function houseResults(rows, f) {
  const list = filterRows(rows, f);
  const head = html`<p class="result-count">${list.length === rows.length ? plural(rows.length, 'casa', 'casas') : `${list.length} de ${plural(rows.length, 'casa', 'casas')}`}
    ${filterOn(f) ? html`<button class="link" type="button" data-action="a-clear">Limpar filtros</button>` : ''}
    ${list.length ? html`<button class="link" type="button" data-action="a-csv">${icon('download', 'ico sm')}Descarregar (Excel)</button>` : ''}</p>`;
  if (!list.length) return html`${head}<div class="empty-big"><p>Nenhuma casa com estes filtros.</p></div>`;
  return html`${head}${wideScreen()
    ? html`<section class="card">${matrix(list, f)}<p class="mx-legend"><span class="mxb ok">✓</span>OK <span class="mxb falta">✕</span>Em falta <span class="mxb corrigir">!</span>A corrigir <span class="mxb na">–</span>Não se aplica <span class="mxb none"></span>Por verificar <span class="mxb none noted"></span>Com nota · Toque num quadrado para o mudar.</p></section>`
    : html`<div class="acards">${list.map(r => houseCard(r, f))}</div>`}`;
}

export function stateChips(rows, f) {
  const n = Object.fromEntries(STATE_ORDER.map(k => [k, 0]));
  for (const r of rows) n[r.state]++;
  return html`<button class="chip" type="button" data-action="a-state" data-state="" aria-pressed="${String(!f.state)}">Todas<span class="chip-n">${rows.length}</span></button>
    ${STATE_ORDER.map(k => html`<button class="chip" type="button" data-action="a-state" data-state="${k}" aria-pressed="${String(f.state === k)}">${HOUSE_STATES[k].label}<span class="chip-n">${n[k]}</span></button>`)}`;
}

const opt = (v, label, cur) => html`<option value="${v}"${cur === v ? raw(' selected') : ''}>${label}</option>`;

const extraFilters = f => [f.zone, f.item, f.seguro, f.seguradora, f.titular].filter(Boolean).length + (f.sort !== 'nome' ? 1 : 0);

export function filtersToggle(f, open) {
  const n = extraFilters(f);
  return html`${icon('filter', 'ico sm')}${open ? 'Esconder filtros' : 'Filtros'}${n ? html`<span class="chip-n">${n}</span>` : ''}`;
}

// open: no telemóvel os filtros ficam escondidos atrás do botão «Filtros».
export function renderHousesPage(rows, f, { open = false } = {}) {
  const zones = zonesOf(rows.map(r => r.h));
  const noZone = rows.filter(r => !cleanZone(r.h.zone)).length;
  if (f.zone && f.zone !== NO_ZONE && !zones.some(z => z.zone === f.zone)) f.zone = '';
  const insurers = insurersOf(rows.map(r => r.insurance.policy).filter(Boolean));
  const noInsurer = rows.filter(r => r.insurance.policy && !insurerOf(r)).length;
  if (f.seguradora && f.seguradora !== NO_INSURER && !insurers.some(i => insurerKey(i.name) === f.seguradora)) f.seguradora = '';
  return html`<div class="page-head">
    <div><span class="pill">Conformidade e seguros</span><h1>Conformidade</h1>
      <p class="sub">Estado de cada casa: seguro, documentação e o que tem de estar na casa. As casas acrescentam-se e arquivam-se em <a class="link" href="#casas">Alojamentos</a>.</p></div>
    <div class="actions">
      <a class="btn btn-ghost hide-tab" href="#alojamentos/verificar">${icon('clipboard')}Verificar</a>
    </div>
  </div>
  <div class="toolbar">
    <label class="search">${icon('search')}<input id="aSearch" type="search" value="${f.q}" placeholder="Pesquisar por casa, registo ou seguradora" aria-label="Pesquisar casas" autocomplete="off"></label>
    <div class="chips" id="aStates" role="group" aria-label="Estado">${stateChips(rows, f)}</div>
  </div>
  <button class="btn btn-ghost btn-sm al-ftoggle" id="aFiltersBtn" type="button" data-action="a-filters" aria-expanded="${String(open)}" aria-controls="aFilters">${filtersToggle(f, open)}</button>
  <div class="toolbar al-filters${open ? ' open' : ''}" id="aFilters">
    ${zones.length ? html`<select class="inline" id="aZone" aria-label="Zona">${opt('', 'Todas as zonas', f.zone)}
      ${zones.map(z => opt(z.zone, `${z.zone} (${z.n})`, f.zone))}${noZone ? opt(NO_ZONE, `Sem zona (${noZone})`, f.zone) : ''}</select>` : ''}
    <select class="inline" id="aItem" aria-label="Em falta ou a corrigir">${opt('', 'Em falta ou a corrigir: tudo', f.item)}${opt('qualquer', 'Com algo em falta ou a corrigir', f.item)}
      ${['doc', 'casa'].map(g => html`<optgroup label="${GROUPS[g]}">${ITEMS.filter(i => i.group === g).map(i => opt(i.key, `${i.label} em falta ou a corrigir`, f.item))}</optgroup>`)}</select>
    <select class="inline" id="aSeguro" aria-label="Seguro">${opt('', 'Seguro: todos', f.seguro)}${Object.entries(INSURANCE).map(([k, s]) => opt(k, `Seguro: ${s.label.toLowerCase()}`, f.seguro))}</select>
    ${insurers.length || noInsurer ? html`<select class="inline" id="aSeguradora" aria-label="Seguradora">${opt('', 'Todas as seguradoras', f.seguradora)}
      ${insurers.map(i => opt(insurerKey(i.name), `${i.name} (${i.n})`, f.seguradora))}${noInsurer ? opt(NO_INSURER, `Seguradora por indicar (${noInsurer})`, f.seguradora) : ''}</select>` : ''}
    <select class="inline" id="aTitular" aria-label="Titular do seguro">${opt('', 'Titular: todos', f.titular)}${opt('hd', 'Titular: HD Properties', f.titular)}${opt('proprietario', 'Titular: proprietário', f.titular)}${opt('sem', 'Sem apólice', f.titular)}</select>
    <select class="inline" id="aSort" aria-label="Ordenar">${opt('nome', 'Ordenar por nome', f.sort)}${opt('estado', 'Ordenar por estado', f.sort)}</select>
  </div>
  <div id="aResults">${houseResults(rows, f)}</div>`;
}

// Folha para o Excel (separador ";", como as outras da aplicação), com as casas que o filtro mostra.
export function housesCsv(rows, f) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Casa', 'Zona', 'Número de registo', 'Estado', 'Seguro', 'Seguro: fim do período', 'Titular do seguro', 'Seguradora',
    ...ITEMS.filter(i => i.key !== 'seguro').flatMap(i => (i.key === PLATE_ITEM ? [i.label, 'Tamanho da placa AL'] : [i.label])), 'Notas dos itens', 'Notas'];
  const lines = [head.map(cell).join(';')];
  for (const r of filterRows(rows, f)) {
    const p = r.insurance.policy;
    const notes = ITEMS.map(i => (r.checks.get(i.key)?.note ? `${i.label}: ${r.checks.get(i.key).note}` : null)).filter(Boolean).join(' | ');
    lines.push([
      r.h.name, cleanZone(r.h.zone), r.h.al_number, HOUSE_STATES[r.state].label, INSURANCE[r.insurance.state].label,
      p ? fmtDate(p.end_date) : '', p ? PAYERS[p.payer] : '', p ? String(p.insurer || '') : '',
      ...ITEMS.filter(i => i.key !== 'seguro').flatMap(i => {
        const st = statusLabel(r.checks.get(i.key)?.status);
        return i.key === PLATE_ITEM ? [st, PLATES[r.h.al_plate] || ''] : [st];
      }), notes, r.h.notes,
    ].map(cell).join(';'));
  }
  return '﻿' + lines.join('\r\n');
}

/* ---------- ficha de uma casa ---------- */

// Estado de uma casa a partir dos dados (também para uma casa arquivada, que não está na lista).
export function rowFor(d, house) {
  const checks = checksByHouse((d.checks || []).filter(c => c.house_id === house.id)).get(house.id) || new Map();
  const insurance = insuranceOf(house.id, d.policies, checks.get('seguro'), d.today);
  return { h: house, checks, insurance, ...houseState(checks, insurance) };
}

function stateNotice(r) {
  const list = items => items.map(p => problemText(p)).join(' · ');
  if (r.state === 'urgente') return html`<div class="notice crit">${icon('alert', 'ico sm')}<div><b>Urgente</b><p>${list(r.urgent)}${r.pending.length ? html`<br>Também: ${list(r.pending)}` : ''}</p></div></div>`;
  if (r.state === 'pendente') return html`<div class="notice warn">${icon('alert', 'ico sm')}<div><b>Pendente</b><p>${list(r.pending)}</p></div></div>`;
  if (r.state === 'por_verificar') return html`<div class="notice info">${icon('clipboard', 'ico sm')}<div><b>Por verificar</b><p>${r.unknown.map(k => ITEM[k].label).join(', ')}.</p></div></div>`;
  return html`<div class="notice ok">${icon('check-circle', 'ico sm')}<div><b>Conforme</b><p>Tudo verificado e em ordem.</p></div></div>`;
}

function insuranceRow(r) {
  const ins = r.insurance, p = ins.policy, h = r.h;
  return html`<div class="crow">
    <div class="c-main">
      <span class="c-t">${ITEM.seguro.label}<span class="c-urg" title="Item urgente">${icon('alert', 'ico xs')}</span></span>
      <span class="v-s">${insuranceText(ins, { insurer: true })}</span>
      ${ins.note && !p ? html`<span class="v-note">${icon('message', 'ico xs')}<span>${ins.note}</span></span>` : ''}
    </div>
    <div class="c-ins">
      ${insuranceChip(ins)}
      ${p ? html`<a class="btn btn-ghost btn-sm" href="#alojamentos/apolice-${p.id}">Ver a apólice</a>` : html`<button class="btn btn-primary btn-sm" type="button" data-action="i-new" data-house="${h.id}">${icon('plus', 'ico sm')}Registar apólice</button>`}
      ${p && ['por_registar', 'expirado'].includes(ins.state) ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="i-renew" data-id="${p.id}">${icon('repeat', 'ico sm')}Registar renovação</button>` : ''}
      ${!p && !ins.had ? marks(ITEM.seguro, h, r.checks.get('seguro')) : ''}
    </div>
  </div>`;
}

function policiesCard(d, h) {
  const replaced = replacedIds(d.policies);
  const list = d.policies.filter(p => p.house_id === h.id)
    .map(p => ({ ...p, state: policyState(p, d.today, replaced.has(p.id)) }))
    .sort((a, b) => (a.status === b.status ? b.end_date.localeCompare(a.end_date) : a.status === 'ativa' ? -1 : 1));
  const cls = { em_vigor: 'done', a_renovar: 'warn', por_registar: 'warn', expirada: 'open', futura: 'brand', substituida: 'mute', terminada: 'mute' };
  return html`<section class="card">
    <div class="card-h"><h2>Apólices</h2><button class="btn btn-ghost btn-sm" type="button" data-action="i-new" data-house="${h.id}">${icon('plus', 'ico sm')}Nova apólice</button></div>
    ${list.length ? html`<div class="ins-list">${list.map(p => html`<div class="ins-row">
        <a class="ir-main" href="#alojamentos/apolice-${p.id}"><span class="ir-t">${policyName(p)}</span>
          <span class="ir-s">${insurerName(p)}${p.policy_number ? ` · nº ${p.policy_number}` : ''} · ${fmtDate(p.start_date)} a ${fmtDate(p.end_date)} · ${PAYERS[p.payer]}</span></a>
        <div class="ir-side"><span class="st ${cls[p.state]}">${POLICY_STATES[p.state]}</span></div>
      </div>`)}</div>` : html`<p class="empty">Sem apólices registadas.</p>`}
  </section>`;
}

// Dados da casa no histórico: [nome, o que se escreve quando ficou vazio]. O nome mostra também o que era antes.
const LOG_KIND = {
  numero: ['Nº de registo', 'apagado'], notas: ['Notas', 'apagadas'],
  zona: ['Zona', 'apagada'], morada: ['Morada', 'apagada'],
};
function logLine(l) {
  if (l.kind === 'estado') return html`<b>${ITEM[l.item]?.label || l.item}</b>: ${statusLabel(l.from_value)} → ${statusLabel(l.to_value)}`;
  if (l.kind === 'nota') return html`<b>${ITEM[l.item]?.label || l.item}</b>: ${l.to_value ? html`nota «${l.to_value}»` : 'nota apagada'}`;
  if (l.kind === 'criada') return html`<b>Casa acrescentada</b>`;
  if (l.kind === 'arquivada') return html`<b>Casa arquivada</b>`;
  if (l.kind === 'reativada') return html`<b>Casa reativada</b>`;
  if (l.kind === 'nome') return html`<b>Nome</b>: ${l.from_value} → ${l.to_value}`;
  if (l.kind === 'placa') return html`<b>Tamanho da placa AL</b>: ${plateLabel(l.from_value)} → ${plateLabel(l.to_value)}`;
  const [label, empty] = LOG_KIND[l.kind] || [l.kind, 'apagado'];
  return html`<b>${label}</b>: ${l.to_value || empty}`;
}

// «Tudo OK»: vários itens a OK na mesma ação ficam numa linha, com o que estava em falta ou a corrigir.
const okMark = l => l.kind === 'estado' && l.to_value === 'ok' && !String(l.batch).startsWith('importacao');
function logGroups(log) {
  const out = [];
  for (const l of log) {
    const last = out.at(-1);
    if (last && l.batch && last[0].batch === l.batch && okMark(l) && last.every(okMark)) last.push(l);
    else out.push([l]);
  }
  return out;
}

const ITEM_ORDER = new Map(ITEMS.map((it, i) => [it.key, i]));
function allOkLine(lines) {
  const before = lines.filter(l => ['falta', 'corrigir'].includes(l.from_value))
    .sort((a, b) => (ITEM_ORDER.get(a.item) ?? 99) - (ITEM_ORDER.get(b.item) ?? 99))
    .map(l => `${ITEM[l.item]?.label || l.item} ${l.from_value === 'falta' ? 'em falta' : 'a corrigir'}`);
  return html`<b>Tudo OK</b>: ${plural(lines.length, 'item passou', 'itens passaram')} a OK${before.length ? ` (antes: ${before.join(', ')})` : ''}`;
}

function historyCard(log, today) {
  return html`<section class="card">
    <div class="card-h"><h2>Histórico</h2><span class="meta">As alterações mais recentes</span></div>
    ${log.length ? html`<ul class="changes">${logGroups(log).map(([l, ...more]) => html`<li><span class="ch-w">${more.length ? allOkLine([l, ...more]) : logLine(l)}<small>${String(l.batch).startsWith('importacao') ? 'Importação do Excel' : l.user_name || 'Alguém'}</small></span><time class="num">${whenText(l.created_at, today)}</time></li>`)}</ul>`
      : html`<p class="empty">Ainda sem alterações.</p>`}
  </section>`;
}

export function renderRecord(d, hd) {
  const h = hd.house;
  const r = rowFor(d, { ...h, ...(d.houses.find(x => x.id === h.id) || {}) });
  const rep = [...repeatedNumbers(d.houses).values()].find(list => list.some(x => x.id === h.id));
  // O que está em curso na manutenção (não vem para a conta só dos alojamentos, que também não cria tarefas).
  const m = hd.maintenance;
  const task = Boolean(m);
  const docKeys = ITEMS.filter(i => i.group === 'doc' && !['seguro', 'registo_al'].includes(i.key)).map(i => i.key);
  return html`<a class="back" href="#alojamentos/casas">${icon('arrow-left', 'ico sm')}Conformidade</a>
  <div class="page-head" style="margin-top:12px">
    <div><span class="pill">Alojamento</span><h1>${r.h.name}</h1>
      <p class="sub">${[cleanZone(r.h.zone), r.h.al_number ? `Registo ${r.h.al_number}` : 'Sem número de registo', r.h.address].filter(Boolean).join(' · ')}</p>
      ${r.h.active ? '' : html`<p class="sub"><span class="st mute">Arquivada</span></p>`}</div>
    <div class="actions">
      ${allOkButton(r, { big: true })}
      <button class="btn btn-ghost" type="button" data-action="a-edit-house">${icon('pencil')}Editar dados</button>
      ${m ? html`<button class="btn btn-ghost" type="button" data-action="new-task" data-house="${r.h.id}">${icon('plus')}Nova tarefa</button>
      <a class="btn btn-ghost" href="#casa-${r.h.id}">${icon('wrench')}Na manutenção</a>` : ''}
    </div>
  </div>
  ${r.h.active ? stateNotice(r) : html`<div class="notice info">${icon('archive', 'ico sm')}<span>Casa arquivada: já não conta na conformidade nem nos seguros. Para a voltar a usar, abra <a class="link" href="#casas">Alojamentos</a>, escolha «Arquivadas» e, nesta casa, Editar e Reativar.</span></div>`}
  ${rep ? html`<div class="notice warn">${icon('alert', 'ico sm')}<span>O número de registo ${r.h.al_number} também está em ${rep.filter(x => x.id !== h.id).map(x => x.name).join(', ')}. Confirme qual é o certo.</span></div>` : ''}
  <div class="two">
    <div class="stack">
      <section class="card">
        <div class="card-h"><h2>Documentação</h2><span class="meta">Só com acesso à conformidade</span></div>
        <div class="crows">
          ${checkRow(r.h, ITEM.registo_al, r.checks.get('registo_al'), {
            task, sub: r.h.al_number ? `Nº ${r.h.al_number}` : 'Sem número de registo',
            extra: html`<button class="link c-task" type="button" data-action="a-edit-house" data-focus="al_number">${icon('pencil', 'ico xs')}${r.h.al_number ? 'Alterar o número' : 'Escrever o número'}</button>`,
          })}
          ${insuranceRow(r)}
          ${docKeys.map(k => checkRow(r.h, ITEM[k], r.checks.get(k), { task }))}
        </div>
      </section>
      <section class="card">
        <div class="card-h"><h2>Na casa</h2><span class="meta">A equipa também vê e marca</span></div>
        ${checkRows(r.h, r.checks, TEAM_ITEMS, { task })}
      </section>
    </div>
    <div class="stack">
      ${policiesCard(d, r.h)}
      <section class="card">
        <div class="card-h"><h2>Notas</h2><button class="btn btn-ghost btn-sm" type="button" data-action="a-edit-house" data-focus="notes">${icon('pencil', 'ico sm')}Editar</button></div>
        <div class="card-b">${r.h.notes ? html`<div class="ins-notes" style="margin:0">${r.h.notes}</div>` : html`<p class="muted">Sem notas. Por exemplo: licença em nome do proprietário, onde fica a chave, contactos.</p>`}</div>
      </section>
      ${m ? html`<section class="card">
        <div class="card-h"><h2>Manutenção</h2><a class="link" href="#casa-${r.h.id}">Abrir a casa${icon('arrow-right', 'ico sm')}</a></div>
        <div class="card-b"><div class="m-stats">
          <span class="st ${m.open_tasks ? 'open' : 'mute'}">${plural(m.open_tasks, 'tarefa por fazer', 'tarefas por fazer')}</span>
          <span class="st ${m.open_quotes ? 'brand' : 'mute'}">${plural(m.open_quotes, 'orçamento em curso', 'orçamentos em curso')}</span>
        </div></div>
      </section>` : ''}
      ${historyCard(hd.log, d.today)}
    </div>
  </div>`;
}

