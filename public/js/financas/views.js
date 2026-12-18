// Finanças: páginas das casas com renda e das casas à comissão (um mês ou o ano todo). No computador, uma tabela com todas
// as colunas; no telemóvel, um cartão por contrato ou casa. Num mês, tocar numa linha abre a janela para preencher esse mês;
// no ano, abre a janela do ano desse contrato ou dessa casa (um mês por linha).
import { html, icon, eur, plural, norm, highlight, field } from '../core.js';
import { addMonths } from '../dates.js';
import { monthLabel, monthName, spanText, RENT_COSTS, rentTotals, commissionTotals, yearCounts, noticeLabel } from './regras.js';
import { VAT } from './reservas.js';
import { renderAvisos, avisoNotice, fromHour } from '../views-avisos.js';
import { daysText, TEST_MARK } from '../avisos.js';

export const wideScreen = () => matchMedia('(min-width: 861px)').matches;

// Valor de uma célula: vazio (ainda não escrito) é um traço.
const dash = html`<span class="muted">—</span>`;
const cellMoney = v => (v === null || v === undefined ? dash : eur(v));
export const signed = v => html`<span class="${v < 0 ? 'fin-neg' : ''}">${eur(v)}</span>`;
// Sobra de um contrato: só depois de escrita a faturação (no ano, a dos meses com faturação).
export const leftCell = r => (r.filled ? signed(r.left) : dash);
export const pctText = p => (p === null || p === undefined ? '—' : `${String(p).replace('.', ',')}%`);
const pctCell = r => (r.percentRange ? `${pctText(r.percentRange[0]).slice(0, -1)}–${pctText(r.percentRange[1])}` : pctText(r.percent));
const monthsWord = n => plural(n, 'mês', 'meses');

/* ---------- mês ou ano ---------- */

// Endereço de uma página num período: o mês atual fica sem o mês no fim (#financas/rendas); os outros meses e os anos levam-no.
export const periodHref = (base, period, today) => `#${base}${period === today.slice(0, 7) ? '' : `/${period}`}`;

// [Mês | Ano], as setas (mês a mês ou ano a ano; o ano não passa do atual) e o botão para voltar ao mês ou ao ano atual.
// base: o endereço da página sem o período (financas/rendas); p: { ym } ou { year }.
export function periodBar(base, p, today) {
  const now = today.slice(0, 7), thisYear = today.slice(0, 4);
  const year = p.year || p.ym.slice(0, 4);
  const go = period => periodHref(base, period, today);
  const step = n => (p.year ? String(Number(p.year) + n) : addMonths(p.ym, n));
  const atNow = p.year ? p.year === thisYear : p.ym === now;
  const next = p.year && Number(p.year) >= Number(thisYear)
    ? html`<span class="icon-btn is-off" aria-hidden="true">${icon('chevron-right')}</span>`
    : html`<a class="icon-btn" href="${go(step(1))}" aria-label="${p.year ? 'Ano seguinte' : 'Mês seguinte'}">${icon('chevron-right')}</a>`;
  return html`<div class="cal-bar fin-monthbar">
    <nav class="fin-seg" aria-label="Ver um mês ou o ano todo">
      <a href="${year === thisYear ? go(now) : go(`${year}-12`)}" aria-current="${p.year ? 'false' : 'page'}">Mês</a>
      <a href="${go(year)}" aria-current="${p.year ? 'page' : 'false'}">Ano</a>
    </nav>
    <span class="fin-steps">
      <a class="icon-btn" href="${go(step(-1))}" aria-label="${p.year ? 'Ano anterior' : 'Mês anterior'}">${icon('chevron-left')}</a>
      <span class="fin-month" aria-live="polite">${p.year ? p.year : monthLabel(p.ym)}</span>
      ${next}
    </span>
    ${atNow ? '' : html`<a class="btn btn-ghost btn-sm" href="${p.year ? go(thisYear) : go(now)}">${p.year ? 'Este ano' : 'Este mês'}</a>`}
  </div>`;
}

