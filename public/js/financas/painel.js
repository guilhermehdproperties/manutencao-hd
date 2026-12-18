// Finanças: o painel (#financas, de um mês ou do ano) com os gastos de todos os tipos, e a página de cada tipo de gasto
// (#financas/gastos/luz…) com os gastos de cada mês e os contratos e as casas com esse gasto. As contas vêm de
// ./regras.js (financeMonths, financeSummary e costItems); os dados, de /api/financas/painel (o ano todo).
import { html, icon, eur, plural } from '../core.js';
import { MONTHS } from '../dates.js';
import { monthLabel, spanText, COST_TYPES, FINANCE_TYPES, costItems } from './regras.js';
import { periodBar, periodHref, signed, housesText } from './views.js';
import { eur0, niceMax } from '../views-quotes.js';

// Endereço de cada tipo de gasto (#financas/gastos/luz).
export const TYPE_SLUGS = { rent: 'rendas', platform: 'plataformas', electricity: 'luz', water: 'agua', telecom: 'telecomunicacoes', gas: 'gas', maintenance: 'manutencao', cleaning: 'limpeza', extras: 'despesas' };
export const TYPE_OF_SLUG = Object.fromEntries(Object.entries(TYPE_SLUGS).map(([k, v]) => [v, k]));
export const TYPE_ICONS = { rent: 'key', platform: 'tag', electricity: 'zap', water: 'droplet', telecom: 'wifi', gas: 'flame', maintenance: 'wrench', cleaning: 'sparkles', extras: 'receipt', fuel: 'fuel', fleet: 'car', insurance: 'shield' };
const TYPE = Object.fromEntries(COST_TYPES.map(([key, label, from]) => [key, { key, label, from }]));
// O que entra em cada tipo e onde se escreve (na página de cada tipo).
const ABOUT = {
  rent: ['A renda de cada contrato de renda: a do contrato, a da época ou a escrita só para esse mês.', 'Muda-se no contrato ou na janela de cada mês, em Casas com renda.'],
  platform: ['As comissões das plataformas (Booking, Airbnb…) das reservas das casas com renda, no mês da entrada de cada reserva.', 'Vêm das reservas da Avantio, carregadas em Reservas. Nas casas à comissão não são um gasto da HD Properties: saem da faturação antes da parte da HD.'],
  electricity: ['A luz das casas com renda, escrita em cada mês.', 'Escreve-se na janela de cada mês, em Casas com renda.'],
  water: ['A água das casas com renda, escrita em cada mês.', 'Escreve-se na janela de cada mês, em Casas com renda.'],
  telecom: ['As telecomunicações das casas com renda, escritas em cada mês.', 'Escrevem-se na janela de cada mês, em Casas com renda.'],
  gas: ['O gás das casas com renda, escrito em cada mês.', 'Escreve-se na janela de cada mês, em Casas com renda.'],
  maintenance: ['Os orçamentos pagos das casas com renda e das casas à comissão, no mês em que foram pagos.', 'Vem dos orçamentos da Manutenção (pelo valor final da fatura).'],
  cleaning: ['A limpeza das casas com renda e das casas à comissão, escrita em cada mês.', 'Escreve-se na janela de cada mês, em Casas com renda e em Casas à comissão.'],
  extras: ['As despesas diversas das casas à comissão, escritas em cada mês.', 'Escrevem-se na janela de cada mês, em Casas à comissão.'],
};
// Os tipos que vêm de outras áreas abrem a página dessa área (só para quem tem acesso a ela).
const OTHER_PAGES = { fuel: ['frota', 'frota/combustivel'], fleet: ['frota', 'frota/historico'], insurance: ['conformidade', 'alojamentos/custos'] };

const monthsWord = n => plural(n, 'mês', 'meses');
const ymOf = (year, i) => `${year}-${String(i + 1).padStart(2, '0')}`;
// Parte de um total: "74%", "menos de 1%".
const shareText = s => (s > 0 && s < 0.005 ? 'menos de 1%' : `${Math.round(s * 100)}%`);
// "Luz, Água e Gás".
const listText = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} e ${a.at(-1)}` : a[0] || '');

// O período escolhido como fica no fim dos endereços: o mês (AAAA-MM) ou o ano (AAAA).
const periodKey = p => p.year || p.ym;
// "em dezembro de 2026", "de janeiro a dezembro de 2026".
const whenText = p => (p.period.year ? spanText(p.sel.map(m => m.ym)) || `em ${p.period.year}` : `em ${monthLabel(p.period.ym)}`);

// Página de um tipo de gasto no mês atual (a da frota ou a dos seguros para quem tem essa área; senão, o painel). É a da
// página inicial; as do painel e das páginas de cada tipo são as de typeHref, no período escolhido.
export const typePage = (key, hasArea) => (FINANCE_TYPES.includes(key) ? `#financas/gastos/${TYPE_SLUGS[key]}`
  : hasArea(OTHER_PAGES[key][0]) ? `#${OTHER_PAGES[key][1]}` : '#financas');

