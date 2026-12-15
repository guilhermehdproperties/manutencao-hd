// Seguros (na área Conformidade e seguros): páginas do seguro de cada casa, das apólices, de cada apólice, dos custos e das definições.
import { html, icon, eur, plural, fmtDate, norm, highlight } from '../core.js';
import { diffDays } from '../dates.js';
import { sortHouses, zonesOf, cleanZone, compareText, NO_ZONE } from '../houses.js';
import { telHref, waHref } from '../views-quotes.js';
import * as R from './regras.js';
import { insuranceOf, INSURANCE, ITEM } from '../alojamentos/regras.js';
import { marks } from '../alojamentos/marcar.js';

/* ---------- dados calculados ---------- */

// Estado de cada apólice e seguro obrigatório de cada casa em uso (as arquivadas não contam).
// Sem apólice, a casa fica "por verificar" ou "em falta" (se já teve uma ou se alguém a marcou em falta).
export function model(d) {
  const today = d.today;
  const houses = new Map(d.houses.map(h => [h.id, h]));
  const replaced = R.replacedIds(d.policies);
  const policies = d.policies.map(p => ({
    ...p,
    house_name: houses.get(p.house_id)?.name || 'Casa apagada',
    zone: houses.get(p.house_id)?.zone || null,
    house_active: Boolean(houses.get(p.house_id)?.active),
    state: R.policyState(p, today, replaced.has(p.id)),
    left: diffDays(p.end_date, today),
  }));
  const byHouse = Map.groupBy(d.policies, p => p.house_id);
  const mark = new Map((d.checks || []).filter(c => c.item === 'seguro').map(c => [c.house_id, c]));
  const covers = sortHouses(d.houses.filter(h => h.active))
    .map(h => ({ h, mark: mark.get(h.id) || null, ...insuranceOf(h.id, byHouse.get(h.id) || [], mark.get(h.id), today) }));
  return { today, houses, policies, covers };
}

/* ---------- peças comuns ---------- */

// Seguro de cada casa: cor, nome no painel e etiqueta em cada linha (os estados vêm de alojamentos/regras.js).
const COVER_TEXT = {
  falta: { kpi: 'Em falta', sub: 'sem seguro em vigor' },
  expirado: { kpi: 'Expirados', sub: 'acabaram e não se renovam sozinhos' },
  por_registar: { kpi: 'Renovação por registar', sub: 'passou a data de renovação' },
  a_acabar: { kpi: 'Acabam em breve', sub: 'nos próximos 15 dias' },
  valido: { kpi: 'Válidos', sub: 'multirriscos em vigor' },
  por_verificar: { kpi: 'Por verificar', sub: 'sem apólice registada' },
};
export const COVER = Object.fromEntries(Object.entries(COVER_TEXT).map(([k, t]) => [k, { ...t, cls: INSURANCE[k].cls, label: INSURANCE[k].label }]));
const COVER_ORDER = Object.keys(COVER);

const STATE_CLS = { em_vigor: 'done', a_renovar: 'warn', por_registar: 'warn', expirada: 'open', futura: 'brand', substituida: 'mute', terminada: 'mute' };
export const stateChip = p => html`<span class="st ${STATE_CLS[p.state]}">${R.STATES[p.state]}</span>`;

const inDays = n => (n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `daqui a ${n} dias`);
export const periodText = p => `${fmtDate(p.start_date)} a ${fmtDate(p.end_date)}`;

// Quando acaba (ou acabou) o período atual de uma apólice, conforme o estado.
export function dueText(p) {
  const end = fmtDate(p.end_date);
  switch (p.state) {
    case 'futura': return `começa a ${fmtDate(p.start_date)}`;
    case 'a_renovar': return `${p.auto_renew ? 'renova-se' : 'acaba'} ${inDays(p.left)} (${end})`;
    case 'por_registar': return `renovação de ${end} por registar`;
    case 'expirada': return `acabou a ${end}`;
    default: return `até ${end}`;
  }
}

const policyLine = p => [R.policyName(p), R.insurerName(p), p.policy_number ? `nº ${p.policy_number}` : null].filter(Boolean).join(' · ');
const zoneOf = h => cleanZone(h?.zone);