// O período dos dados de uma página: { ym } ou { year }.
export const periodOf = d => (d.year ? { year: d.year } : { ym: d.ym });

const head = (title, sub, base, d) => html`<div class="page-head">
  <div><span class="pill">Finanças</span><h1>${title}</h1><p class="sub">${sub}</p></div>
  ${periodBar(base, periodOf(d), d.today)}
</div>`;

const search = (q, placeholder) => html`<label class="search">${icon('search')}<input id="finSearch" type="search" value="${q}" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off"></label>`;

// Aviso da faturação por preencher: num mês, os contratos (ou as casas) sem ela; no ano, os meses e os contratos com falta.
function missing(rows, d, one, many) {
  if (d.year) {
    const n = yearCounts(rows), m = n.months - n.filledMonths;
    return m ? html`<span class="st warn">Falta a faturação em ${plural(rows.length - n.complete, one, many)} (${monthsWord(m)})</span>` : '';
  }
  const t = rows.length - rows.filter(r => r.filled).length;
  return t ? html`<span class="st warn">Falta a faturação ${t === 1 ? `de 1 ${one}` : `de ${t} ${many}`}</span>` : '';
}

// Faturação de uma linha. No ano: a soma dos meses com faturação e os meses que faltam. Num mês com reservas da Avantio,
// quantas são (a faturação vem delas).
function revenueCell(r) {
  if (!r.filled) return html`<span class="st warn">Por preencher</span>`;
  if (r.complete === false) return html`${eur(r.revenue)}<small class="fin-miss">faltam ${monthsWord(r.months - r.filledMonths)}</small>`;
  if (r.bookings) return html`${eur(r.revenue)}<small class="fin-count" title="Faturação das reservas da Avantio, sem IVA">${plural(r.bookings.n, 'reserva', 'reservas')}</small>`;
  return eur(r.revenue);
}

// Nomes curtos das colunas dos custos.
const SHORT = { telecom: 'Telecom.', platform: 'Plataformas' };

// Linha de baixo do nome no ano: os meses que contam, se forem menos do que os do período (o contrato começou ou acabou a meio).
const yearMonthsText = (r, total) => (r.months < total ? monthsWord(r.months) : '');
const joinSmall = (...parts) => parts.filter(Boolean).join(' · ');

/* ---------- casas com renda ---------- */

export const rentMatches = (r, q) => !q || norm(r.name).includes(norm(q)) || r.houses.some(h => norm(h.name).includes(norm(q)));

// Casas de um contrato: o nome da casa (se for só uma e com outro nome) ou quantas são.
export function housesText(r) {
  if (r.houses.length === 1) return r.houses[0].name === r.name ? '' : r.houses[0].name;
  return plural(r.houses.length, 'casa', 'casas');
}

// A renda do mês; a de época e a escrita só para esse mês ficam marcadas (as outras são a renda de todos os meses).
const RENT_TAGS = {
  epoca: ['época', 'Neste mês do ano o contrato tem outra renda (época).'],
  mes: ['só este mês', 'Renda diferente só neste mês.'],
};
export const rentCell = r => {
  if (r.monthRows) {
    if (r.rentMissing === r.months) return html`<span class="muted" title="Este contrato não tem renda indicada nestes meses.">Por indicar</span>`;
    return html`${eur(r.rent)}${r.rentMissing ? html`<small class="fin-miss muted">por indicar em ${monthsWord(r.rentMissing)}</small>` : ''}`;
  }
  if (r.rent === null) return html`<span class="muted" title="Este contrato não tem renda indicada para este mês.">Por indicar</span>`;
  const tag = RENT_TAGS[r.rentKind];
  return tag ? html`${eur(r.rent)} <span class="tag fin-tag" title="${tag[1]}">${tag[0]}</span>` : eur(r.rent);
};