function typeHref(key, p, hasArea) {
  if (FINANCE_TYPES.includes(key)) return periodHref(`financas/gastos/${TYPE_SLUGS[key]}`, periodKey(p.period), p.data.today);
  const [area, page] = OTHER_PAGES[key];
  return hasArea(area) ? `#${page}` : null;
}

/* ---------- partes comuns ---------- */

// Colunas dos 12 meses do ano (uma só cor). Com um mês escolhido, esse mês fica realçado e os outros mais claros; cada
// coluna leva a esse mês. Os meses que ainda não contam (os que ainda não chegaram) ficam vazios. valueOf(ym): número ou null.
function monthColumns(year, valueOf, { sel = null, hrefOf }) {
  const vals = MONTHS.map((_, i) => valueOf(ymOf(year, i)));
  const max = Math.max(0, ...vals.filter(v => v !== null));
  if (!max) return html`<p class="fin-nochart">Ainda sem gastos em ${year}.</p>`;
  const top = niceMax(max);
  const peak = sel || ymOf(year, vals.indexOf(max));
  return html`<div class="mchart fin-chart${sel ? ' has-sel' : ''}" data-chart>
    <div class="mc-plot">
      <div class="mc-grid" aria-hidden="true"><span style="bottom:100%"><i>${eur0(top)}</i></span><span style="bottom:50%"><i>${eur0(top / 2)}</i></span><span style="bottom:0"><i>0 €</i></span></div>
      <div class="mc-cols">${vals.map((v, i) => {
        const ym = ymOf(year, i);
        if (v === null) return html`<span class="mc-col is-off" aria-hidden="true"></span>`;
        const h = v > 0 ? Math.max((v / top) * 100, 1.5) : 0;
        const tip = `${monthLabel(ym)}: ${eur(v)}`;
        return html`<a class="mc-col${ym === sel ? ' is-sel' : ''}" href="${hrefOf(ym)}" data-tip="${tip}" aria-label="${tip}"${ym === sel ? html` aria-current="true"` : ''}>
          ${ym === peak && v > 0 ? html`<span class="mc-val" style="bottom:calc(${h}% + 4px)">${eur0(v)}</span>` : ''}
          <span class="mc-bar" style="height:${h}%"></span></a>`;
      })}</div>
      <div class="mc-tip" role="status" hidden></div>
    </div>
    <div class="mc-x" aria-hidden="true">${MONTHS.map((m, i) => html`<span class="${ymOf(year, i) === sel ? 'is-sel' : ''}">${m.slice(0, 3)}</span>`)}</div>
  </div>`;
}

// Lista ordenada (o maior primeiro) com uma barra fina, numa só cor. items: [{ name, sub, total, href, action }].
function rankRows(items, { icons = false } = {}) {
  const max = Math.max(0, ...items.map(x => Math.abs(x.total)));
  return html`${items.map(x => {
    const inner = html`${icons ? html`<span class="ft-ico" aria-hidden="true">${icon(x.icon, 'ico sm')}</span>` : ''}
      <span class="ft-name">${x.name}${x.sub ? html`<small>${x.sub}</small>` : ''}</span>
      <b class="ft-val num">${x.signed ? signed(x.total) : eur(x.total)}</b>
      <span class="ft-bar${x.total < 0 ? ' is-neg' : ''}" aria-hidden="true"><i style="width:${max ? (Math.abs(x.total) / max) * 100 : 0}%"></i></span>`;
    return html`<li>${x.href
      ? html`<a class="fin-type${icons ? ' has-ico' : ''}" href="${x.href}"${x.action ? html` data-action="${x.action.name}" data-kind="${x.action.kind}" data-id="${x.action.id}"` : ''}>${inner}${icon('chevron-right', 'ico sm ft-go')}</a>`
      : html`<div class="fin-type is-static${icons ? ' has-ico' : ''}">${inner}</div>`}</li>`;
  })}`;
}

// Contratos e casas de uma lista ordenada: os primeiros à vista e os outros por baixo, ao abrir.
function rankList(items, opts, first = 12) {
  if (items.length <= first + 2) return html`<ol class="fin-types">${rankRows(items, opts)}</ol>`;
  return html`<ol class="fin-types">${rankRows(items.slice(0, first), opts)}</ol>
    <details class="fin-more"><summary>Ver ${plural(items.length - first, 'outro', 'outros')}</summary><ol class="fin-types">${rankRows(items.slice(first), opts)}</ol></details>`;
}

