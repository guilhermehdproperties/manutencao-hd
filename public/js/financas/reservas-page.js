// Finanças: a página Reservas (#financas/reservas, de um mês ou do ano): as reservas da Avantio de cada casa e de cada
// plataforma, o que faturam (sem IVA), as comissões das plataformas e os cancelamentos. Os ficheiros da Avantio (o das
// reservas e comissões e o dos cancelamentos) lêem-se aqui, no browser (./folhas.js e ./reservas.js); antes de guardar
// mostra-se o que vai entrar e escolhe-se a casa dos alojamentos que não se reconhecem (fica lembrada). Os dados vêm de
// /api/financas/reservas; os botões têm o prefixo "bk-".
import { api, html, icon, eur, fmtDate, norm, highlight, openModal, closeModal, modalHead, busy, toast, timeOf } from '../core.js';
import { monthLabel, spanText, shortMonth, overlaps } from './regras.js';
import { readSheet, SheetError } from './folhas.js';
import {
  avantioRows, AvantioError, mergeBookings, matchHouse, SURE, KINDS, MAX_ITEMS, bookingSums, bookingTotals, withoutCleaning, withoutVat, platformName, VAT,
  keptWithoutProof,
} from './reservas.js';
import { periodBar, periodOf, periodHref, wideScreen } from './views.js';

const CHUNK = 400; // reservas por pedido (o servidor aceita até 500)
const NAMES_CHUNK = 400;
const CHECK_CHUNK = 2000; // referências por pedido, antes de guardar (o servidor aceita até 6000)
const ACCEPT = '.csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const collator = new Intl.Collator('pt', { numeric: true, sensitivity: 'base' });
const nf = new Intl.NumberFormat('pt-PT');
const count = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;
const cents = v => Math.round((Number(v) || 0) * 100);
const dash = html`<span class="muted">—</span>`;
const pct = (part, whole) => (whole ? `${(Math.round((part / whole) * 1000) / 10).toString().replace('.', ',')}%` : '—');

// d: os dados da página; q: a pesquisa das casas.
const bk = { d: null, q: '' };
let show = async () => {};
export const initBookings = fn => { show = fn; };

export async function loadBookings(r, sameRoute) {
  if (!sameRoute) bk.q = '';
  const p = r.period;
  bk.d = await api(`/financas/reservas${p?.year ? `?ano=${p.year}` : p?.ym ? `?mes=${p.ym}` : ''}`);
}

/* ---------- contas da página ---------- */

const houseNames = d => new Map(d.houses.map(h => [h.id, h.name]));
const span = d => (d.year ? { from_ym: `${d.year}-01`, to_ym: `${d.year}-12` } : { from_ym: d.ym, to_ym: d.ym });

// Onde conta uma casa no período: num contrato de renda (com o nome do contrato) ou à comissão; senão, em nenhum lado.
function placeOf(hid, d) {
  const c = d.rented.find(x => x.house_id === hid && overlaps(x, span(d)));
  if (c) return { kind: 'renda', text: `Renda · ${c.name}` };
  if (d.commission.some(x => x.house_id === hid && overlaps(x, span(d)))) return { kind: 'comissao', text: 'À comissão' };
  return null;
}

// Uma linha de somas do servidor ({ n, cancelled, gross, fees, nights, kept, balance }) com as contas (IVA, faturação, o que fica).
// booked: a faturação só das reservas por cancelar (para a percentagem das comissões, que as canceladas não têm).
const withSums = x => ({
  ...x, n: Number(x.n) || 0, cancelled: Number(x.cancelled) || 0, nights: Math.round(Number(x.nights) || 0), ...bookingSums(x.gross, x.fees),
  booked: withoutVat((cents(x.gross) - cents(x.kept)) / 100),
});

// Uma linha só com cancelamentos em que nada ficou: não muda as contas (não se mostra nas listas).
const counts = x => x.n > 0 || cents(x.gross) !== 0;

function pageRows(d) {
  const names = houseNames(d);
  const allPlatforms = d.platforms.map(withSums).sort((a, b) => b.revenue - a.revenue || collator.compare(a.platform, b.platform));
  const allHouses = d.by_house.map(x => ({ ...withSums(x), id: x.house_id, name: names.get(x.house_id) ?? 'Casa apagada', place: placeOf(x.house_id, d) }))
    .sort((a, b) => collator.compare(a.name, b.name));
  const sum = (list, k) => list.reduce((a, x) => a + cents(x[k]), 0) / 100;
  const total = {
    n: allPlatforms.reduce((a, x) => a + x.n, 0), cancelled: allPlatforms.reduce((a, x) => a + x.cancelled, 0), nights: allPlatforms.reduce((a, x) => a + x.nights, 0),
    gross: sum(allPlatforms, 'gross'), vat: sum(allPlatforms, 'vat'), revenue: sum(allPlatforms, 'revenue'), fees: sum(allPlatforms, 'fees'), left: sum(allPlatforms, 'left'), kept: sum(allPlatforms, 'kept'),
    booked: sum(allPlatforms, 'booked'), balance: sum(allPlatforms, 'balance'),
  };
  const houses = allHouses.filter(counts);
  const unassigned = d.unassigned.map(withSums).filter(counts).sort((a, b) => collator.compare(a.name, b.name));
  return { platforms: allPlatforms.filter(counts), houses, idleHouses: allHouses.length - houses.length, total, unassigned };
}

const when = d => (d.year ? `em ${d.year}` : `em ${monthLabel(d.ym)}`);
const query = d => (d.year ? `ano=${d.year}` : `mes=${d.ym}`);

