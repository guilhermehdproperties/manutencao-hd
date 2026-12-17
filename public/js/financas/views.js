// Finanças: páginas das casas com renda e das casas à comissão (um mês de cada vez). No computador, uma tabela com todas as
// colunas; no telemóvel, um cartão por contrato ou casa. Tocar numa linha abre a janela para preencher esse mês.
import { html, icon, eur, plural, norm, highlight, field } from '../core.js';
import { monthLabel, RENT_COSTS, rentTotals, commissionTotals, noticeLabel } from './regras.js';
import { renderAvisos, avisoNotice, fromHour } from '../views-avisos.js';
import { daysText, TEST_MARK } from '../avisos.js';

export const wideScreen = () => matchMedia('(min-width: 861px)').matches;

// Valor de uma célula: vazio (ainda não escrito) é um traço.
const cellMoney = v => (v === null || v === undefined ? html`<span class="muted">—</span>` : eur(v));
const signed = v => html`<span class="${v < 0 ? 'fin-neg' : ''}">${eur(v)}</span>`;
// Sobra de um contrato: só depois de escrita a faturação desse mês.
const leftCell = r => (r.filled ? signed(r.left) : html`<span class="muted">—</span>`);
export const pctText = p => (p === null || p === undefined ? '—' : `${String(p).replace('.', ',')}%`);

function monthBar(ym, today) {
  const now = today.slice(0, 7);
  return html`<div class="cal-bar fin-monthbar">
    <button class="icon-btn" type="button" data-action="fin-month" data-step="-1" aria-label="Mês anterior">${icon('chevron-left')}</button>
    <span class="fin-month" aria-live="polite">${monthLabel(ym)}</span>
    <button class="icon-btn" type="button" data-action="fin-month" data-step="1" aria-label="Mês seguinte">${icon('chevron-right')}</button>
    ${ym === now ? '' : html`<button class="btn btn-ghost btn-sm" type="button" data-action="fin-month" data-step="0">Este mês</button>`}
  </div>`;
}

const head = (title, sub, ym, today) => html`<div class="page-head">
  <div><span class="pill">Finanças</span><h1>${title}</h1><p class="sub">${sub}</p></div>
  ${monthBar(ym, today)}
</div>`;

const search = (q, placeholder) => html`<label class="search">${icon('search')}<input id="finSearch" type="search" value="${q}" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off"></label>`;

const missing = (t, one, many) => (t.count - t.filled ? html`<span class="st warn">Falta a faturação ${t.count - t.filled === 1 ? `de 1 ${one}` : `de ${t.count - t.filled} ${many}`}</span>` : '');

/* ---------- casas com renda ---------- */

export const rentMatches = (r, q) => !q || norm(r.name).includes(norm(q)) || r.houses.some(h => norm(h.name).includes(norm(q)));

// Casas de um contrato: o nome da casa (se for só uma e com outro nome) ou quantas são.
function housesText(r) {
  if (r.houses.length === 1) return r.houses[0].name === r.name ? '' : r.houses[0].name;
  return plural(r.houses.length, 'casa', 'casas');
}

// A renda do mês; a de época e a escrita só para esse mês ficam marcadas (as outras são a renda de todos os meses).
const RENT_TAGS = {
  epoca: ['época', 'Neste mês do ano o contrato tem outra renda (época).'],
  mes: ['só este mês', 'Renda diferente só neste mês.'],
};
export const rentCell = r => {
  if (r.rent === null) return html`<span class="muted" title="Este contrato não tem renda indicada para este mês.">Por indicar</span>`;
  const tag = RENT_TAGS[r.rentKind];
  return tag ? html`${eur(r.rent)} <span class="tag fin-tag" title="${tag[1]}">${tag[0]}</span>` : eur(r.rent);
};

function rentTable(rows, q) {
  const t = rentTotals(rows);
  return html`<div class="table-wrap" style="border-top:0"><table class="data fin-table">
    <thead><tr><th scope="col">Contrato</th><th scope="col">Faturação</th>${RENT_COSTS.map(([, label]) => html`<th scope="col">${label === 'Telecomunicações' ? 'Telecom.' : label}</th>`)}<th scope="col">Sobra</th></tr></thead>
    <tbody>${rows.map(r => html`<tr class="fin-row${r.filled ? '' : ' is-pending'}" data-action="fin-rent" data-id="${r.c.id}">
      <th scope="row"><button class="fin-name" type="button">${highlight(r.name, q)}</button>${housesText(r) ? html`<small>${housesText(r)}</small>` : ''}</th>
      <td>${r.filled ? eur(r.revenue) : html`<span class="st warn">Por preencher</span>`}</td>
      <td>${rentCell(r)}</td>
      ${RENT_COSTS.slice(1).map(([k]) => html`<td>${k === 'maintenance' ? (r.quotes.length ? eur(r.maintenance) : html`<span class="muted">—</span>`) : cellMoney(r[k])}</td>`)}
      <td><b>${leftCell(r)}</b></td>
    </tr>`)}</tbody>
    ${rows.length > 1 ? html`<tfoot><tr><th scope="row">Total</th><td>${eur(t.revenue)}</td>${RENT_COSTS.map(([k]) => html`<td>${eur(t[k])}</td>`)}<td>${t.filled ? signed(t.left) : html`<span class="muted">—</span>`}</td></tr></tfoot>` : ''}
  </table></div>`;
}