// Os contratos e as casas abrem-se na página das casas com renda ou das casas à comissão, no mesmo período.
const itemAction = (x, p) => ({
  href: periodHref(`financas/${x.kind}`, periodKey(p.period), p.data.today),
  action: { name: 'fin-goto', kind: x.kind, id: x.id },
});

/* ---------- painel ---------- */

// Faturação por preencher: os contratos (ou as casas) com pelo menos um mês sem ela.
function missingText(x, one, many) {
  if (!x.count) return `Sem ${many} neste período`;
  return x.missing ? `Por preencher em ${plural(x.missing, one, many)}` : `${plural(x.count, one, many)}, tudo preenchido`;
}

// Sobra de cada contrato com faturação (nos meses com faturação), da maior para a menor.
function leftItems(p) {
  const out = new Map();
  for (const r of p.sel.flatMap(m => m.rent)) {
    if (!r.filled) continue;
    const e = out.get(r.c.id) || { kind: 'rendas', id: r.c.id, name: r.name, houses: r.houses, cents: 0, months: 0 };
    e.cents += Math.round(r.left * 100);
    e.months++;
    out.set(r.c.id, e);
  }
  return [...out.values()].map(e => ({ ...e, total: e.cents / 100 })).sort((a, b) => b.total - a.total);
}

export function renderPainel(p, hasArea) {
  const { period, summary: s, data } = p;
  const year = data.year, today = data.today, key = periodKey(period);
  const when = whenText(p);
  const shown = s.types.filter(t => t.total > 0), zero = s.types.filter(t => !(t.total > 0));
  const left = leftItems(p);
  const typeItems = shown.map(t => ({ name: t.label, sub: `${t.from} · ${shareText(t.share)}`, total: t.total, icon: TYPE_ICONS[t.key], href: typeHref(t.key, p, hasArea) }));
  return html`<div class="page-head">
      <div><span class="pill">Finanças</span><h1>Painel</h1><p class="sub">Quanto se gasta em cada tipo de despesa e o que se fatura, num mês ou no ano.</p></div>
      ${periodBar('financas', period, today)}
    </div>
    <div class="kpis fin-pkpis">
      <div class="kpi hero"><span>Gastos</span><b class="num">${eur(s.total)}</b><small>Todos os tipos, ${when}</small></div>
      <a class="kpi kpi-link" href="${periodHref('financas/rendas', key, today)}"><span>Faturação das casas com renda</span>
        <b class="num">${s.rent.filled ? eur(s.rent.revenue) : '—'}</b><small>${missingText(s.rent, 'contrato', 'contratos')}</small></a>
      <a class="kpi kpi-link" href="${periodHref('financas/rendas', key, today)}"><span>Sobra das casas com renda</span>
        <b class="num${s.rent.filled && s.rent.left < 0 ? ' fin-neg' : ''}">${s.rent.filled ? eur(s.rent.left) : '—'}</b><small>${s.rent.filled ? 'Faturação menos os custos, nos meses com faturação' : 'Aparece quando se escrever a faturação'}</small></a>
      <a class="kpi kpi-link" href="${periodHref('financas/comissao', key, today)}"><span>Parte da HD Properties</span>
        <b class="num">${s.commission.filled ? eur(s.commission.hd) : '—'}</b><small>Casas à comissão · ${missingText(s.commission, 'casa', 'casas').toLowerCase()}</small></a>
    </div>
    <div class="dash-grid fin-dash">
      <section class="card"><div class="card-h"><h2>Gastos por tipo</h2><span class="meta">${eur(s.total)}</span></div>
        <div class="card-b">${shown.length ? html`<ol class="fin-types">${rankRows(typeItems, { icons: true })}</ol>` : html`<p class="fin-nochart">Sem gastos ${when}.</p>`}
          ${zero.length ? html`<p class="fin-zero">Sem valores ${when}: ${listText(zero.map(t => t.label))}.</p>` : ''}</div></section>
      <div class="stack">
        <section class="card"><div class="card-h"><h2>Gastos por mês em ${year}</h2><span class="meta">${period.year ? 'Toque num mês para o ver' : 'O mês escolhido a escuro'}</span></div>
          <div class="card-b">${monthColumns(year, ym => p.byMonth.get(ym)?.total ?? null, { sel: period.ym || null, hrefOf: ym => periodHref('financas', ym, today) })}</div></section>
        <section class="card"><div class="card-h"><h2>Sobra por contrato</h2><span class="meta">${left.length ? plural(left.length, 'contrato com faturação', 'contratos com faturação') : 'Casas com renda'}</span></div>
          <div class="card-b">${left.length
            ? rankList(left.map(x => ({ name: x.name, sub: [housesText(x), period.year ? monthsWord(x.months) : ''].filter(Boolean).join(' · '), total: x.total, signed: true, ...itemAction(x, p) })), {}, 8)
            : html`<p class="fin-nochart">Aparece quando se escrever a faturação ${when}. <a class="link" href="${periodHref('financas/rendas', key, today)}">Abrir as casas com renda</a></p>`}</div></section>
      </div>
    </div>
    <p class="big-note fin-note">Os gastos das casas são os das páginas Casas com renda e Casas à comissão. A frota conta o combustível e as outras despesas do Histórico; os seguros, os prémios pagos pela HD Properties no mês em que começa cada período.</p>
    <div class="fin-avisos"><a class="btn btn-ghost btn-sm" href="#financas/avisos">${icon('bell', 'ico sm')}Avisos por email (pagamento das rendas)</a></div>`;
}