/* ---------- página ---------- */

const head = d => html`<div class="page-head">
  <div><span class="pill">Finanças</span><h1>Reservas</h1><p class="sub">As reservas da Avantio de cada casa: o que faturam, as comissões das plataformas e os cancelamentos.</p></div>
  ${periodBar('financas/reservas', periodOf(d), d.today)}
</div>`;

const uploadBtn = (label = 'Carregar ficheiros da Avantio', cls = 'btn-primary') =>
  html`<button class="btn ${cls}" type="button" data-action="bk-upload">${icon('upload')}${label}</button>`;

function platformTable(rows, t) {
  return html`<div class="table-wrap" style="border-top:0"><table class="data fin-table bk-table">
    <thead><tr><th scope="col">Plataforma</th><th scope="col">Reservas</th><th scope="col">Noites</th><th scope="col" title="Antes da comissão, com a limpeza e o IVA">Valor com IVA</th>
      <th scope="col" title="Sem o IVA (${VAT}%)">Faturação</th><th scope="col">Comissões</th><th scope="col" title="Comissões a dividir pela faturação das reservas (sem o que ficou das canceladas)">%</th><th scope="col">Fica</th></tr></thead>
    <tbody>${rows.map(r => html`<tr class="fin-row" data-action="bk-list" data-kind="plataforma" data-key="${r.platform}">
      <th scope="row"><button class="fin-name" type="button">${platformName(r.platform)}</button>${r.cancelled ? html`<small>${count(r.cancelled, 'cancelada', 'canceladas')}</small>` : ''}</th>
      <td>${nf.format(r.n)}</td><td>${nf.format(r.nights)}</td><td>${eur(r.gross)}</td><td>${eur(r.revenue)}</td>
      <td>${r.fees ? eur(r.fees) : dash}</td><td>${r.fees ? pct(r.fees, r.booked) : dash}</td><td><b>${eur(r.left)}</b></td>
    </tr>`)}</tbody>
    ${rows.length > 1 ? html`<tfoot><tr><th scope="row">Total</th><td>${nf.format(t.n)}</td><td>${nf.format(t.nights)}</td><td>${eur(t.gross)}</td><td>${eur(t.revenue)}</td>
      <td>${eur(t.fees)}</td><td>${pct(t.fees, t.booked)}</td><td>${eur(t.left)}</td></tr></tfoot>` : ''}
  </table></div>`;
}

const platformCard = r => html`<div class="acard fin-card">
  <span class="ac-top"><button class="ac-t fin-open" type="button" data-action="bk-list" data-kind="plataforma" data-key="${r.platform}">${platformName(r.platform)}</button></span>
  <span class="ac-s">${count(r.n, 'reserva', 'reservas')} · ${count(r.nights, 'noite', 'noites')}${r.cancelled ? ` · ${count(r.cancelled, 'cancelada', 'canceladas')}` : ''}</span>
  <span class="fin-lines">
    <span>Faturação (sem IVA)</span><b>${eur(r.revenue)}</b>
    <span>Comissões${r.fees ? ` (${pct(r.fees, r.booked)})` : ''}</span><b>${r.fees ? eur(r.fees) : '—'}</b>
    <span>Fica</span><b>${eur(r.left)}</b>
  </span>
</div>`;

const houseMatches = (r, q) => !q || norm(r.name).includes(norm(q)) || norm(r.place?.text || '').includes(norm(q));

function houseTable(rows, q) {
  return html`<div class="table-wrap" style="border-top:0"><table class="data fin-table bk-table">
    <thead><tr><th scope="col">Casa</th><th scope="col">Reservas</th><th scope="col">Noites</th><th scope="col" title="Sem o IVA (${VAT}%)">Faturação</th>
      <th scope="col">Comissões</th><th scope="col">Fica</th></tr></thead>
    <tbody>${rows.map(r => html`<tr class="fin-row" data-action="bk-list" data-kind="casa" data-key="${r.id}">
      <th scope="row"><button class="fin-name" type="button">${highlight(r.name, q)}</button>
        <small class="${r.place ? '' : 'bk-noplace'}">${r.place ? r.place.text : 'Sem contrato de renda nem comissão'}${r.cancelled ? ` · ${count(r.cancelled, 'cancelada', 'canceladas')}` : ''}</small></th>
      <td>${nf.format(r.n)}</td><td>${nf.format(r.nights)}</td><td>${eur(r.revenue)}</td><td>${r.fees ? eur(r.fees) : dash}</td><td><b>${eur(r.left)}</b></td>
    </tr>`)}</tbody>
  </table></div>`;
}

const houseCard = (r, q) => html`<div class="acard fin-card">
  <span class="ac-top"><button class="ac-t fin-open" type="button" data-action="bk-list" data-kind="casa" data-key="${r.id}">${highlight(r.name, q)}</button></span>
  <span class="ac-s${r.place ? '' : ' bk-noplace'}">${r.place ? r.place.text : 'Sem contrato de renda nem comissão'}</span>
  <span class="fin-lines">
    <span>${count(r.n, 'reserva', 'reservas')} · ${count(r.nights, 'noite', 'noites')}</span><b></b>
    <span>Faturação (sem IVA)</span><b>${eur(r.revenue)}</b>
    <span>Comissões das plataformas</span><b>${r.fees ? eur(r.fees) : '—'}</b>
    <span>Fica</span><b>${eur(r.left)}</b>
  </span>
</div>`;