function rentTable(rows, q, total) {
  const t = rentTotals(rows);
  const year = Boolean(rows[0]?.monthRows);
  return html`<div class="table-wrap" style="border-top:0"><table class="data fin-table">
    <thead><tr><th scope="col">Contrato</th><th scope="col">Faturação</th>${RENT_COSTS.map(([k, label]) => html`<th scope="col"${SHORT[k] ? html` title="${label}"` : ''}>${SHORT[k] || label}</th>`)}<th scope="col">Sobra</th></tr></thead>
    <tbody>${rows.map(r => {
      const small = joinSmall(housesText(r), year ? yearMonthsText(r, total) : '');
      return html`<tr class="fin-row${(year ? r.complete : r.filled) ? '' : ' is-pending'}" data-action="${year ? 'fin-rent-year' : 'fin-rent'}" data-id="${r.c.id}">
      <th scope="row"><button class="fin-name" type="button">${highlight(r.name, q)}</button>${small ? html`<small>${small}</small>` : ''}</th>
      <td>${revenueCell(r)}</td>
      <td>${rentCell(r)}</td>
      ${RENT_COSTS.slice(1).map(([k]) => html`<td>${k === 'maintenance' ? (r.quotes.length ? eur(r.maintenance) : dash) : cellMoney(r[k])}</td>`)}
      <td><b>${leftCell(r)}</b></td>
    </tr>`;
    })}</tbody>
    ${rows.length > 1 ? html`<tfoot><tr><th scope="row">Total</th><td>${eur(t.revenue)}</td>${RENT_COSTS.map(([k]) => html`<td>${eur(t[k])}</td>`)}<td>${t.filled ? signed(t.left) : dash}</td></tr></tfoot>` : ''}
  </table></div>`;
}

function rentCard(r, q, total) {
  const year = Boolean(r.monthRows);
  const small = joinSmall(housesText(r), year ? yearMonthsText(r, total) : '');
  return html`<div class="acard fin-card${(year ? r.complete : r.filled) ? '' : ' is-pending'}">
    <span class="ac-top"><button class="ac-t fin-open" type="button" data-action="${year ? 'fin-rent-year' : 'fin-rent'}" data-id="${r.c.id}">${highlight(r.name, q)}</button>
      ${r.filled ? (year && !r.complete ? html`<span class="st warn">Faltam ${monthsWord(r.months - r.filledMonths)}</span>` : '') : html`<span class="st warn">Por preencher</span>`}</span>
    ${small ? html`<span class="ac-s">${small}</span>` : ''}
    <span class="fin-lines">
      <span>Faturação</span><b>${r.filled ? eur(r.revenue) : '—'}</b>
      <span>Renda</span><b>${rentCell(r)}</b>
      <span>Custos</span><b>${eur(r.costs)}</b>
      <span>Sobra</span><b>${leftCell(r)}</b>
    </span>
  </div>`;
}

// total: os meses do período (para dizer quais contratos contam menos meses).
export function rentResults(rows, q, total = 1) {
  const list = rows.filter(r => rentMatches(r, q));
  if (!list.length) return html`<div class="empty-big"><p>Nenhum contrato com «${q}».</p></div>`;
  const count = html`<p class="result-count">${list.length === rows.length ? plural(rows.length, 'contrato', 'contratos') : `${list.length} de ${plural(rows.length, 'contrato', 'contratos')}`}</p>`;
  return html`${count}${wideScreen() ? html`<section class="card">${rentTable(list, q, total)}</section>` : html`<div class="acards">${list.map(r => rentCard(r, q, total))}</div>`}`;
}