/* ---------- página de um tipo de gasto ---------- */

export function renderCostType(p, type) {
  const { period, summary: s, data } = p;
  const year = data.year, today = data.today, key = periodKey(period);
  const t = s.types.find(x => x.key === type);
  const [about, where] = ABOUT[type];
  const when = whenText(p);
  const base = `financas/gastos/${TYPE_SLUGS[type]}`;
  const items = costItems(p.sel, type);
  const value = ym => (p.byMonth.has(ym) ? p.byMonth.get(ym).types[type] : null);
  const counted = [...p.byMonth.values()];
  const yearTotal = counted.reduce((a, m) => a + Math.round(m.types[type] * 100), 0) / 100;
  const third = period.year
    ? html`<div class="kpi"><span>Média por mês</span><b class="num">${eur(p.sel.length ? Math.round((t.total * 100) / p.sel.length) / 100 : 0)}</b><small>${monthsWord(p.sel.length)}</small></div>`
    : html`<div class="kpi"><span>Em ${year}</span><b class="num">${eur(yearTotal)}</b><small>${spanText(counted.map(m => m.ym))}</small></div>`;
  const rentOnly = ['rent', 'electricity', 'water', 'telecom', 'gas'].includes(type);
  const who = rentOnly ? 'Por contrato' : type === 'extras' ? 'Por casa' : 'Por contrato e casa';
  return html`<a class="back" href="${periodHref('financas', key, today)}">${icon('arrow-left', 'ico sm')}Painel</a>
    <div class="page-head" style="margin-top:12px">
      <div><span class="pill">Gastos</span><h1>${TYPE[type].label}</h1><p class="sub">${about}</p></div>
      ${periodBar(base, period, today)}
    </div>
    <div class="kpis fin-kpis">
      <div class="kpi hero"><span>${TYPE[type].label}</span><b class="num">${eur(t.total)}</b><small>${when[0].toUpperCase()}${when.slice(1)}</small></div>
      <div class="kpi"><span>Parte dos gastos</span><b class="num">${s.total ? shareText(t.share) : '—'}</b><small>De ${eur(s.total)} de todos os tipos</small></div>
      ${third}
    </div>
    <div class="stack">
      <section class="card"><div class="card-h"><h2>Por mês em ${year}</h2><span class="meta">${period.year ? 'Toque num mês para o ver' : 'O mês escolhido a escuro'}</span></div>
        <div class="card-b">${monthColumns(year, value, { sel: period.ym || null, hrefOf: ym => periodHref(base, ym, today) })}</div></section>
      <section class="card"><div class="card-h"><h2>${who}</h2><span class="meta">${items.length ? plural(items.length, rentOnly ? 'contrato' : 'linha', rentOnly ? 'contratos' : 'linhas') : ''}</span></div>
        <div class="card-b">${items.length
          ? rankList(items.map(x => ({
            name: x.name,
            sub: [x.kind === 'rendas' ? (housesText(x) || 'Contrato de renda') : 'Casa à comissão', period.year ? monthsWord(x.months) : ''].filter(Boolean).join(' · '),
            total: x.total, ...itemAction(x, p),
          })))
          : html`<p class="fin-nochart">Sem ${TYPE[type].label.toLowerCase()} ${when}.</p>`}</div></section>
    </div>
    <p class="big-note fin-note">${where} Toque num contrato ou numa casa para o abrir.</p>`;
}