export function bookingHouseResults(rows, q, idle = 0) {
  const list = rows.filter(r => houseMatches(r, q));
  if (!list.length) return html`<div class="empty-big"><p>Nenhuma casa com «${q}».</p></div>`;
  const more = idle ? ` (sem contar ${count(idle, 'casa', 'casas')} só com cancelamentos em que nada ficou)` : '';
  const n = html`<p class="result-count">${list.length === rows.length ? count(rows.length, 'casa', 'casas') : `${list.length} de ${count(rows.length, 'casa', 'casas')}`}${more}</p>`;
  return html`${n}${wideScreen() ? html`<section class="card">${houseTable(list, q)}</section>` : html`<div class="acards">${list.map(r => houseCard(r, q))}</div>`}`;
}

// Os alojamentos da Avantio sem casa neste período: as reservas deles ainda não contam.
const unassignedBox = list => html`<section class="card bk-warn" role="note">
  <div class="bk-warn-h">${icon('alert')}<div><b>${count(list.length, 'alojamento da Avantio ainda sem casa', 'alojamentos da Avantio ainda sem casa')}</b>
    <p>${list.length === 1 ? 'As reservas deste alojamento ainda não contam nas contas. Escolha a casa dele' : 'As reservas destes alojamentos ainda não contam nas contas. Escolha a casa de cada um'} (fica lembrada para os próximos ficheiros).</p></div>
    <button class="btn btn-primary btn-sm" type="button" data-action="bk-names-pick">Escolher as casas</button></div>
  <ul class="bk-mini">${list.slice(0, 6).map(x => html`<li><span>${x.name}</span><b>${eur(x.revenue)}</b></li>`)}${list.length > 6 ? html`<li class="muted"><span>e mais ${list.length - 6}…</span></li>` : ''}</ul>
</section>`;

function namesSection(d) {
  const names = houseNames(d);
  const list = [...d.names].sort((a, b) => collator.compare(a.name, b.name));
  const withHouse = list.filter(n => n.house_id).length, ignored = list.filter(n => n.ignored).length;
  const open = list.length - withHouse - ignored;
  return html`<details class="card bk-names">
    <summary><b>Alojamentos da Avantio</b> <span class="muted">${count(list.length, 'alojamento', 'alojamentos')}: ${nf.format(withHouse)} com casa${open ? ` · ${nf.format(open)} por escolher` : ''}${ignored ? ` · ${count(ignored, 'não é casa', 'não são casas')} da HD` : ''}</span></summary>
    <p class="hint">A casa de cada nome que vem nos ficheiros da Avantio. Toque num para a mudar (por exemplo, se a app escolheu mal).</p>
    <ul class="bk-namelist">${list.map(n => html`<li><button type="button" data-action="bk-name" data-name="${n.name}">
      <span>${n.name}</span>
      <small>${n.ignored ? 'Não é uma casa da HD Properties' : n.house_id ? names.get(n.house_id) ?? 'Casa apagada' : 'Por escolher'}${n.how && !['escolha', 'ignorar'].includes(n.how) ? ' · automática' : ''} · ${count(Number(n.bookings) || 0, 'reserva', 'reservas')}</small>
    </button></li>`)}</ul>
  </details>`;
}

// Os meses do período só com cancelamentos carregados (falta o ficheiro das reservas): as contas das casas nesses meses
// ainda não usam a Avantio.
const onlyCancelled = d => d.months.filter(m => !m.covered && (d.year ? m.ym.startsWith(`${d.year}-`) : m.ym === d.ym));

function missingBox(d, list) {
  const months = d.year ? list.map(m => monthLabel(m.ym).replace(` de ${d.year}`, '')) : [];
  const where = d.year ? (months.length === 1 ? `Em ${months[0]} de ${d.year}` : `Em ${months.slice(0, -1).join(', ')} e ${months.at(-1)} de ${d.year}`) : `Em ${monthLabel(d.ym)}`;
  return html`<section class="card bk-warn" role="note"><div class="bk-warn-h">${icon('alert')}<div>
    <b>${where} só há cancelamentos carregados</b>
    <p>Falta o ficheiro das reservas ${d.year && months.length > 1 ? 'desses meses' : 'desse mês'} («Reservas e comissões por portal»). Até ser carregado, as contas das casas ${d.year && months.length > 1 ? 'nesses meses' : 'nesse mês'} não usam a Avantio.</p>
  </div></div></section>`;
}

// Os meses com reservas carregadas e os últimos carregamentos.
function loadedSection(d) {
  const latest = d.imports[0];
  const tag = m => html`<a href="${periodHref('financas/reservas', m.ym, d.today)}" class="tag${!d.year && m.ym === d.ym ? ' is-on' : m.covered ? '' : ' warn'}"
    title="${m.covered ? `${count(m.n, 'reserva', 'reservas')} e ${count(m.cancelled, 'cancelada', 'canceladas')}` : `Só ${count(m.cancelled, 'cancelamento', 'cancelamentos')}: falta o ficheiro das reservas`}">${shortMonth(m.ym)} · ${m.covered ? nf.format(m.n) : 'só canceladas'}</a>`;
  return html`<section class="card bk-loaded">
    <h2 class="fin-label">Reservas carregadas</h2>
    ${d.months.length ? html`<p class="bk-months">${d.months.map(tag)}</p>
      ${d.months.some(m => !m.covered) ? html`<p class="hint">«Só canceladas»: meses em que ainda falta o ficheiro das reservas.</p>` : ''}` : ''}
    ${latest ? html`<ul class="bk-imports">${d.imports.map(i => html`<li>
      <span>${fmtDate(i.created_at.slice(0, 10))} às ${timeOf(`${i.created_at.replace(' ', 'T')}Z`)}${i.user_name ? ` · ${i.user_name}` : ''}</span>
      <small>${i.files.map(f => `${f.name} (${KINDS[f.kind] || 'ficheiro'})`).join(', ')} · ${count(i.added, 'nova', 'novas')}, ${count(i.changed, 'atualizada', 'atualizadas')}${i.cancelled ? `, ${count(i.cancelled, 'cancelada', 'canceladas')}` : ''}</small>
    </li>`)}</ul>` : ''}
  </section>`;
}