function rentCard(r, q) {
  return html`<div class="acard fin-card${r.filled ? '' : ' is-pending'}">
    <span class="ac-top"><button class="ac-t fin-open" type="button" data-action="fin-rent" data-id="${r.c.id}">${highlight(r.name, q)}</button>
      ${r.filled ? '' : html`<span class="st warn">Por preencher</span>`}</span>
    ${housesText(r) ? html`<span class="ac-s">${housesText(r)}</span>` : ''}
    <span class="fin-lines">
      <span>Faturação</span><b>${r.filled ? eur(r.revenue) : '—'}</b>
      <span>Renda</span><b>${rentCell(r)}</b>
      <span>Custos</span><b>${eur(r.costs)}</b>
      <span>Sobra</span><b>${leftCell(r)}</b>
    </span>
  </div>`;
}

export function rentResults(rows, q) {
  const list = rows.filter(r => rentMatches(r, q));
  if (!list.length) return html`<div class="empty-big"><p>Nenhum contrato com «${q}».</p></div>`;
  const count = html`<p class="result-count">${list.length === rows.length ? plural(rows.length, 'contrato', 'contratos') : `${list.length} de ${plural(rows.length, 'contrato', 'contratos')}`}</p>`;
  return html`${count}${wideScreen() ? html`<section class="card">${rentTable(list, q)}</section>` : html`<div class="acards">${list.map(r => rentCard(r, q))}</div>`}`;
}

export function renderRents(f) {
  const { d, rows, q } = f;
  const t = rentTotals(rows);
  const sub = 'O que se fatura, o que se paga e quanto sobra em cada contrato de renda.';
  if (!d.contracts.length) {
    return html`${head('Casas com renda', sub, d.ym, d.today)}
      <div class="empty-big">${icon('key')}<h2>Ainda não há contratos de renda</h2><p>Cada contrato tem uma ou mais casas e uma renda por mês (por exemplo, um prédio inteiro com uma só renda).</p>
      <button class="btn btn-primary" type="button" data-action="fin-contract-new">${icon('plus')}Novo contrato</button></div>`;
  }
  return html`${head('Casas com renda', sub, d.ym, d.today)}
    <div class="kpis fin-kpis">
      <div class="kpi"><span>Faturação</span><b class="num">${eur(t.revenue)}</b><small>${t.filled === t.count ? plural(t.count, 'contrato', 'contratos') : `${t.filled} de ${plural(t.count, 'contrato', 'contratos')}`}</small></div>
      <div class="kpi"><span>Custos</span><b class="num">${eur(t.costs)}</b><small>Renda, contas, manutenção e limpeza</small></div>
      <div class="kpi hero"><span>Sobra</span><b class="num${t.filled && t.left < 0 ? ' fin-neg' : ''}">${t.filled ? eur(t.left) : '—'}</b><small>${!t.filled ? 'Aparece quando se escrever a faturação' : t.filled === t.count ? 'Faturação menos os custos' : `Só dos ${t.filled === 1 ? 'contrato' : 'contratos'} com faturação (${t.filled} de ${t.count})`}</small></div>
    </div>
    <div class="toolbar">
      ${search(q, 'Pesquisar contrato ou casa')}
      ${missing(t, 'contrato', 'contratos')}
      <span class="fin-tools">
        ${rows.length ? html`<button class="btn btn-ghost" type="button" data-action="fin-csv">${icon('download')}Descarregar (Excel)</button>` : ''}
        <button class="btn btn-primary" type="button" data-action="fin-contract-new">${icon('plus')}Novo contrato</button>
      </span>
    </div>
    <div id="finResults">${rows.length ? rentResults(rows, q) : html`<div class="empty-big"><p>Nenhum contrato de renda em ${monthLabel(d.ym)}.</p></div>`}</div>
    <p class="big-note fin-note">A renda de cada contrato é a mesma todos os meses; ficam marcados os meses de época (outra renda nesses meses, todos os anos) e os valores escritos só para um mês. A manutenção são os orçamentos pagos nesse mês nas casas do contrato.</p>`;
}

/* ---------- casas à comissão ---------- */

export const commissionMatches = (r, q) => !q || norm(r.name).includes(norm(q));