export function renderRents(f) {
  const { d, rows, q } = f;
  const t = rentTotals(rows);
  const when = d.year ? spanText(f.months) || `em ${d.year}` : '';
  const sub = d.year ? `O que se faturou, o que se pagou e quanto sobrou em cada contrato de renda, ${when}.` : 'O que se fatura, o que se paga e quanto sobra em cada contrato de renda.';
  if (!d.contracts.length) {
    return html`${head('Casas com renda', sub, 'financas/rendas', d)}
      <div class="empty-big">${icon('key')}<h2>Ainda não há contratos de renda</h2><p>Cada contrato tem uma ou mais casas e uma renda por mês (por exemplo, um prédio inteiro com uma só renda).</p>
      <button class="btn btn-primary" type="button" data-action="fin-contract-new">${icon('plus')}Novo contrato</button></div>`;
  }
  let filledText, leftText;
  if (d.year) {
    const n = yearCounts(rows);
    filledText = n.complete === rows.length ? `${plural(rows.length, 'contrato', 'contratos')}, todos os meses` : `${n.complete} de ${plural(rows.length, 'contrato', 'contratos')} com todos os meses`;
    leftText = !t.filled ? 'Aparece quando se escrever a faturação' : n.filledMonths === n.months ? 'Faturação menos os custos' : `Só dos meses com faturação (${n.filledMonths} de ${n.months})`;
  } else {
    filledText = t.filled === t.count ? plural(t.count, 'contrato', 'contratos') : `${t.filled} de ${plural(t.count, 'contrato', 'contratos')}`;
    leftText = !t.filled ? 'Aparece quando se escrever a faturação' : t.filled === t.count ? 'Faturação menos os custos' : `Só dos ${t.filled === 1 ? 'contrato' : 'contratos'} com faturação (${t.filled} de ${t.count})`;
  }
  const empty = d.year ? `Nenhum contrato de renda em ${d.year}.` : `Nenhum contrato de renda em ${monthLabel(d.ym)}.`;
  return html`${head('Casas com renda', sub, 'financas/rendas', d)}
    <div class="kpis fin-kpis">
      <div class="kpi"><span>Faturação</span><b class="num">${eur(t.revenue)}</b><small>${filledText}</small></div>
      <div class="kpi"><span>Custos</span><b class="num">${eur(t.costs)}</b><small>${t.platform ? 'Renda, plataformas, contas, manutenção e limpeza' : 'Renda, contas, manutenção e limpeza'}</small></div>
      <div class="kpi hero"><span>Sobra</span><b class="num${t.filled && t.left < 0 ? ' fin-neg' : ''}">${t.filled ? eur(t.left) : '—'}</b><small>${leftText}</small></div>
    </div>
    <div class="toolbar">
      ${search(q, 'Pesquisar contrato ou casa')}
      ${missing(rows, d, 'contrato', 'contratos')}
      <span class="fin-tools">
        ${rows.length ? html`<button class="btn btn-ghost" type="button" data-action="fin-csv">${icon('download')}Descarregar (Excel)</button>` : ''}
        <button class="btn btn-primary" type="button" data-action="fin-contract-new">${icon('plus')}Novo contrato</button>
      </span>
    </div>
    <div id="finResults">${rows.length ? rentResults(rows, q, f.months?.length) : html`<div class="empty-big"><p>${empty}</p></div>`}</div>
    <p class="big-note fin-note">${d.year
      ? 'O ano é a soma dos meses, tal como aparecem na página de cada mês; a sobra só conta os meses com a faturação escrita. Toque num contrato para ver os meses e preencher cada um.'
      : 'A renda de cada contrato é a mesma todos os meses; ficam marcados os meses de época (outra renda nesses meses, todos os anos) e os valores escritos só para um mês. A manutenção são os orçamentos pagos nesse mês nas casas do contrato. Com reservas da Avantio carregadas nesse mês, a faturação vem delas (sem IVA) e as comissões das plataformas contam nos custos.'}</p>`;
}

/* ---------- casas à comissão ---------- */

export const commissionMatches = (r, q) => !q || norm(r.name).includes(norm(q));