export function renderBookings() {
  const d = bk.d;
  if (!d.months.length && !d.imports.length) {
    return html`${head(d)}
      <div class="empty-big">${icon('upload')}<h2>Ainda não há reservas carregadas</h2>
        <p>Carregue os ficheiros da Avantio: o das «Reservas e comissões por portal» (CSV) e o dos «Cancelamentos» (XLS). A app reparte cada reserva pela casa e pelo mês da entrada.</p>
        ${uploadBtn()}</div>
      ${rulesNote()}`;
  }
  const { platforms, houses, idleHouses, total, unassigned } = pageRows(d);
  const empty = !total.n && !total.cancelled;
  const missing = onlyCancelled(d);
  const loaded = d.year ? spanText(d.months.filter(m => m.covered && m.ym.startsWith(`${d.year}-`)).map(m => m.ym)) : '';
  return html`${head(d)}
    <div class="toolbar bk-toolbar">
      <span class="muted">${empty ? `Sem reservas ${when(d)}.` : `${count(total.n, 'reserva', 'reservas')} com entrada ${d.year ? (loaded ? `${loaded.startsWith('de ') ? '' : 'em '}${loaded}` : `em ${d.year}`) : `em ${monthLabel(d.ym)}`}${total.cancelled ? ` · ${count(total.cancelled, 'cancelada', 'canceladas')}` : ''}`}</span>
      <span class="fin-tools">${uploadBtn()}</span>
    </div>
    ${missing.length ? missingBox(d, missing) : ''}
    ${unassigned.length ? unassignedBox(unassigned) : ''}
    ${empty ? '' : html`<div class="kpis fin-kpis bk-kpis">
      <div class="kpi"><span>Faturação</span><b class="num">${eur(total.revenue)}</b><small>Com a limpeza, sem o IVA (${eur(total.vat)})</small></div>
      <div class="kpi"><span>Comissões das plataformas</span><b class="num">${eur(total.fees)}</b><small>${total.fees ? `${pct(total.fees, total.booked)} da faturação das reservas` : 'Sem comissões'}</small></div>
      <div class="kpi"><span>Canceladas</span><b class="num">${nf.format(total.cancelled)}</b><small>${total.kept ? `Ficou ${eur(total.kept)} (conta na faturação)` : 'Sem nada que tenha ficado'}</small></div>
      <div class="kpi hero"><span>Fica depois das comissões</span><b class="num">${eur(total.left)}</b><small>${count(total.n, 'reserva', 'reservas')} · ${count(total.nights, 'noite', 'noites')}</small></div>
    </div>
    ${cents(total.balance) > cents(total.kept) ? html`<p class="hint bk-hint">Dos cancelamentos, ficam de fora ${eur((cents(total.balance) - cents(total.kept)) / 100)} que a Avantio dá como «Balanço» sem um pagamento ou uma penalização no ficheiro que os justifique.</p>` : ''}
    <h2 class="bk-h2">Por plataforma</h2>
    ${wideScreen() ? html`<section class="card">${platformTable(platforms, total)}</section>` : html`<div class="acards">${platforms.map(platformCard)}</div>`}
    <h2 class="bk-h2">Por casa</h2>
    <div class="toolbar"><label class="search">${icon('search')}<input id="bkSearch" type="search" value="${bk.q}" placeholder="Pesquisar casa ou contrato" aria-label="Pesquisar casa ou contrato" autocomplete="off"></label></div>
    <div id="bkResults">${houses.length ? bookingHouseResults(houses, bk.q, idleHouses) : html`<div class="empty-big"><p>Nenhuma reserva ${when(d)} conta numa casa (falta escolher a casa dos alojamentos, ou só há cancelamentos em que nada ficou).</p></div>`}</div>`}
    ${loadedSection(d)}
    ${d.names.length ? namesSection(d) : ''}
    ${rulesNote()}`;
}

const rulesNote = () => html`<p class="big-note fin-note">Cada reserva conta no mês da entrada. O valor é o de antes da comissão da plataforma, com a limpeza
  (o «Pendente de pagamento pela agência» do ficheiro); a faturação é esse valor sem o IVA (${VAT}%, também sobre a limpeza). Das reservas canceladas conta
  só o que ficou com prova no ficheiro (o que o hóspede pagou, menos o que se lhe devolveu, ou a penalização prevista), nunca mais do que o
  «Balanço» da Avantio, e sem comissão. Nas casas com renda, as comissões das plataformas são um custo; nas casas à comissão, a parte da HD
  Properties conta sobre a faturação menos as comissões. Dos ficheiros nunca se guardam os nomes dos clientes nem dos hóspedes.</p>`;

// Pesquisa das casas: só se volta a desenhar a lista (para o teclado não fechar no telemóvel).
export function bookingsInput(e) {
  if (e.target.id !== 'bkSearch') return false;
  bk.q = e.target.value;
  const box = document.getElementById('bkResults');
  const rows = pageRows(bk.d);
  if (box) box.innerHTML = String(bookingHouseResults(rows.houses, bk.q, rows.idleHouses));
  return true;
}