function commissionTable(rows, q) {
  const t = commissionTotals(rows);
  return html`<div class="table-wrap" style="border-top:0"><table class="data fin-table">
    <thead><tr><th scope="col">Casa</th><th scope="col">Faturação</th><th scope="col">%</th><th scope="col">Parte da HD</th><th scope="col">Limpeza</th><th scope="col">Manutenção</th><th scope="col">Despesas diversas</th></tr></thead>
    <tbody>${rows.map(r => html`<tr class="fin-row${r.filled ? '' : ' is-pending'}" data-action="fin-com" data-id="${r.id}">
      <th scope="row"><button class="fin-name" type="button">${highlight(r.name, q)}</button></th>
      <td>${r.filled ? eur(r.revenue) : html`<span class="st warn">Por preencher</span>`}</td>
      <td>${pctText(r.percent)}</td>
      <td>${r.filled ? html`<b>${eur(r.hd)}</b>` : html`<span class="muted">—</span>`}</td>
      <td>${cellMoney(r.cleaning)}</td>
      <td>${r.quotes.length ? eur(r.maintenance) : html`<span class="muted">—</span>`}</td>
      <td>${r.extras.length ? html`<span title="${r.extras.map(e => `${e.description}: ${eur(e.amount)}`).join('\n')}">${eur(r.extrasTotal)}<small class="fin-count">${plural(r.extras.length, 'despesa', 'despesas')}</small></span>` : html`<span class="muted">—</span>`}</td>
    </tr>`)}</tbody>
    ${rows.length > 1 ? html`<tfoot><tr><th scope="row">Total</th><td>${eur(t.revenue)}</td><td></td><td>${eur(t.hd)}</td><td>${eur(t.cleaning)}</td><td>${eur(t.maintenance)}</td><td>${eur(t.extrasTotal)}</td></tr></tfoot>` : ''}
  </table></div>`;
}

function commissionCard(r, q) {
  return html`<div class="acard fin-card${r.filled ? '' : ' is-pending'}">
    <span class="ac-top"><button class="ac-t fin-open" type="button" data-action="fin-com" data-id="${r.id}">${highlight(r.name, q)}</button>
      ${r.filled ? '' : html`<span class="st warn">Por preencher</span>`}</span>
    <span class="fin-lines">
      <span>Faturação</span><b>${r.filled ? eur(r.revenue) : '—'}</b>
      <span>Parte da HD (${pctText(r.percent)})</span><b>${r.filled ? eur(r.hd) : '—'}</b>
      <span>Limpeza, manutenção e despesas</span><b>${eur(r.costs)}</b>
    </span>
  </div>`;
}

export function commissionResults(rows, q) {
  const list = rows.filter(r => commissionMatches(r, q));
  if (!list.length) return html`<div class="empty-big"><p>Nenhuma casa com «${q}».</p></div>`;
  const count = html`<p class="result-count">${list.length === rows.length ? plural(rows.length, 'casa', 'casas') : `${list.length} de ${plural(rows.length, 'casa', 'casas')}`}</p>`;
  return html`${count}${wideScreen() ? html`<section class="card">${commissionTable(list, q)}</section>` : html`<div class="acards">${list.map(r => commissionCard(r, q))}</div>`}`;
}

export function renderCommission(f) {
  const { d, rows, q } = f;
  const t = commissionTotals(rows);
  const sub = 'A faturação de cada casa, a parte da HD Properties e as despesas da casa.';
  if (!d.list.length) {
    return html`${head('Casas à comissão', sub, d.ym, d.today)}
      <div class="empty-big">${icon('tag')}<h2>Ainda não há casas à comissão</h2><p>Acrescente cada casa com a percentagem da HD Properties.</p>
      <button class="btn btn-primary" type="button" data-action="fin-com-new">${icon('plus')}Acrescentar casa</button></div>`;
  }
  return html`${head('Casas à comissão', sub, d.ym, d.today)}
    <div class="kpis fin-kpis">
      <div class="kpi"><span>Faturação</span><b class="num">${eur(t.revenue)}</b><small>${t.filled === t.count ? plural(t.count, 'casa', 'casas') : `${t.filled} de ${plural(t.count, 'casa', 'casas')}`}</small></div>
      <div class="kpi hero"><span>Parte da HD Properties</span><b class="num">${eur(t.hd)}</b><small>A faturação vezes a percentagem de cada casa</small></div>
      <div class="kpi"><span>Limpeza, manutenção e despesas</span><b class="num">${eur(t.costs)}</b><small>Das casas, neste mês</small></div>
    </div>
    <div class="toolbar">
      ${search(q, 'Pesquisar casa')}
      ${missing(t, 'casa', 'casas')}
      <span class="fin-tools">
        ${rows.length ? html`<button class="btn btn-ghost" type="button" data-action="fin-csv">${icon('download')}Descarregar (Excel)</button>` : ''}
        <button class="btn btn-primary" type="button" data-action="fin-com-new">${icon('plus')}Acrescentar casa</button>
      </span>
    </div>
    <div id="finResults">${rows.length ? commissionResults(rows, q) : html`<div class="empty-big"><p>Nenhuma casa à comissão em ${monthLabel(d.ym)}.</p></div>`}</div>
    <p class="big-note fin-note">A percentagem de cada mês fica guardada com os valores desse mês: se a percentagem da casa mudar, os meses já preenchidos não mudam. A manutenção são os orçamentos pagos nesse mês na casa.</p>`;
}

/* ---------- janelas: partes comuns ---------- */

// Manutenção do mês (só de leitura): os orçamentos pagos, com o fornecedor, o trabalho e a casa.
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