function commissionTable(rows, q, total) {
  const t = commissionTotals(rows);
  const year = Boolean(rows[0]?.monthRows);
  return html`<div class="table-wrap" style="border-top:0"><table class="data fin-table">
    <thead><tr><th scope="col">Casa</th><th scope="col">Faturação</th><th scope="col" title="Comissões das plataformas">Plataformas</th><th scope="col">%</th><th scope="col">Parte da HD</th><th scope="col">Limpeza</th><th scope="col">Manutenção</th><th scope="col">Despesas diversas</th></tr></thead>
    <tbody>${rows.map(r => {
      const small = year ? yearMonthsText(r, total) : '';
      return html`<tr class="fin-row${(year ? r.complete : r.filled) ? '' : ' is-pending'}" data-action="${year ? 'fin-com-year' : 'fin-com'}" data-id="${r.id}">
      <th scope="row"><button class="fin-name" type="button">${highlight(r.name, q)}</button>${small ? html`<small>${small}</small>` : ''}</th>
      <td>${revenueCell(r)}</td>
      <td>${cellMoney(r.platform)}</td>
      <td>${pctCell(r)}</td>
      <td>${r.filled ? html`<b>${eur(r.hd)}</b>` : dash}</td>
      <td>${cellMoney(r.cleaning)}</td>
      <td>${r.quotes.length ? eur(r.maintenance) : dash}</td>
      <td>${r.extras.length ? html`<span title="${r.extras.map(e => `${e.description}: ${eur(e.amount)}`).join('\n')}">${eur(r.extrasTotal)}<small class="fin-count">${plural(r.extras.length, 'despesa', 'despesas')}</small></span>` : dash}</td>
    </tr>`;
    })}</tbody>
    ${rows.length > 1 ? html`<tfoot><tr><th scope="row">Total</th><td>${eur(t.revenue)}</td><td>${eur(t.platform)}</td><td></td><td>${eur(t.hd)}</td><td>${eur(t.cleaning)}</td><td>${eur(t.maintenance)}</td><td>${eur(t.extrasTotal)}</td></tr></tfoot>` : ''}
  </table></div>`;
}

function commissionCard(r, q, total) {
  const year = Boolean(r.monthRows);
  const small = year ? yearMonthsText(r, total) : '';
  return html`<div class="acard fin-card${(year ? r.complete : r.filled) ? '' : ' is-pending'}">
    <span class="ac-top"><button class="ac-t fin-open" type="button" data-action="${year ? 'fin-com-year' : 'fin-com'}" data-id="${r.id}">${highlight(r.name, q)}</button>
      ${r.filled ? (year && !r.complete ? html`<span class="st warn">Faltam ${monthsWord(r.months - r.filledMonths)}</span>` : '') : html`<span class="st warn">Por preencher</span>`}</span>
    ${small ? html`<span class="ac-s">${small}</span>` : ''}
    <span class="fin-lines">
      <span>Faturação</span><b>${r.filled ? eur(r.revenue) : '—'}</b>
      ${r.platform ? html`<span>Comissões das plataformas</span><b>${eur(r.platform)}</b>` : ''}
      <span>Parte da HD (${pctCell(r)})</span><b>${r.filled ? eur(r.hd) : '—'}</b>
      <span>Limpeza, manutenção e despesas</span><b>${eur(r.costs)}</b>
    </span>
  </div>`;
}

export function commissionResults(rows, q, total = 1) {
  const list = rows.filter(r => commissionMatches(r, q));
  if (!list.length) return html`<div class="empty-big"><p>Nenhuma casa com «${q}».</p></div>`;
  const count = html`<p class="result-count">${list.length === rows.length ? plural(rows.length, 'casa', 'casas') : `${list.length} de ${plural(rows.length, 'casa', 'casas')}`}</p>`;
  return html`${count}${wideScreen() ? html`<section class="card">${commissionTable(list, q, total)}</section>` : html`<div class="acards">${list.map(r => commissionCard(r, q, total))}</div>`}`;
}