/* ---------- lista das reservas (de uma casa, de um alojamento ou de uma plataforma) ---------- */

async function openList(kind, key, title) {
  const d = bk.d;
  const res = await api(`/financas/reservas/lista?${kind}=${encodeURIComponent(key)}&${query(d)}`);
  const rows = res.rows;
  const nights = r => (r.checkout ? Math.max(0, Math.round((Date.parse(r.checkout) - Date.parse(r.checkin)) / 864e5)) : null);
  const other = r => (kind === 'plataforma' ? r.name : platformName(r.platform));
  const value = r => (r.cancelled
    ? html`<span class="tag">Cancelada</span> ${r.kept ? (cents(r.balance) > cents(r.kept)
      ? html`<span title="${`A Avantio dá um «Balanço» de ${eur(r.balance)}; conta só o que tem pagamento ou penalização no ficheiro`}">ficou ${eur(r.kept)}</span>`
      : `ficou ${eur(r.kept)}`) : cents(r.balance) > 0
      ? html`<span title="${`A Avantio dá um «Balanço» de ${eur(r.balance)}, sem pagamento nem penalização no ficheiro`}">não conta</span>` : 'nada ficou'}`
    : eur(r.gross));
  const active = rows.filter(r => !r.cancelled).length, gone = rows.length - active;
  const sub = `${count(active, 'reserva', 'reservas')}${gone ? ` e ${count(gone, 'cancelada', 'canceladas')}` : ''} com entrada ${when(d)}${res.more ? ' (só as primeiras)' : ''}`;
  // No computador, uma tabela; no telemóvel, cada reserva em duas linhas (sem deslizar para o lado).
  const table = () => html`<div class="table-wrap bk-listwrap"><table class="data bk-list">
      <thead><tr><th scope="col">Reserva</th><th scope="col">Entrada</th><th scope="col">Noites</th><th scope="col">${kind === 'plataforma' ? 'Alojamento' : 'Plataforma'}</th>
        <th scope="col" title="Antes da comissão, com a limpeza e o IVA">Valor com IVA</th><th scope="col">Comissão</th></tr></thead>
      <tbody>${rows.map(r => html`<tr class="${r.cancelled ? 'is-cancelled' : ''}">
        <td>${r.ref}</td><td>${fmtDate(r.checkin)}</td><td>${nights(r) ?? '—'}</td><td>${other(r)}</td><td>${value(r)}</td>
        <td>${r.cancelled || !r.commission ? '—' : eur(r.commission)}</td>
      </tr>`)}</tbody></table></div>`;
  const list = () => html`<ul class="bk-rows">${rows.map(r => html`<li class="${r.cancelled ? 'is-cancelled' : ''}">
      <span><b>${fmtDate(r.checkin)}</b>${nights(r) !== null ? ` · ${count(nights(r), 'noite', 'noites')}` : ''}<small>${other(r)} · ${r.ref}</small></span>
      <span class="bk-rows-v">${value(r)}${!r.cancelled && r.commission ? html`<small>comissão ${eur(r.commission)}</small>` : ''}</span>
    </li>`)}</ul>`;
  openModal(html`${modalHead(title, sub)}
    <div class="modal-b">
      ${rows.length ? (wideScreen() ? table() : list()) : html`<p class="muted">Sem reservas.</p>`}
    </div>
    <div class="modal-f">
      ${kind === 'nome' ? html`<button class="btn btn-ghost left" type="button" data-action="bk-name" data-name="${key}">${icon('pencil', 'ico sm')}Escolher a casa</button>` : ''}
      <button class="btn btn-primary" type="button" data-close>Fechar</button>
    </div>`, { wide: true, focus: false });
}

/* ---------- a casa de um alojamento da Avantio ---------- */

// Opções para escolher a casa: as sugeridas primeiro, depois as casas ativas, as arquivadas e "não é uma casa da HD".
function houseSelect(name, houses, { value = '', suggest = [], id = '' } = {}) {
  const byId = new Map(houses.map(h => [h.id, h]));
  const sug = suggest.map(id => byId.get(id)).filter(Boolean);
  const opt = h => html`<option value="${h.id}"${String(h.id) === String(value) ? ' selected' : ''}>${h.name}</option>`;
  const active = houses.filter(h => h.active !== 0 && !sug.includes(h)), old = houses.filter(h => h.active === 0 && !sug.includes(h));
  return html`<select name="${name}" id="${id}">
    <option value="">Escolha a casa…</option>
    ${sug.length ? html`<optgroup label="Sugestões">${sug.map(opt)}</optgroup>` : ''}
    <optgroup label="Casas">${active.map(opt)}</optgroup>
    ${old.length ? html`<optgroup label="Casas arquivadas">${old.map(opt)}</optgroup>` : ''}
    <option value="ignorar"${value === 'ignorar' ? ' selected' : ''}>Não é uma casa da HD Properties (não conta)</option>
  </select>`;
}