// Linha de uma apólice (painel e lista das apólices).
function policyRow(p, { renew = false, query = '' } = {}) {
  return html`<div class="ins-row">
    <a class="ir-main" href="#alojamentos/apolice-${p.id}">
      <span class="ir-t">${highlight(p.house_name, query)}</span>
      <span class="ir-s">${highlight(policyLine(p), query)}${p.broker_name ? html` · ${highlight(p.broker_name, query)}` : ''}</span>
    </a>
    <div class="ir-side">
      <span class="ir-due num">${dueText(p)}${p.premium != null ? html`<small>${eur(p.premium)} por ano</small>` : ''}</span>
      ${stateChip(p)}
      ${renew ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="i-renew" data-id="${p.id}">${icon('repeat', 'ico sm')}Registar renovação</button>` : ''}
    </div>
  </div>`;
}

/* ---------- painel ---------- */

export const emptyPanelFilter = () => ({ q: '', zone: '', cover: '' });

function filteredCovers(m, f) {
  const q = norm(f.q).trim();
  const zone = f.zone && f.zone !== NO_ZONE ? norm(cleanZone(f.zone)) : null;
  return m.covers
    .filter(c => (!f.cover || c.state === f.cover)
      && (!f.zone || (f.zone === NO_ZONE ? !zoneOf(c.h) : norm(zoneOf(c.h)) === zone))
      && (!q || norm(`${c.h.name} ${c.h.zone || ''} ${c.h.al_number || ''} ${c.policy?.insurer || ''} ${c.policy?.policy_number || ''}`).includes(q)))
    .sort((a, b) => COVER_ORDER.indexOf(a.state) - COVER_ORDER.indexOf(b.state) || compareText(a.h.name, b.h.name));
}

function coverDetail(c) {
  const p = c.policy;
  if (!p) return c.had ? 'a apólice multirriscos foi terminada' : c.state === 'falta' ? 'sem seguro' : 'sem apólice multirriscos registada';
  const end = fmtDate(p.end_date);
  const when = c.state === 'valido' ? `até ${end}`
    : c.state === 'a_acabar' ? `${p.auto_renew ? 'renova-se' : 'acaba'} ${inDays(c.left)} (${end})`
    : c.state === 'por_registar' ? `renovação de ${end} por registar`
    : c.state === 'expirado' ? `acabou a ${end}` : `começa a ${fmtDate(p.start_date)}`;
  return `${R.insurerName(p)} · ${when} · ${R.PAYERS[p.payer] || p.payer}`;
}

// Sem apólice: registar uma ou, se a casa nunca teve, marcá-la "em falta" (com uma nota, se for preciso).
function coverAction(c) {
  const p = c.policy;
  if (!p) {
    return html`<button class="btn btn-primary btn-sm" type="button" data-action="i-new" data-house="${c.h.id}">${icon('plus', 'ico sm')}Registar apólice</button>
      ${c.had ? '' : marks(ITEM.seguro, c.h, c.mark)}`;
  }
  if (c.state === 'valido' || c.state === 'falta') return '';
  return html`<button class="btn btn-ghost btn-sm" type="button" data-action="i-renew" data-id="${p.id}">${icon('repeat', 'ico sm')}Registar renovação</button>`;
}

export function houseRows(m, f) {
  const list = filteredCovers(m, f);
  if (!list.length) return html`<p class="empty">Nenhuma casa com estes filtros.</p>`;
  return html`<div class="ins-list">${list.map(c => {
    const note = !c.policy && c.note ? html`<span class="v-note">${icon('message', 'ico xs')}<span>${highlight(c.note, f.q)}</span></span>` : '';
    const main = html`<span class="ir-t">${highlight(c.h.name, f.q)}</span>
      <span class="ir-s">${zoneOf(c.h) ? html`${highlight(zoneOf(c.h), f.q)} · ` : ''}${coverDetail(c)}</span>${note}`;
    return html`<div class="ins-row">
      <a class="ir-main" href="${c.policy ? `#alojamentos/apolice-${c.policy.id}` : `#alojamentos/casa-${c.h.id}`}">${main}</a>
      <div class="ir-side"><span class="st ${COVER[c.state].cls}">${COVER[c.state].label}</span>${coverAction(c)}</div>
    </div>`;
  })}</div>`;
}

export function houseCount(m, f) {
  const n = filteredCovers(m, f).length;
  const shown = f.cover ? html` · A mostrar: ${COVER[f.cover].label.toLowerCase()} · <button class="link" type="button" data-action="i-cover" data-key="${f.cover}">Ver todas</button>` : '';
  return html`${plural(n, 'casa', 'casas')}${shown}`;
}

export function renderPanel(d, m, f) {
  const count = Object.fromEntries(COVER_ORDER.map(k => [k, 0]));
  for (const c of m.covers) count[c.state]++;
  // As casas arquivadas (que a HD deixou de gerir) não entram: as apólices delas não dão avisos.
  const attention = m.policies.filter(p => p.house_active && ['a_renovar', 'por_registar', 'expirada'].includes(p.state)).sort((a, b) => a.left - b.left);
  const zones = zonesOf(m.covers.map(c => c.h));
  const noZone = m.covers.filter(c => !zoneOf(c.h)).length;
  if (f.zone && f.zone !== NO_ZONE && !zones.some(z => z.zone === f.zone)) f.zone = '';
  return html`<div class="page-head">
    <div><span class="pill">Conformidade e seguros</span><h1>Seguros das casas</h1>
      <p class="sub">O seguro multirriscos com responsabilidade civil é obrigatório no alojamento local.</p></div>
    <div class="actions">
      <a class="btn btn-ghost" href="#alojamentos/apolices">${icon('shield')}Apólices</a>
      <a class="btn btn-ghost" href="#alojamentos/custos">${icon('euro')}Custos</a>
      <a class="btn btn-ghost" href="#alojamentos/definicoes">${icon('settings')}Avisos</a>
    </div>
  </div>
  ${d.settings.email_configured ? '' : html`<div class="notice warn">${icon('alert', 'ico sm')}<span>O envio de email ainda não está configurado: por agora, os avisos de renovação só aparecem no telemóvel.</span></div>`}
  ${d.policies.length ? '' : html`<div class="notice info">${icon('shield', 'ico sm')}<div><b>Ainda não há apólices registadas</b>
    <p>Registe a apólice multirriscos de cada casa, com a data de fim e o prémio. A partir daí, a aplicação avisa por email e no telemóvel 15 e 3 dias antes de cada renovação.</p></div></div>`}
  <div class="kpis ins-kpis" role="group" aria-label="Filtrar as casas pelo seguro">
    ${COVER_ORDER.map(k => html`<button class="kpi k-${COVER[k].cls}" type="button" data-action="i-cover" data-key="${k}" aria-pressed="${String(f.cover === k)}">
      <span>${COVER[k].kpi}</span><b>${count[k]}</b><small>${COVER[k].sub}</small></button>`)}
  </div>
  ${attention.length ? html`<section class="card ins-attention">
    <div class="card-h"><h2>Precisam de atenção</h2><span class="meta">${plural(attention.length, 'apólice', 'apólices')}, da mais urgente para a menos urgente</span></div>
    <div class="ins-list">${attention.map(p => policyRow(p, { renew: true }))}</div>
  </section>` : ''}
  <div class="section-title"><h2>Casas</h2><span class="meta" id="insHouseCount">${houseCount(m, f)}</span></div>
  <div class="toolbar">
    <label class="search">${icon('search')}<input id="insHouseSearch" type="search" value="${f.q}" placeholder="Pesquisar por casa, zona, seguradora ou nota" aria-label="Pesquisar casas" autocomplete="off"></label>
    ${zones.length ? html`<select class="inline" id="insZone" aria-label="Zona"><option value="">Todas as zonas</option>
      ${zones.map(z => html`<option value="${z.zone}"${f.zone === z.zone ? ' selected' : ''}>${z.zone} (${z.n})</option>`)}
      ${noZone ? html`<option value="${NO_ZONE}"${f.zone === NO_ZONE ? ' selected' : ''}>Sem zona (${noZone})</option>` : ''}</select>` : ''}
  </div>
  <section class="card" id="insHouses">${houseRows(m, f)}</section>`;
}

/* ---------- apólices ---------- */

export const STATUS_FILTERS = { ativas: 'Ativas', terminadas: 'Terminadas', todas: 'Todas' };

export function policyList(m, f) {
  const q = norm(f.q).trim();
  const list = m.policies
    .filter(p => (f.status === 'todas' || (f.status === 'ativas') === (p.status === 'ativa'))
      && (!q || norm(`${p.house_name} ${p.zone || ''} ${R.policyName(p)} ${p.insurer || ''} ${p.policy_number || ''} ${p.broker_name || ''}`).includes(q)))
    .sort((a, b) => compareText(a.house_name, b.house_name) || (a.type === b.type ? 0 : a.type === R.MANDATORY ? -1 : 1) || b.end_date.localeCompare(a.end_date));
  if (!list.length) return html`<p class="empty">Nenhuma apólice com estes filtros.</p>`;
  return html`<div class="ins-list">${list.map(p => policyRow(p, { query: f.q }))}</div>`;
}

export function renderPolicies(m, f) {
  const active = m.policies.filter(p => p.status === 'ativa').length;
  const ended = m.policies.length - active;
  if (!m.policies.length) {
    return html`<div class="page-head"><div><span class="pill">Seguros</span><h1>Apólices</h1></div></div>
    <div class="empty-big">${icon('shield')}<h2>Ainda não há apólices</h2>
      <p>Registe a apólice multirriscos de cada casa para receber os avisos de renovação e ver os custos por ano.</p>
      <button class="btn btn-primary" type="button" data-action="i-new">${icon('plus')}Nova apólice</button></div>`;
  }
  return html`<div class="page-head">
    <div><span class="pill">Seguros</span><h1>Apólices</h1>
      <p class="sub">${plural(active, 'apólice ativa', 'apólices ativas')}${ended ? ` · ${plural(ended, 'terminada', 'terminadas')}` : ''}</p></div>
  </div>
  <div class="toolbar">
    <label class="search">${icon('search')}<input id="insPolicySearch" type="search" value="${f.q}" placeholder="Pesquisar por casa, seguradora, nº ou mediador" aria-label="Pesquisar apólices" autocomplete="off"></label>
    <div class="chips" role="group" aria-label="Mostrar">${Object.entries(STATUS_FILTERS).map(([k, l]) => html`<button class="chip" type="button" data-action="i-status" data-key="${k}" aria-pressed="${String(f.status === k)}">${l}</button>`)}</div>
  </div>
  <section class="card" id="insPolicies">${policyList(m, f)}</section>`;
}

/* ---------- uma apólice ---------- */

export const fileUrl = fid => `/ficheiros/seguros/${fid}`;
export const ACCEPT = 'application/pdf,image/*,.doc,.docx,.xls,.xlsx';

// "15 dias antes do fim", "1.ª semana depois do fim"
export const stepText = step => (step > 0 ? `${step} dias antes do fim` : `${-step}.ª semana depois do fim`);
const CHANNEL = { email: 'Email', telemovel: 'Telemóvel' };
const sentAt = s => new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Lisbon' });

// Estados em que a data importa (no período atual mostra-se quanto falta ou há quanto tempo passou).
const URGENT = ['futura', 'a_renovar', 'por_registar', 'expirada'];

function factsCard(p, house) {
  const money = v => (v != null ? eur(v) : null);
  const capitals = [['Responsabilidade civil', money(p.capital_rc)], ['Edifício', money(p.capital_building)], ['Recheio', money(p.capital_contents)]].filter(([, v]) => v);
  const pay = [p.pay_freq ? R.FREQS[p.pay_freq] : null, p.pay_method ? R.METHODS[p.pay_method] : null].filter(Boolean).join(' · ');
  const contacts = p.broker_phone || p.broker_email || p.assistance_phone;
  return html`<section class="card">
    <div class="card-h"><h2>Apólice</h2>${stateChip(p)}</div>
    <div class="card-b">
      <dl class="kv">
        <dt>Casa</dt><dd><a class="link" href="#alojamentos/casa-${p.house_id}">${house?.name || p.house_name}</a>${zoneOf(house) ? html`<span class="kv-sub">${zoneOf(house)}</span>` : ''}</dd>
        <dt>Seguro</dt><dd>${R.policyName(p)}${p.type === R.MANDATORY ? html`<span class="kv-sub">Obrigatório no alojamento local</span>` : ''}</dd>
        <dt>Seguradora</dt><dd>${R.insurerName(p)}</dd>
        <dt>Nº da apólice</dt><dd>${p.policy_number || '—'}</dd>
        <dt>Período atual</dt><dd class="num">${periodText(p)}${URGENT.includes(p.state) ? html`<span class="kv-sub">${dueText(p)}</span>` : ''}</dd>
        <dt>Renovação</dt><dd>${p.auto_renew ? 'Automática' : 'Não se renova sozinha'}</dd>
        <dt>Prémio anual</dt><dd class="num">${p.premium != null ? eur(p.premium) : 'Por indicar'}${pay ? html`<span class="kv-sub">${pay}</span>` : ''}</dd>
        <dt>Quem paga</dt><dd>${R.PAYERS[p.payer] || p.payer}</dd>
        ${capitals.length ? html`<dt>Capitais</dt><dd>${capitals.map(([l, v]) => html`<span class="kv-line">${l}: <span class="num">${v}</span></span>`)}</dd>` : ''}
        ${p.broker_name || p.broker_phone || p.broker_email ? html`<dt>Mediador</dt><dd>${p.broker_name || '—'}${p.broker_phone ? html`<span class="kv-sub"><a class="link" href="${telHref(p.broker_phone)}">${p.broker_phone}</a></span>` : ''}${p.broker_email ? html`<span class="kv-sub"><a class="link" href="mailto:${p.broker_email}">${p.broker_email}</a></span>` : ''}</dd>` : ''}
        ${p.assistance_phone ? html`<dt>Assistência</dt><dd><a class="link" href="${telHref(p.assistance_phone)}">${p.assistance_phone}</a></dd>` : ''}
      </dl>
      ${contacts ? html`<div class="detail-acts">
        ${p.assistance_phone ? html`<a class="btn btn-ghost btn-sm" href="${telHref(p.assistance_phone)}">${icon('call', 'ico sm')}Ligar à assistência</a>` : ''}
        ${p.broker_phone ? html`<a class="btn btn-ghost btn-sm" href="${telHref(p.broker_phone)}">${icon('call', 'ico sm')}Ligar ao mediador</a>` : ''}
        ${p.broker_phone && waHref(p.broker_phone) ? html`<a class="btn btn-ghost btn-sm" href="${waHref(p.broker_phone)}" target="_blank" rel="noopener">${icon('message', 'ico sm')}WhatsApp do mediador</a>` : ''}
        ${p.broker_email ? html`<a class="btn btn-ghost btn-sm" href="mailto:${p.broker_email}">${icon('mail', 'ico sm')}Email ao mediador</a>` : ''}
      </div>` : ''}
      ${p.notes ? html`<div class="ins-notes">${p.notes}</div>` : ''}
    </div>
  </section>`;
}

function docsCard(files) {
  return html`<section class="card">
    <div class="card-h"><h2>Documentos</h2><span class="meta">${files.length ? plural(files.length, 'documento', 'documentos') : 'Apólice, condições e recibos'}</span></div>
    <div class="card-b">
      ${files.length ? html`<div class="files" style="margin:0">${files.map(f => html`<span class="file-row">
        <a class="file" href="${fileUrl(f.id)}" target="_blank" rel="noopener">${icon(String(f.mime).startsWith('image/') ? 'image' : 'file', 'ico sm')}<span>${R.FILE_KINDS[f.kind] || 'Documento'}: ${f.name}</span></a>
        <button class="btn btn-ghost btn-sm btn-icon" type="button" data-action="i-delete-doc" data-id="${f.id}" aria-label="Apagar ${f.name}" title="Apagar">${icon('x', 'ico sm')}</button></span>`)}</div>`
        : html`<p class="muted">Ainda sem documentos.</p>`}
      <div class="up-row"><select id="insDocKind" aria-label="Tipo de documento">${Object.entries(R.FILE_KINDS).map(([k, l]) => html`<option value="${k}"${k === (files.length ? 'recibo' : 'apolice') ? ' selected' : ''}>${l}</option>`)}</select>
        <label class="btn btn-ghost btn-sm">${icon('upload', 'ico sm')}<span>Juntar documento</span><input type="file" id="insDocFile" multiple accept="${ACCEPT}" hidden></label></div>
    </div>
  </section>`;
}

function historyCard(p, renewals) {
  const rows = [{ ...p, current: true }, ...renewals];
  const total = rows.reduce((a, r) => a + (r.premium || 0), 0);
  return html`<section class="card">
    <div class="card-h"><h2>Histórico das renovações</h2><span class="meta">${plural(rows.length, 'período', 'períodos')}${total ? ` · ${eur(total)} no total` : ''}</span></div>
    <ul class="ins-hist">${rows.map(r => html`<li>
      <span class="ih-p num">${periodText(r)}${r.current ? html`<span class="st brand">Atual</span>` : ''}</span>
      <span class="ih-v num">${r.premium != null ? eur(r.premium) : 'Prémio por indicar'}<small>${R.PAYERS[r.payer] || r.payer}</small></span>
      ${r.current ? html`<span class="ih-x"></span>` : html`<button class="btn btn-ghost btn-sm btn-icon ih-x" type="button" data-action="i-delete-renewal" data-id="${r.id}" aria-label="Apagar o período de ${periodText(r)}" title="Apagar">${icon('trash', 'ico sm')}</button>`}
    </li>`)}</ul>
    <p class="ins-foot">Ao registar uma renovação, o período atual passa para aqui e o prémio continua a contar nos custos do ano em que começou.</p>
  </section>`;
}

function logCard(log) {
  return html`<section class="card">
    <div class="card-h"><h2>Avisos enviados</h2><span class="meta">Os mais recentes</span></div>
    ${log.length ? html`<ul class="ins-log">${log.map(l => html`<li>
      <span class="num">${sentAt(l.sent_at)}</span>
      <span>${CHANNEL[l.channel] || l.channel} · ${stepText(l.step)}${l.status === 'erro' && l.detail ? html`<small class="err">${l.detail}</small>` : ''}</span>
      <span class="st ${l.status === 'enviado' ? 'done' : 'open'}">${l.status === 'enviado' ? 'Enviado' : 'Falhou'}</span>
    </li>`)}</ul>` : html`<p class="empty">Ainda não saiu nenhum aviso desta apólice.</p>`}
  </section>`;
}

export function renderPolicy(pd, m) {
  const p = m.policies.find(x => x.id === pd.policy.id) || { ...pd.policy, house_name: pd.house?.name || '', state: 'em_vigor', left: diffDays(pd.policy.end_date, pd.today) };
  const active = p.status === 'ativa';
  return html`<a class="back" href="#alojamentos/apolices">${icon('arrow-left', 'ico sm')}Todas as apólices</a>
  <div class="page-head" style="margin-top:12px">
    <div><span class="pill">${R.policyName(p)}</span><h1>${pd.house?.name || p.house_name}</h1>
      <p class="sub">${R.insurerName(p)}${p.policy_number ? ` · apólice nº ${p.policy_number}` : ''} · ${dueText(p)}</p></div>
    <div class="actions">
      ${active ? html`<button class="btn btn-primary" type="button" data-action="i-renew" data-id="${p.id}">${icon('repeat')}Registar renovação</button>` : ''}
      <button class="btn btn-ghost" type="button" data-action="i-edit">${icon('pencil')}Editar</button>
      ${active ? html`<button class="btn btn-ghost" type="button" data-action="i-end">${icon('archive')}Terminar</button>`
        : html`<button class="btn btn-ghost" type="button" data-action="i-reactivate">${icon('undo')}Voltar a ativar</button>`}
      <button class="btn btn-ghost btn-icon" type="button" data-action="i-delete" aria-label="Apagar a apólice" title="Apagar a apólice">${icon('trash')}</button>
    </div>
  </div>
  ${p.state === 'terminada' ? html`<div class="notice info">${icon('archive', 'ico sm')}<span>Apólice terminada: já não dá avisos nem conta como seguro da casa. Fica guardada com os documentos e o histórico.</span></div>`
    : p.state === 'substituida' ? html`<div class="notice info">${icon('check', 'ico sm')}<span>Esta casa já tem outra apólice do mesmo seguro que acaba mais tarde, por isso esta deixou de dar avisos. Quando já não for precisa, use Terminar.</span></div>`
    : p.state === 'por_registar' ? html`<div class="notice warn">${icon('alert', 'ico sm')}<span>A data de renovação já passou. Confirme com a seguradora o novo prémio e registe a renovação; até lá, sai um aviso por semana.</span></div>`
    : p.state === 'expirada' ? html`<div class="notice crit">${icon('alert', 'ico sm')}<span>Esta apólice acabou e não se renova sozinha. Se a casa continuar em alojamento local, é preciso um seguro multirriscos válido.</span></div>` : ''}
  ${active && pd.house && !pd.house.active ? html`<div class="notice info">${icon('archive', 'ico sm')}<span>A casa está arquivada, por isso esta apólice não dá avisos. Se a casa já não é gerida pela HD, use Terminar.</span></div>` : ''}
  <div class="two">
    ${factsCard(p, pd.house)}
    <div class="stack">
      ${docsCard(pd.files)}
      ${historyCard(p, pd.renewals)}
      ${logCard(pd.log)}
    </div>
  </div>`;
}

/* ---------- custos ---------- */

// Prémios do ano escolhido, por casa.
function costsOfYear(d, m, year) {
  const rows = new Map();
  for (const p of R.allPeriods(d.policies, d.renewals)) {
    if (p.premium == null || Number(p.start_date.slice(0, 4)) !== year) continue;
    const r = rows.get(p.house_id) || { house: m.houses.get(p.house_id)?.name || 'Casa apagada', hd: 0, proprietario: 0, total: 0, count: 0 };
    const cents = Math.round(p.premium * 100);
    r[p.payer === 'proprietario' ? 'proprietario' : 'hd'] += cents;
    r.total += cents;
    r.count++;
    rows.set(p.house_id, r);
  }
  return [...rows.values()].map(r => ({ ...r, hd: r.hd / 100, proprietario: r.proprietario / 100, total: r.total / 100 }))
    .sort((a, b) => b.total - a.total || compareText(a.house, b.house));
}

export function costsData(d, m, year) {
  const years = R.costsByYear(R.allPeriods(d.policies, d.renewals));
  const thisYear = Number(d.today.slice(0, 4));
  const options = [...new Set([thisYear, ...years.map(y => y.year)])].sort((a, b) => b - a);
  const sel = options.includes(year) ? year : thisYear;
  const sum = years.find(y => y.year === sel) || { year: sel, hd: 0, proprietario: 0, total: 0, count: 0 };
  return { years, options, sel, sum, houses: costsOfYear(d, m, sel) };
}

const share = (part, total) => (total ? `${Math.round((part / total) * 100)}% do total` : 'sem prémios neste ano');

export function renderCosts(c) {
  const { years, options, sel, sum, houses } = c;
  return html`<div class="page-head">
    <div><span class="pill">Seguros</span><h1>Custos dos seguros</h1>
      <p class="sub">O prémio anual de cada período conta no ano em que o período começa.</p></div>
    ${houses.length ? html`<div class="actions"><button class="btn btn-ghost" type="button" data-action="i-csv">${icon('download')}Descarregar ${sel} (Excel)</button></div>` : ''}
  </div>
  ${options.length > 1 ? html`<div class="chips" role="group" aria-label="Ano" style="margin-bottom:16px">${options.map(y => html`<button class="chip" type="button" data-action="i-year" data-key="${y}" aria-pressed="${String(y === sel)}">${y}</button>`)}</div>` : ''}
  <div class="kpis">
    <div class="kpi hero"><span>Prémios de ${sel}</span><b class="num">${eur(sum.total)}</b><small>${plural(sum.count, 'período de apólice', 'períodos de apólices')}</small></div>
    <div class="kpi"><span>Pagos pela HD Properties</span><b class="num">${eur(sum.hd)}</b><small>${share(sum.hd, sum.total)}</small></div>
    <div class="kpi"><span>Pagos pelos proprietários</span><b class="num">${eur(sum.proprietario)}</b><small>${share(sum.proprietario, sum.total)}</small></div>
  </div>
  ${years.length ? html`<div class="stack">
    <section class="card"><div class="card-h"><h2>Por casa em ${sel}</h2><span class="meta">${plural(houses.length, 'casa', 'casas')}</span></div>
      ${houses.length ? html`<div class="table-wrap"><table class="data">
        <thead><tr><th scope="col">Casa</th><th scope="col">HD Properties</th><th scope="col">Proprietário</th><th scope="col">Total</th></tr></thead>
        <tbody>${houses.map(h => html`<tr><th scope="row">${h.house}</th><td class="num">${h.hd ? eur(h.hd) : '—'}</td><td class="num">${h.proprietario ? eur(h.proprietario) : '—'}</td><td class="num"><b>${eur(h.total)}</b></td></tr>`)}</tbody>
        <tfoot><tr><th scope="row">Total</th><td class="num">${eur(sum.hd)}</td><td class="num">${eur(sum.proprietario)}</td><td class="num">${eur(sum.total)}</td></tr></tfoot>
      </table></div>` : html`<p class="empty">Sem prémios em ${sel}.</p>`}</section>
    <section class="card"><div class="card-h"><h2>Por ano</h2></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th scope="col">Ano</th><th scope="col">HD Properties</th><th scope="col">Proprietário</th><th scope="col">Total</th><th scope="col">Períodos</th></tr></thead>
        <tbody>${years.map(y => html`<tr><th scope="row">${y.year}</th><td class="num">${eur(y.hd)}</td><td class="num">${eur(y.proprietario)}</td><td class="num"><b>${eur(y.total)}</b></td><td class="num">${y.count}</td></tr>`)}</tbody>
      </table></div></section>
  </div>` : html`<div class="empty-big">${icon('euro')}<h2>Ainda não há prémios registados</h2><p>Os custos aparecem aqui quando as apólices tiverem o prémio anual preenchido.</p></div>`}`;
}

// Folha para o Excel (separador ";" e vírgula decimal, como as outras da aplicação).
export function costsCsv(c) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const money = n => n.toFixed(2).replace('.', ',');
  const lines = [['Casa', 'HD Properties', 'Proprietário', `Total ${c.sel}`].map(cell).join(';')];
  for (const h of c.houses) lines.push([h.house, money(h.hd), money(h.proprietario), money(h.total)].map(cell).join(';'));
  lines.push(['Total', money(c.sum.hd), money(c.sum.proprietario), money(c.sum.total)].map(cell).join(';'));
  return '﻿' + lines.join('\r\n');
}

/* ---------- definições ---------- */

export function renderSettings(sd) {
  const s = sd.settings;
  return html`<div class="page-head">
    <div><span class="pill">Seguros</span><h1>Definições dos seguros</h1><p class="sub">Avisos de renovação por email e no telemóvel.</p></div>
  </div>
  <div class="two">
    <section class="card">
      <div class="card-h"><h2>Avisos por email</h2>${s.email_configured ? html`<span class="st done">${icon('check')}Envio configurado</span>` : html`<span class="st warn">${icon('alert')}Envio por configurar</span>`}</div>
      <form class="card-b" id="insSettingsForm" novalidate>
        ${s.email_configured ? '' : html`<div class="notice warn" style="margin:0">${icon('alert', 'ico sm')}<span>O envio de email ainda não está configurado (é o mesmo da frota). Até lá, os avisos só aparecem no telemóvel.</span></div>`}
        <div class="field"><label for="f-recipients">Enviar para</label><input id="f-recipients" name="recipients" value="${s.recipients}" autocomplete="email" autocapitalize="none"><span class="hint">Vários endereços separados por vírgulas.</span></div>
        <div class="form-error" hidden></div>
        <div class="detail-acts">
          <button class="btn btn-primary" type="submit" id="insSettingsSave">${icon('check', 'ico sm')}Guardar</button>
          <button class="btn btn-ghost" type="button" data-action="i-test-email">${icon('send', 'ico sm')}Enviar email de teste</button>
        </div>
      </form>
    </section>
    <section class="card">
      <div class="card-h"><h2>Quando saem os avisos</h2></div>
      <div class="card-b"><dl class="kv">
        <dt>Antes do fim</dt><dd>15 e 3 dias antes do fim de cada apólice</dd>
        <dt>Depois do fim</dt><dd>Uma vez por semana, até a renovação ser registada</dd>
        <dt>Hora</dt><dd>A partir das 8h, numa só mensagem com todas as apólices desse dia</dd>
        <dt>No telemóvel</dt><dd>Para quem tem acesso à conformidade e aos seguros, nos aparelhos com as notificações ativas (em Conta)</dd>
      </dl></div>
    </section>
  </div>
  <div class="section-title"><h2>Últimos avisos</h2></div>
  <section class="card">${sd.log.length ? html`<div class="table-wrap" style="border-top:0"><table class="data ins-log-table">
    <thead><tr><th scope="col">Quando</th><th scope="col">Casa</th><th scope="col">Aviso</th><th scope="col">Meio</th><th scope="col">Estado</th></tr></thead>
    <tbody>${sd.log.map(l => html`<tr>
      <th scope="row" class="num">${sentAt(l.sent_at)}</th>
      <td>${l.house_name ? html`<a class="link" href="#alojamentos/apolice-${l.policy_id}">${l.house_name}</a>` : 'Apólice apagada'}</td>
      <td>${stepText(l.step)}</td>
      <td>${CHANNEL[l.channel] || l.channel}</td>
      <td><span class="st ${l.status === 'enviado' ? 'done' : 'open'}" title="${l.status === 'erro' ? l.detail || '' : ''}">${l.status === 'enviado' ? 'Enviado' : 'Falhou'}</span></td>
    </tr>`)}</tbody></table></div>` : html`<p class="empty">Ainda não saiu nenhum aviso.</p>`}</section>`;
}