export function renderCommission(f) {
  const { d, rows, q } = f;
  const t = commissionTotals(rows);
  const sub = d.year ? `A faturação de cada casa, a parte da HD Properties e as despesas da casa, ${spanText(f.months) || `em ${d.year}`}.` : 'A faturação de cada casa, a parte da HD Properties e as despesas da casa.';
  if (!d.list.length) {
    return html`${head('Casas à comissão', sub, 'financas/comissao', d)}
      <div class="empty-big">${icon('tag')}<h2>Ainda não há casas à comissão</h2><p>Acrescente cada casa com a percentagem da HD Properties.</p>
      <button class="btn btn-primary" type="button" data-action="fin-com-new">${icon('plus')}Acrescentar casa</button></div>`;
  }
  let filledText;
  if (d.year) {
    const n = yearCounts(rows);
    filledText = n.complete === rows.length ? `${plural(rows.length, 'casa', 'casas')}, todos os meses` : `${n.complete} de ${plural(rows.length, 'casa', 'casas')} com todos os meses`;
  } else filledText = t.filled === t.count ? plural(t.count, 'casa', 'casas') : `${t.filled} de ${plural(t.count, 'casa', 'casas')}`;
  const empty = d.year ? `Nenhuma casa à comissão em ${d.year}.` : `Nenhuma casa à comissão em ${monthLabel(d.ym)}.`;
  return html`${head('Casas à comissão', sub, 'financas/comissao', d)}
    <div class="kpis fin-kpis">
      <div class="kpi"><span>Faturação</span><b class="num">${eur(t.revenue)}</b><small>${filledText}</small></div>
      <div class="kpi hero"><span>Parte da HD Properties</span><b class="num">${eur(t.hd)}</b><small>${t.platform ? 'A faturação menos as comissões das plataformas, vezes a percentagem' : d.year ? 'A faturação de cada mês vezes a percentagem desse mês' : 'A faturação vezes a percentagem de cada casa'}</small></div>
      <div class="kpi"><span>Limpeza, manutenção e despesas</span><b class="num">${eur(t.costs)}</b><small>${d.year ? `Das casas, em ${d.year}` : 'Das casas, neste mês'}</small></div>
    </div>
    <div class="toolbar">
      ${search(q, 'Pesquisar casa')}
      ${missing(rows, d, 'casa', 'casas')}
      <span class="fin-tools">
        ${rows.length ? html`<button class="btn btn-ghost" type="button" data-action="fin-csv">${icon('download')}Descarregar (Excel)</button>` : ''}
        <button class="btn btn-primary" type="button" data-action="fin-com-new">${icon('plus')}Acrescentar casa</button>
      </span>
    </div>
    <div id="finResults">${rows.length ? commissionResults(rows, q, f.months?.length) : html`<div class="empty-big"><p>${empty}</p></div>`}</div>
    <p class="big-note fin-note">${d.year
      ? 'O ano é a soma dos meses, tal como aparecem na página de cada mês (a parte da HD Properties de cada mês com a percentagem desse mês). Toque numa casa para ver os meses e preencher cada um.'
      : 'A percentagem de cada mês fica guardada com os valores desse mês: se a percentagem da casa mudar, os meses já preenchidos não mudam. A manutenção são os orçamentos pagos nesse mês na casa. Com reservas da Avantio carregadas nesse mês, a faturação vem delas (sem IVA) e a parte da HD Properties conta sobre a faturação menos as comissões das plataformas.'}</p>`;
}

/* ---------- janela do ano de um contrato ou de uma casa ---------- */

// Um mês por linha (cada linha abre a janela desse mês), com três valores, e o total no fim.
// rows: [{ ym, filled, cols: [faturação (vazia se por preencher), …] }].
export function yearList(rows, heads, total) {
  return html`<div class="fin-ylist">
    <div class="fy-row fy-head" aria-hidden="true"><span>Mês</span>${heads.map(h => html`<span>${h}</span>`)}</div>
    ${rows.map(r => html`<button class="fy-row${r.filled ? '' : ' is-pending'}" type="button" data-ym="${r.ym}" aria-label="${monthName(r.ym)}${r.filled ? '' : ', por preencher'}">
      <span class="fy-m">${monthName(r.ym)}${r.filled ? '' : html`<small>por preencher</small>`}</span>${r.cols.map(c => html`<span>${c ?? dash}</span>`)}</button>`)}
    <div class="fy-row fy-total"><span>Total</span>${total.map(c => html`<span>${c}</span>`)}</div>
  </div>`;
}

/* ---------- janelas: partes comuns ---------- */