// Escolher a casa de um ou mais alojamentos (os da página sem casa, ou um da lista). items: [{ name, value, suggest, sub }].
function namesForm(items, title, sub) {
  const d = bk.d;
  const m = openModal(html`${modalHead(title, sub)}
    <form class="modal-b" id="bkNames" novalidate>
      <div class="form-error" hidden></div>
      <ul class="bk-picks">${items.map((x, i) => html`<li><label for="bkn${i}"><b>${x.name}</b>${x.sub ? html`<small>${x.sub}</small>` : ''}</label>
        ${houseSelect(`n${i}`, d.houses, { ...x, id: `bkn${i}` })}</li>`)}</ul>
    </form>
    <div class="modal-f"><button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="bkNamesSave">${icon('check', 'ico sm')}Guardar</button></div>`, { wide: true });
  const btn = m.querySelector('#bkNamesSave');
  btn.addEventListener('click', () => busy(btn, async () => {
    const names = items.map((x, i) => {
      const v = m.querySelector(`[name=n${i}]`).value;
      return v === 'ignorar' ? { name: x.name, ignored: true } : { name: x.name, house_id: v ? Number(v) : null, how: 'escolha' };
    }).filter((x, i) => x.ignored || x.house_id || items[i].value);
    if (!names.length) { closeModal(); return; }
    try {
      await api('/financas/reservas/nomes', { method: 'PUT', body: { names } });
      closeModal();
      toast(names.length === 1 ? 'Alojamento guardado.' : `${count(names.length, 'alojamento guardado', 'alojamentos guardados')}.`);
      await show({ keepScroll: true });
    } catch (err) {
      const box = m.querySelector('.form-error');
      box.textContent = err.message; box.hidden = false;
    }
  }));
}

/* ---------- carregar os ficheiros ---------- */

async function readFiles(files) {
  const out = [];
  for (const f of files) {
    try {
      const r = avantioRows(await readSheet(new Uint8Array(await f.arrayBuffer())));
      out.push({ name: f.name, ok: true, ...r });
    } catch (err) {
      out.push({ name: f.name, ok: false, text: err instanceof SheetError || err instanceof AvantioError ? err.message : 'Não foi possível ler este ficheiro.' });
    }
  }
  return out;
}

// O plano do carregamento: as reservas juntas (uma por referência) e cada alojamento com a casa lembrada, a reconhecida
// (automática) ou por escolher (com sugestões).
function planOf(files, d) {
  const ok = files.filter(f => f.ok && f.items.length);
  const items = mergeBookings(ok);
  const saved = new Map(d.names.map(n => [n.name.toLowerCase(), n]));
  const per = new Map();
  for (const x of items) per.set(x.name, (per.get(x.name) || 0) + 1);
  const names = [...per.keys()].sort(collator.compare).map(name => {
    const s = saved.get(name.toLowerCase());
    if (s && (s.house_id || s.ignored)) return { name, n: per.get(name), saved: s };
    const m = matchHouse(name, d.houses);
    return { name, n: per.get(name), match: m, auto: SURE.includes(m.how) };
  });
  return { ok, items, names };
}

const pickView = () => html`<label class="bk-pick" id="bkPick">
    <span class="bk-pick-ico">${icon('upload')}</span>
    <b>Escolher os ficheiros da Avantio</b>
    <small>O das «Reservas e comissões por portal» (CSV) e o dos «Cancelamentos» (XLS). Pode escolher vários de uma vez: as reservas que já estão na app ficam atualizadas, não se repetem.</small>
    <input type="file" id="bkFiles" class="sr-only" multiple accept="${ACCEPT}">
  </label>
  <p class="hint" style="margin-top:12px">Os ficheiros são lidos aqui, no seu computador ou telemóvel, e dos ficheiros só segue o que as contas precisam (nunca os nomes dos clientes nem dos hóspedes). Antes de guardar, mostra-se o que vai entrar.</p>`;

// As entradas de uma lista de reservas: "entradas de 18/12/2026 a 16/01/2027".
function daysText(list) {
  const days = list.map(x => x.checkin).sort();
  if (!days.length) return '';
  return days[0] === days.at(-1) ? `entradas a ${fmtDate(days[0])}` : `entradas de ${fmtDate(days[0])} a ${fmtDate(days.at(-1))}`;
}

function previewView(files, plan, check) {
  const { items, names } = plan;
  const t = bookingTotals(items);
  const booked = bookingTotals(items.filter(x => !x.cancelled)).gross, kept = bookingTotals(items.filter(x => x.cancelled)).gross;
  const fresh = items.length - check.existing;
  const paid = items.filter(withoutCleaning).length - check.known;
  const short = items.filter(x => keptWithoutProof(x) > 0);
  const ask = names.filter(x => !x.saved && !x.auto), auto = names.filter(x => !x.saved && x.auto);
  const hn = houseNames(bk.d);
  const bad = files.filter(f => !f.ok);
  return html`<div class="bk-sum">
      ${items.length ? html`<span><b>${count(t.count, 'reserva', 'reservas')}</b>${t.cancelled ? html` e <b>${count(t.cancelled, 'cancelamento', 'cancelamentos')}</b>` : ''}</span>
        <span>${fresh === items.length ? 'Todas novas.' : !fresh ? 'Todas já estavam na app: ficam atualizadas (não se repetem).' : `${count(fresh, 'nova', 'novas')}; ${count(check.existing, 'já estava na app e fica atualizada', 'já estavam na app e ficam atualizadas')}.`}
          ${check.to_cancel ? ` ${count(check.to_cancel, 'reserva que estava na app passa a cancelada', 'reservas que estavam na app passam a canceladas')}.` : ''}</span>
        <ul class="fin-auto bk-totals"><li><span>Reservas, com a limpeza e o IVA</span><b>${eur(booked)}</b></li>
          ${t.cancelled ? html`<li><span>O que ficou dos cancelamentos, com o IVA</span><b>${eur(kept)}</b></li>` : ''}
          <li><span>IVA (${VAT}%)</span><b>${eur(t.vat)}</b></li>
          <li><span>Faturação (sem IVA)</span><b>${eur(t.revenue)}</b></li><li><span>Comissões das plataformas</span><b>${eur(t.fees)}</b></li><li><span>Fica depois das comissões</span><b>${eur(t.left)}</b></li></ul>`
      : html`<span><b>Não há reservas para carregar.</b></span>`}
      ${short.length ? html`<span class="bk-note">${icon('alert', 'ico sm')} Em ${count(short.length, 'cancelamento', 'cancelamentos')}, o «Balanço» da Avantio não tem um pagamento ou uma penalização no ficheiro que o justifique: ${eur(short.reduce((a, x) => a + cents(keptWithoutProof(x)), 0) / 100)} ficam de fora.</span>` : ''}
      ${paid > 0 ? html`<span class="bk-note">${icon('alert', 'ico sm')} Em ${count(paid, 'reserva', 'reservas')} de plataformas o ficheiro já não traz a limpeza (o «Pendente de pagamento pela agência» é menor do que o aluguer, porque já foram pagas): nessas conta só o aluguer.</span>` : ''}
      ${bad.length ? html`<span class="fin-danger">${count(bad.length, 'ficheiro não se pode usar', 'ficheiros não se podem usar')}: veja a lista.</span>` : ''}
    </div>
    <h4 class="fin-label bk-h4">Ficheiros</h4>
    <ul class="bk-files">${files.map(f => html`<li class="${f.ok ? '' : 'bad'}"><span>${f.name}</span><b>${f.ok ? KINDS[f.kind] : '—'}</b>
      <small>${f.ok ? `${count(f.items.length, 'linha', 'linhas')}${f.items.length ? ` · ${daysText(f.items)}` : ''}${f.skipped ? ` · ${count(f.skipped, 'linha sem referência ou sem data de entrada fica de fora', 'linhas sem referência ou sem data de entrada ficam de fora')}` : ''}` : f.text}</small></li>`)}</ul>
    ${!files.some(f => f.ok && f.kind === 'reservas') && items.length ? html`<p class="bk-note">${icon('alert', 'ico sm')} Só vêm cancelamentos. Nos meses sem o ficheiro das reservas carregado, as contas das casas não usam a Avantio até ele ser carregado.</p>` : ''}
    ${ask.length ? html`<h4 class="fin-label bk-h4">Escolha a casa ${ask.length === 1 ? 'deste alojamento' : `destes ${ask.length} alojamentos`}</h4>
      <p class="hint">A app não os reconheceu com certeza. A escolha fica lembrada para os próximos ficheiros. Os que ficarem por escolher aparecem na página e só contam depois de escolhida a casa.</p>
      <ul class="bk-picks">${ask.map((x, i) => {
        const suggest = x.match.house_id ? [x.match.house_id] : x.match.options;
        return html`<li><label for="bka${i}"><b>${x.name}</b><small>${count(x.n, 'reserva', 'reservas')}${x.match.how === 'parecido' ? ' · há uma casa com um nome parecido (nas sugestões)' : x.match.how === 'varias' ? ' · pode ser uma de várias (nas sugestões)' : ''}</small></label>
          ${houseSelect(`a${i}`, bk.d.houses, { suggest, id: `bka${i}` })}</li>`;
      })}</ul>` : ''}
    ${auto.length ? html`<details class="bk-auto"><summary>${count(auto.length, 'alojamento novo reconhecido', 'alojamentos novos reconhecidos')} pela app</summary>
      <ul class="bk-files">${auto.map(x => html`<li><span>${x.name}</span><b>${hn.get(x.match.house_id)}</b></li>`)}</ul></details>` : ''}`;
}

// Quantas das reservas escolhidas já estão na app, quantas das canceladas estavam por cancelar e quantas das já pagas
// tinham a limpeza: aos bocados (o ficheiro de um ano tem milhares de referências).
async function checkItems(items) {
  const out = { existing: 0, to_cancel: 0, known: 0 };
  for (let i = 0; i < items.length; i += CHECK_CHUNK) {
    const part = items.slice(i, i + CHECK_CHUNK);
    const r = await api('/financas/reservas/ver', { method: 'POST', body: {
      refs: part.map(x => x.ref), cancelled_refs: part.filter(x => x.cancelled).map(x => x.ref), paid_refs: part.filter(withoutCleaning).map(x => x.ref),
    } });
    for (const k of Object.keys(out)) out[k] += Number(r[k]) || 0;
  }
  return out;
}

async function saveAll(plan, files, picks, btn) {
  const names = [
    ...plan.names.filter(x => !x.saved && x.auto).map(x => ({ name: x.name, house_id: x.match.house_id, how: x.match.how })),
    ...picks.filter(x => x.value).map(x => (x.value === 'ignorar' ? { name: x.name, ignored: true }
      : { name: x.name, house_id: Number(x.value), how: x.match.how === 'parecido' && Number(x.value) === x.match.house_id ? 'parecido' : 'escolha' })),
  ];
  for (let i = 0; i < names.length; i += NAMES_CHUNK) await api('/financas/reservas/nomes', { method: 'PUT', body: { names: names.slice(i, i + NAMES_CHUNK) } });
  const list = plan.ok.map(f => ({ name: f.name, kind: f.kind, rows: f.items.length, skipped: f.skipped }));
  const out = { added: 0, changed: 0, same: 0, cancelled: 0 };
  let importId = null;
  for (let i = 0; i < plan.items.length; i += CHUNK) {
    btn.textContent = `A guardar… ${nf.format(Math.min(i + CHUNK, plan.items.length))} de ${nf.format(plan.items.length)}`;
    try {
      const res = await api('/financas/reservas', { method: 'POST', body: { import_id: importId, files: importId ? undefined : list, items: plan.items.slice(i, i + CHUNK) } });
      importId = res.import_id;
      for (const k of Object.keys(out)) out[k] += Number(res[k]) || 0;
    } catch (err) {
      if (!i) throw err;
      throw new Error(`${err.message} Já ficaram guardadas ${count(i, 'reserva', 'reservas')}; volte a escolher os ficheiros para guardar as restantes (as guardadas não se repetem).`);
    }
  }
  return out;
}