// Manutenção do mês (só de leitura): os orçamentos pagos, com o fornecedor, o trabalho e a casa.
// As reservas da Avantio de um mês, na janela desse mês: a faturação vem delas (não se escreve à mão).
export function bookingsBox(b, ym, many) {
  const what = [plural(b.n, 'reserva', 'reservas'), b.cancelled ? plural(b.cancelled, 'cancelada', 'canceladas') : ''].filter(Boolean).join(' e ');
  return html`<div class="field full"><span class="fin-label">Faturação, das reservas da Avantio</span>
    <div class="fin-auto">
      <b>${eur(b.revenue)}</b>
      <ul>
        <li><span>${what}: valor com a limpeza e o IVA</span><b>${eur(b.gross)}</b></li>
        <li><span>IVA (${VAT}%, também sobre a limpeza)</span><b>${eur(b.vat)}</b></li>
        <li><span>Comissões das plataformas</span><b>${eur(b.fees)}</b></li>
      </ul>
      <small>Das reservas com entrada neste mês${many ? ' nas casas do contrato' : ''} (das canceladas, o que ficou). Muda-se carregando outra vez os ficheiros da Avantio, em <a href="#financas/reservas/${ym}">Reservas</a>.</small>
    </div></div>`;
}

export function maintenanceBox(quotes, total, names, many) {
  return html`<div class="field full"><span class="fin-label">Manutenção</span>
    <div class="fin-auto">
      <b>${quotes.length ? eur(total) : 'Sem orçamentos pagos neste mês'}</b>
      ${quotes.length ? html`<ul>${quotes.map(q => html`<li><span>${q.supplier_name} · ${q.description}${many ? html` · <i>${names.get(q.house_id) || ''}</i>` : ''}</span><b>${eur(q.final_amount ?? q.amount ?? 0)}</b></li>`)}</ul>` : ''}
      <small>Vem dos orçamentos pagos neste mês${many ? ' nas casas do contrato' : ''}. Muda-se nos orçamentos da Manutenção.</small>
    </div></div>`;
}


/* ---------- avisos: lembrete do pagamento das rendas (a página é a mesma nas outras áreas: ../views-avisos.js) ---------- */

const PAY_DAYS = Array.from({ length: 28 }, (_, i) => [i + 1, `Dia ${i + 1}`]);

export function renderSettings(sd) {
  const s = sd.settings;
  return renderAvisos({
    area: 'Finanças', sub: 'Lembrete por email do pagamento das rendas.',
    path: '/financas/definicoes', testPath: '/financas/definicoes/teste', s,
    daysHint: 'Dias antes do dia de pagamento das rendas. Por exemplo: 3, 1 (0 é no próprio dia).',
    notice: s.email_configured ? '' : avisoNotice('O envio de email ainda não está configurado (é o mesmo da frota). Até lá, não saem lembretes.'),
    extraFields: html`<div class="form-grid">${field('Dia de pagamento das rendas', 'pay_day', { value: s.pay_day, options: PAY_DAYS, hint: 'As rendas de cada mês pagam-se até este dia.' })}</div>`,
    rules: [
      ['Rendas', `Pagam-se até dia ${s.pay_day} de cada mês. O lembrete sai ${daysText(s.days_before)}, com as rendas desse mês (de cada contrato de renda) e o total`],
      ['Renda de cada mês', 'A do contrato (com os meses de época) ou a escrita só para esse mês. Os contratos com renda 0 nesse mês não aparecem; sem renda indicada, o email diz que está por indicar'],
      ['Hora', fromHour(s.send_hour)],
      ['Depois do dia', 'Não saem lembretes'],
    ],
    rows: sd.log.map(l => {
      const error = l.status === 'erro' ? l.detail : '';
      if (l.due_date === TEST_MARK) return { when: l.sent_at, test: true, status: l.status, error, to: error ? '' : l.detail };
      return { when: l.sent_at, status: l.status, error, to: error ? '' : l.detail, what: noticeLabel(l.due_date, l.step) };
    }),
  });
}