function openUpload() {
  openModal(html`${modalHead('Carregar reservas da Avantio', 'Reservas e comissões por portal, e cancelamentos')}
    <div class="modal-b" id="bkImp">${pickView()}</div>
    <div class="modal-f" id="bkImpF"><button class="btn btn-ghost" type="button" data-close>Cancelar</button></div>`, { wide: true });
  const box = document.getElementById('bkImp');
  const foot = document.getElementById('bkImpF');
  const alive = () => box.isConnected;
  const cancelOnly = () => { foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" data-close>Cancelar</button>`); };

  const pick = () => {
    box.innerHTML = String(pickView());
    cancelOnly();
    const zone = document.getElementById('bkPick');
    const input = document.getElementById('bkFiles');
    input.addEventListener('change', () => { if (input.files.length) start([...input.files]); });
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) start([...e.dataTransfer.files]); });
  };

  const fail = msg => {
    box.innerHTML = String(html`<p class="form-error">${msg}</p>`);
    foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" data-close>Fechar</button>
      <button class="btn btn-primary" type="button" id="bkAgain">${icon('upload', 'ico sm')}Escolher outros ficheiros</button>`);
    document.getElementById('bkAgain').addEventListener('click', pick);
  };

  const start = async chosen => {
    box.innerHTML = String(html`<div class="bk-sum" aria-live="polite"><span><b>A ler os ficheiros…</b></span><progress style="width:100%"></progress></div>`);
    cancelOnly();
    let files, plan, check;
    try {
      files = await readFiles(chosen);
      if (!alive()) return;
      plan = planOf(files, bk.d);
      if (plan.items.length > MAX_ITEMS) {
        fail(`Estes ficheiros têm ${count(plan.items.length, 'reserva', 'reservas')}: de cada vez, a app aceita até ${nf.format(MAX_ITEMS)}. Exporte da Avantio um período mais curto (por exemplo, um ano de cada vez).`);
        return;
      }
      check = await checkItems(plan.items);
    } catch (err) {
      if (alive()) fail(err.message || 'Não foi possível ler os ficheiros.');
      return;
    }
    if (!alive()) return;
    const ask = plan.names.filter(x => !x.saved && !x.auto);
    box.innerHTML = String(previewView(files, plan, check));
    foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" id="bkAgain">Escolher outros</button>
      <button class="btn btn-ghost" type="button" data-close>${plan.items.length ? 'Cancelar' : 'Fechar'}</button>
      ${plan.items.length ? html`<button class="btn btn-primary" type="button" id="bkSave">${icon('check', 'ico sm')}Guardar ${count(plan.items.length, 'reserva', 'reservas')}</button>` : ''}`);
    document.getElementById('bkAgain').addEventListener('click', pick);
    const save = document.getElementById('bkSave');
    save?.addEventListener('click', () => busy(save, async () => {
      const picks = ask.map((x, i) => ({ ...x, value: box.querySelector(`[name=a${i}]`)?.value || '' }));
      try {
        const res = await saveAll(plan, files, picks, save);
        closeModal();
        toast(`Reservas guardadas: ${count(res.added, 'nova', 'novas')}, ${count(res.changed, 'atualizada', 'atualizadas')}${res.cancelled ? `, ${count(res.cancelled, 'cancelada', 'canceladas')}` : ''}${res.same ? `; ${count(res.same, 'já estava na app, sem mudanças', 'já estavam na app, sem mudanças')}` : ''}.`);
        await show({ keepScroll: true });
      } catch (err) { toast(err.message, true); }
    }));
  };

  pick();
}

/* ---------- botões ---------- */

export const bookingActions = {
  'bk-upload': () => openUpload(),
  'bk-list': el => {
    const d = bk.d, kind = el.dataset.kind, key = el.dataset.key;
    const title = kind === 'casa' ? houseNames(d).get(Number(key)) ?? 'Casa' : kind === 'plataforma' ? platformName(key) : key;
    openList(kind, key, title).catch(err => toast(err.message, true));
  },
  'bk-names-pick': () => {
    const list = pageRows(bk.d).unassigned;
    namesForm(list.map(x => {
      const m = matchHouse(x.name, bk.d.houses);
      return { name: x.name, value: '', suggest: m.house_id ? [m.house_id] : m.options, sub: `${count(x.n + x.cancelled, 'reserva', 'reservas')} ${when(bk.d)}` };
    }), 'Escolher a casa dos alojamentos', 'Fica lembrada para os próximos ficheiros da Avantio.');
  },
  'bk-name': el => {
    const name = el.dataset.name;
    const s = bk.d.names.find(n => n.name === name);
    const m = matchHouse(name, bk.d.houses);
    namesForm([{ name, value: s?.ignored ? 'ignorar' : s?.house_id || '', suggest: m.house_id ? [m.house_id] : m.options, sub: s ? count(Number(s.bookings) || 0, 'reserva', 'reservas') : '' }],
      'Casa deste alojamento da Avantio', 'Muda a casa de todas as reservas deste alojamento, também as dos meses que já passaram.');
  },
};
