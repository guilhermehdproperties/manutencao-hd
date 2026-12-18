// Finanças (para quem tem esta área): o painel (#financas) com os gastos de todos os tipos e a página de cada tipo
// (#financas/gastos/luz), #financas/rendas e #financas/comissao, #financas/reservas (as reservas da Avantio:
// ./reservas-page.js) e #financas/avisos (lembrete do pagamento das rendas, a mesma página das outras áreas). O painel, os gastos e as casas mostram um mês ou o ano todo, com o período no fim do
// endereço (#financas/rendas/2026-11, #financas/rendas/2026; sem período, o mês atual). Os dados vêm de /api/financas;
// os botões têm o prefixo "fin-".
import { api, html, icon, toast, confirmDialog, busy, closeModal, openModal, modalHead, field, readForm, showFormError, plural, eur, norm, parseNum } from '../core.js';
import { addMonths, MONTHS } from '../dates.js';
import {
  isYm, isYear, monthLabel, yearMonths, periodText, overlaps, rentRows, commissionRows, rentYearRows, commissionYearRows, hdShare, rentCsv, commissionCsv,
  contractRent, seasonGroups, monthsText, COST_TYPES, financeMonths, financeSummary,
} from './regras.js';
import { renderRents, renderCommission, rentResults, commissionResults, rentMatches, commissionMatches, maintenanceBox, bookingsBox, pctText, renderSettings, yearList, signed, housesText } from './views.js';
import { renderPainel, renderCostType, TYPE_OF_SLUG } from './painel.js';
import { loadBookings, renderBookings, bookingActions, bookingsInput, initBookings } from './reservas-page.js';

// route: a página aberta; d e rows: os dados e as linhas das casas com renda ou à comissão (de um mês ou, com months, do
// ano); p: o painel; pending: o contrato ou a casa para abrir depois de mudar de página (vindo do painel).
const fin = { route: { name: 'financas' }, d: null, rows: [], months: null, q: '', settings: null, p: null, pending: null };
let show = async () => {};
let hasArea = () => false;

export const isFinance = name => name.startsWith('financas');

/* ---------- endereços, dados e páginas ---------- */

// O período no fim de um endereço: um mês (2026-11) ou um ano (2026). Sem período: o mês atual.
const PERIOD = '(20\\d{2}(?:-(?:0[1-9]|1[0-2]))?)';
const ROUTE_PAINEL = new RegExp(`^financas(?:/${PERIOD})?$`);
const ROUTE_CASAS = new RegExp(`^financas/(rendas|comissao)(?:/${PERIOD})?$`);
const ROUTE_GASTOS = new RegExp(`^financas/gastos/([a-z]+)(?:/${PERIOD})?$`);
const ROUTE_RESERVAS = new RegExp(`^financas/reservas(?:/${PERIOD})?$`);
const periodFrom = s => (isYear(s) ? { year: s } : isYm(s) ? { ym: s } : null);

export function parseFinanceRoute(h) {
  if (h === 'financas/avisos') return { name: 'financas-avisos', id: null };
  let m;
  if ((m = h.match(ROUTE_PAINEL))) return { name: 'financas', id: m[1] || null, period: periodFrom(m[1]) };
  if ((m = h.match(ROUTE_RESERVAS))) return { name: 'financas-reservas', id: m[1] || null, period: periodFrom(m[1]) };
  if ((m = h.match(ROUTE_CASAS))) return { name: m[1] === 'comissao' ? 'financas-comissao' : 'financas-rendas', id: m[2] || null, period: periodFrom(m[2]) };
  if ((m = h.match(ROUTE_GASTOS)) && TYPE_OF_SLUG[m[1]]) {
    return { name: 'financas-gastos', id: m[2] ? `${m[1]}/${m[2]}` : m[1], type: TYPE_OF_SLUG[m[1]], period: periodFrom(m[2]) };
  }
  // Outro endereço das Finanças (por exemplo, um tipo de gasto que não existe): o painel.
  return h === 'financas' || h.startsWith('financas/') ? { name: 'financas', id: null, period: null } : null;
}

const kind = r => (r.name === 'financas-comissao' ? 'comissao' : 'rendas');
const isHouses = r => r.name === 'financas-rendas' || r.name === 'financas-comissao';

// Painel e gastos: o ano todo vem do servidor e as contas de cada mês fazem-se aqui. Contam os meses do ano até ao atual
// (e o mês escolhido, se for depois). sel: os meses do período escolhido (o mês ou todos os do ano).
async function painelData(period) {
  const want = period?.year || period?.ym?.slice(0, 4);
  const data = await api(`/financas/painel${want ? `?ano=${want}` : ''}`);
  const per = period || { ym: data.today.slice(0, 7) };
  const yms = yearMonths(data.year, data.today);
  if (per.ym && !yms.includes(per.ym)) { yms.push(per.ym); yms.sort(); }
  const list = financeMonths(data, yms);
  const byMonth = new Map(list.map(m => [m.ym, m]));
  const sel = per.year ? list : [byMonth.get(per.ym)];
  return { data, period: per, list, byMonth, sel, summary: financeSummary(sel) };
}

export async function loadFinance(r) {
  if (r.name === 'financas-avisos') { fin.route = r; fin.settings = await api('/financas/definicoes'); return; }
  if (r.name === 'financas-reservas') { const same = fin.route.name === r.name; fin.route = r; await loadBookings(r, same); return; }
  if (!isHouses(r)) { fin.route = r; fin.p = await painelData(r.period); return; }
  // A pesquisa fica ao mudar de mês ou de ano, mas não ao mudar de página.
  if (r.name !== fin.route.name) fin.q = '';
  fin.route = r;
  const p = r.period;
  fin.d = await api(`/financas/${kind(r)}${p?.year ? `?ano=${p.year}` : p?.ym ? `?mes=${p.ym}` : ''}`);
  if (fin.d.year) {
    fin.months = yearMonths(fin.d.year, fin.d.today);
    fin.rows = kind(r) === 'comissao' ? commissionYearRows(fin.d, fin.months) : rentYearRows(fin.d, fin.months);
  } else {
    fin.months = null;
    fin.rows = kind(r) === 'comissao' ? commissionRows(fin.d, fin.d.ym) : rentRows(fin.d, fin.d.ym);
  }
}

export function drawFinance(r) {
  if (r.name === 'financas-avisos') return renderSettings(fin.settings);
  if (r.name === 'financas-reservas') return renderBookings();
  if (r.name === 'financas') return renderPainel(fin.p, hasArea);
  if (r.name === 'financas-gastos') return renderCostType(fin.p, r.type);
  return kind(r) === 'comissao' ? renderCommission(fin) : renderRents(fin);
}

const TYPE_LABEL = Object.fromEntries(COST_TYPES.map(([k, label]) => [k, label]));

export function financeTitle(r) {
  if (r.name === 'financas-avisos') return 'Avisos das Finanças';
  if (r.name === 'financas-reservas') return 'Reservas · Finanças';
  if (r.name === 'financas') return 'Painel das Finanças';
  if (r.name === 'financas-gastos') return `${TYPE_LABEL[r.type]} · Finanças`;
  return kind(r) === 'comissao' ? 'Casas à comissão' : 'Casas com renda';
}

// Depois de abrir uma página: se se veio do painel (ou da página de um gasto) a tocar num contrato ou numa casa, abre o
// mês (ou, no ano, a janela do ano) desse contrato ou dessa casa.
export function financeAfterShow() {
  const p = fin.pending;
  fin.pending = null;
  if (!p || location.hash !== p.hash || !isHouses(fin.route) || kind(fin.route) !== p.kind) return;
  if (p.kind === 'rendas') {
    const r = fin.rows.find(x => x.c.id === p.id);
    if (r) { if (fin.months) rentYear(p.id); else rentForm(r); }
  } else {
    const r = fin.rows.find(x => x.id === p.id);
    if (r) { if (fin.months) comYear(p.id); else commissionForm(r); }
  }
}

/* ---------- pesquisa (só se volta a desenhar a lista, para o teclado não fechar no telemóvel) ---------- */

export function financeInput(e) {
  if (bookingsInput(e)) return true;
  if (e.target.id !== 'finSearch') return false;
  fin.q = e.target.value;
  const box = document.getElementById('finResults');
  const total = fin.months?.length;
  if (box) box.innerHTML = String(kind(fin.route) === 'comissao' ? commissionResults(fin.rows, fin.q, total) : rentResults(fin.rows, fin.q, total));
  return true;
}

function download(text, name) {
  const href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/* ---------- campos ---------- */

// Valor para escrever num campo: "1000", "85,30".
const numText = n => (n === null || n === undefined ? '' : Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','));
const moneyField = (label, name, value, opts = {}) => field(label, name, { value: numText(value), attrs: 'inputmode="decimal" autocomplete="off"', placeholder: '0,00', ...opts });
// Com back (um mês aberto a partir da janela do ano), "Voltar ao ano" no lugar de "Cancelar".
const footer = (id, label, extra = '', back = false) => html`<div class="modal-f">
  ${extra}
  ${back ? html`<button class="btn btn-ghost" type="button" id="finBack">${icon('arrow-left', 'ico sm')}Voltar ao ano</button>` : html`<button class="btn btn-ghost" type="button" data-close>Cancelar</button>`}
  <button class="btn btn-primary" type="button" id="${id}">${icon('check', 'ico sm')}${label}</button>
</div>`;

// Meses para escolher (de janeiro de dois anos atrás até dezembro daqui a três anos, e os que já estiverem escolhidos).
function monthOptions(today, keep = []) {
  const y = Number(today.slice(0, 4));
  const first = [`${y - 2}-01`, ...keep.filter(Boolean)].sort()[0];
  const last = [`${y + 3}-12`, ...keep.filter(Boolean)].sort().at(-1);
  const out = [];
  for (let ym = first; ym <= last; ym = addMonths(ym, 1)) out.push([ym, monthLabel(ym)]);
  return out;
}

function periodFields(x, today) {
  const opts = monthOptions(today, [x?.from_ym, x?.to_ym]);
  return html`${field('Primeiro mês', 'from_ym', { options: opts, value: x?.from_ym || today.slice(0, 7) })}
    ${field('Último mês', 'to_ym', { options: [['', 'Continua (sem último mês)'], ...opts], value: x?.to_ym || '', hint: 'Quando terminar, escolha aqui o último mês.' })}`;
}

const NUMS = ['revenue', 'rent', 'electricity', 'water', 'telecom', 'gas', 'cleaning', 'percent'];

// Linha seguinte da lista que está à vista (para preencher um mês atrás do outro).
function nextRow(idOf, matches, currentId) {
  const list = fin.rows.filter(r => matches(r, fin.q));
  const i = list.findIndex(r => idOf(r) === currentId);
  return i >= 0 ? list[i + 1] || null : null;
}

// No ano: o mês seguinte do mesmo contrato ou da mesma casa (dos meses que contam).
function nextMonth(yearRow, ym) {
  const list = yearRow?.monthRows || [];
  return list[list.findIndex(x => x.ym === ym) + 1] || null;
}

// Depois de guardar: volta a pedir os dados (do mês ou do ano) e, se for o caso, abre a linha seguinte ou volta ao ano.
async function afterSave(then) {
  await show({ keepScroll: true });
  then?.();
}

/* ---------- casas com renda: um mês de um contrato ---------- */

// ctx.year: aberta a partir da janela do ano (o botão "seguinte" abre o mês seguinte do mesmo contrato e, ao guardar ou ao
// voltar, aparece outra vez a janela do ano).
function rentForm(r, ctx = {}) {
  const d = fin.d, c = r.c, ym = r.ym, inYear = Boolean(ctx.year);
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  const next = inYear ? nextMonth(fin.rows.find(x => x.c.id === c.id), ym) : nextRow(x => x.c.id, rentMatches, c.id);
  const base = contractRent(c, ym);
  const rentHint = base.rent === null ? 'Este contrato não tem renda indicada para este mês: escreva-a aqui.'
    : `${base.seasonal ? `Renda de ${MONTHS[Number(ym.slice(5, 7)) - 1]} (época)` : 'Renda de todos os meses'}: ${eur(base.rent)}. Só mude se este mês for diferente.`;
  const m = openModal(html`${modalHead(`${c.name} · ${monthLabel(ym)}`, r.houses.length > 1 ? `${plural(r.houses.length, 'casa', 'casas')}: ${r.houses.map(h => h.name).join(', ')}` : r.houses[0]?.name !== c.name ? r.houses[0]?.name : periodText(c))}
    <form class="modal-b" id="finRentForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${r.bookings ? bookingsBox(r.bookings, ym, r.houses.length > 1) : moneyField('Faturação (€)', 'revenue', r.row?.revenue, { full: true, hint: 'O que as casas deste contrato faturaram neste mês.' })}
        ${moneyField('Renda (€)', 'rent', r.rent, { full: true, hint: rentHint })}
        ${moneyField('Luz (€)', 'electricity', r.row?.electricity)}
        ${moneyField('Água (€)', 'water', r.row?.water)}
        ${moneyField('Telecomunicações (€)', 'telecom', r.row?.telecom)}
        ${moneyField('Gás (€)', 'gas', r.row?.gas)}
        ${moneyField('Limpeza (€)', 'cleaning', r.row?.cleaning)}
        ${maintenanceBox(r.quotes, r.maintenance, names, r.houses.length > 1)}
      </div>
      ${field('Notas (opcional)', 'notes', { type: 'textarea', value: r.row?.notes || '', attrs: 'maxlength="1000"' })}
      <p class="fin-sum" id="finSum" aria-live="polite"></p>
    </form>
    ${footer('finSave', 'Guardar', html`<button class="btn btn-ghost left" type="button" id="finContract">${icon('pencil', 'ico sm')}Alterar contrato</button>
      ${next ? html`<button class="btn btn-ghost" type="button" id="finSaveNext">${inYear ? 'Guardar e abrir o mês seguinte' : 'Guardar e abrir o seguinte'}</button>` : ''}`, inYear)}`, { submit: () => save(), wide: true });
  const form = m.querySelector('#finRentForm');
  // Quanto sobra, à medida que se escreve (com reservas, a faturação e as comissões das plataformas vêm delas).
  const sum = () => {
    const v = k => { const n = parseNum(form.elements[k]?.value ?? ''); return Number.isNaN(n) ? 0 : n || 0; };
    const costs = Math.round(['rent', 'electricity', 'water', 'telecom', 'gas', 'cleaning'].reduce((a, k) => a + v(k) * 100, 0)
      + r.maintenance * 100 + (r.bookings ? r.bookings.fees * 100 : 0)) / 100;
    const left = Math.round(((r.bookings ? r.bookings.revenue : v('revenue')) - costs) * 100) / 100;
    m.querySelector('#finSum').innerHTML = String(html`Custos: <b>${eur(costs)}</b> · Sobra: <b class="${left < 0 ? 'fin-neg' : ''}">${eur(left)}</b>`);
  };
  form.addEventListener('input', sum);
  sum();
  m.querySelector('#finContract').addEventListener('click', () => contractForm(c));
  m.querySelector('#finBack')?.addEventListener('click', () => rentYear(c.id));
  async function save(openNext = false) {
    const btn = m.querySelector(openNext ? '#finSaveNext' : '#finSave');
    try {
      const body = readForm(form, NUMS);
      // Com reservas, a faturação não está na janela: fica a que tinha sido escrita à mão (não conta enquanto houver reservas).
      if (r.bookings) body.revenue = r.row?.revenue ?? null;
      await busy(btn, async () => {
        const res = await api(`/financas/rendas/${c.id}/${ym}`, { method: 'PUT', body });
        closeModal();
        toast(res.cleared ? `${c.name}: ${monthLabel(ym)} ficou sem valores.` : `${c.name}: ${monthLabel(ym)} guardado.`);
        await afterSave(() => {
          if (inYear) {
            const y = fin.rows.find(x => x.c.id === c.id);
            const n = openNext && next ? y?.monthRows.find(x => x.ym === next.ym) : null;
            if (n) rentForm(n, ctx); else if (y) rentYear(c.id);
          } else if (openNext && next) {
            const n = fin.rows.find(x => x.c.id === next.c.id);
            if (n) rentForm(n);
          }
        });
      });
    } catch (err) { showFormError(err.message); }
  }
  m.querySelector('#finSave').addEventListener('click', () => save());
  m.querySelector('#finSaveNext')?.addEventListener('click', () => save(true));
}

/* ---------- casas com renda: o ano de um contrato ---------- */

// Um mês por linha (os meses em que o contrato conta), com a faturação, os custos e a sobra; cada linha abre esse mês.
function rentYear(cid) {
  const r = fin.rows.find(x => x.c.id === cid);
  if (!r?.monthRows) return;
  const c = r.c;
  const rows = r.monthRows.map(x => ({ ym: x.ym, filled: x.filled, cols: [x.filled ? eur(x.revenue) : null, eur(x.costs), x.filled ? signed(x.left) : null] }));
  const total = [r.filled ? eur(r.revenue) : '—', eur(r.costs), r.filled ? signed(r.left) : '—'];
  const sub = [housesText(r), periodText(c)].filter(Boolean).join(' · ');
  const m = openModal(html`${modalHead(`${c.name} · ${fin.d.year}`, sub)}
    <div class="modal-b">
      ${yearList(rows, ['Faturação', 'Custos', 'Sobra'], total)}
      <p class="fin-yhint">${r.complete ? 'Toque num mês para ver ou mudar os valores.' : `Falta a faturação em ${plural(r.months - r.filledMonths, 'mês', 'meses')}: toque num mês para o preencher.`} A sobra do total só conta os meses com faturação.</p>
    </div>
    <div class="modal-f">
      <button class="btn btn-ghost left" type="button" id="finContract">${icon('pencil', 'ico sm')}Alterar contrato</button>
      <button class="btn btn-primary" type="button" data-close>Fechar</button>
    </div>`, { wide: true, focus: false });
  m.querySelector('.fin-ylist').addEventListener('click', e => {
    const b = e.target.closest('[data-ym]');
    const x = b && r.monthRows.find(y => y.ym === b.dataset.ym);
    if (x) rentForm(x, { year: true });
  });
  m.querySelector('#finContract').addEventListener('click', () => contractForm(c));
}

/* ---------- casas com renda: contrato ---------- */

// Meses de época: um campo por mês (vazio: a renda de todos os meses).
const SEASON = MONTHS.map((name, i) => [i + 1, name[0].toUpperCase() + name.slice(1, 3)]);

// "1250,40 €" ou "2044,80 € (de junho a setembro: 3650,40 €)".
const rentText = x => {
  const g = seasonGroups(x.season);
  const base = x.rent === null ? 'por indicar' : eur(x.rent);
  return g.length ? `${base} (${g.map(y => `${monthsText(y.months)}: ${eur(y.value)}`).join('; ')})` : base;
};

function contractForm(c = null) {
  const d = fin.d, today = d.today;
  const rents = c?.rents || [];
  const last = rents.at(-1) || null;
  // A renda nova conta a partir do mês atual (ou do mês da última mudança, se for depois).
  const fromDefault = last && last.from_ym > today.slice(0, 7) ? last.from_ym : today.slice(0, 7);
  const seasonOpen = Boolean(seasonGroups(last?.season).length);
  const picked = new Set(c?.house_ids || []);
  const takenBy = new Map(d.contracts.filter(x => x.id !== c?.id).flatMap(x => x.house_ids.map(h => [h, x.name])));
  // As casas à comissão podem passar para um contrato, mas só nos meses em que não estão à comissão (vê-se ao guardar).
  const atCommission = new Map(d.commission.map(x => [x.house_id, x]));
  // Casas arquivadas só aparecem se já estiverem neste contrato.
  const houses = d.houses.filter(h => h.active || picked.has(h.id));
  const m = openModal(html`${modalHead(c ? 'Alterar contrato de renda' : 'Novo contrato de renda', c ? c.name : 'Uma casa ou um conjunto de casas com uma só renda (por exemplo, um prédio inteiro).')}
    <form class="modal-b" id="finContractForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Nome do contrato', 'name', { value: c?.name || '', full: true, attrs: 'required maxlength="80" autocomplete="off"', placeholder: 'Ex.: nome do prédio ou da casa', hint: 'Para uma só casa, pode ser o nome da casa.' })}
        ${moneyField('Renda de cada mês (€)', 'rent', last?.rent, { full: true, hint: 'A renda que se paga todos os meses.' })}
      </div>
      <details class="fin-seasonbox"${seasonOpen ? ' open' : ''}>
        <summary>Meses com outra renda (época)</summary>
        <p class="hint">Só para os contratos em que a renda muda conforme a época. Repete-se todos os anos; nos meses vazios conta a renda de cima.</p>
        <div class="fin-season">${SEASON.map(([m, label]) => moneyField(label, `season_${m}`, last?.season?.[m] ?? null, { placeholder: '' }))}</div>
      </details>
      ${last ? html`<div class="form-grid">
        ${field('A renda nova conta a partir de', 'rent_from', { options: monthOptions(today, [fromDefault, ...rents.map(x => x.from_ym)]), value: fromDefault, full: true, hint: 'Só conta se mudar a renda (por exemplo, na atualização anual). Os meses antes deste ficam com a renda que tinham.' })}
      </div>` : ''}
      ${rents.length > 1 ? html`<div class="fin-auto"><span class="fin-label">Mudanças da renda</span>
        <ul>${rents.map(x => html`<li><span>Desde ${monthLabel(x.from_ym)}</span><b>${rentText(x)}</b></li>`)}</ul></div>` : ''}
      <div class="form-grid">
        ${periodFields(c, today)}
      </div>
      <div class="rh-pickhead"><span class="rh-picklabel">Casas do contrato</span><span class="rh-picklabel" id="finPicked"></span></div>
      <label class="search fin-picksearch">${icon('search')}<input type="search" id="finPickSearch" placeholder="Procurar casa" aria-label="Procurar casa" autocomplete="off"></label>
      <div class="rh-picks fin-picks" id="finPicks">${houses.map(h => {
        const why = takenBy.has(h.id) ? `No contrato «${takenBy.get(h.id)}»` : '';
        const note = why || (atCommission.has(h.id) ? `À comissão ${periodText(atCommission.get(h.id))}` : '') || (h.active ? '' : 'Casa arquivada');
        return html`<label class="rh-pick${why ? ' is-off' : ''}" data-name="${norm(h.name)}"><input type="checkbox" name="house" value="${h.id}"${picked.has(h.id) ? ' checked' : ''}${why ? ' disabled' : ''}>
          <span><b>${h.name}</b>${note ? html`<small>${note}</small>` : ''}</span></label>`;
      })}</div>
      ${field('Notas (opcional)', 'notes', { type: 'textarea', value: c?.notes || '', attrs: 'maxlength="1000"' })}
    </form>
    ${footer('finContractSave', c ? 'Guardar' : 'Criar contrato', c ? html`<button class="btn btn-ghost left fin-danger" type="button" id="finContractDel">${icon('trash', 'ico sm')}Apagar</button>` : '')}`, { submit: () => save(), wide: true });
  const form = m.querySelector('#finContractForm');
  const count = () => { m.querySelector('#finPicked').textContent = plural(form.querySelectorAll('[name=house]:checked').length, 'casa escolhida', 'casas escolhidas'); };
  form.addEventListener('change', e => { if (e.target.name === 'house') count(); });
  count();
  m.querySelector('#finPickSearch').addEventListener('input', e => {
    const q = norm(e.target.value.trim());
    form.querySelectorAll('.fin-picks label').forEach(l => { l.hidden = Boolean(q) && !l.dataset.name.includes(q) && !l.querySelector('input').checked; });
  });
  const btn = m.querySelector('#finContractSave');
  async function save() {
    try {
      const body = readForm(form, ['rent', ...SEASON.map(([m]) => `season_${m}`)]);
      body.season = {};
      for (const [m, label] of SEASON) {
        if (body[`season_${m}`] !== null && body[`season_${m}`] !== undefined) body.season[m] = body[`season_${m}`];
        delete body[`season_${m}`];
        if (body.season[m] < 0) throw new Error(`Valor inválido em ${label}.`);
      }
      delete body.house;
      body.house_ids = [...form.querySelectorAll('[name=house]:checked')].map(i => Number(i.value));
      if (!body.name) throw new Error('Escreva o nome do contrato.');
      if (!body.house_ids.length) throw new Error('Escolha pelo menos uma casa.');
      const clash = d.commission.find(x => body.house_ids.includes(x.house_id) && overlaps(x, { from_ym: body.from_ym, to_ym: body.to_ym || null }));
      if (clash) throw new Error(`«${d.houses.find(h => h.id === clash.house_id)?.name}» está nas casas à comissão nesses meses. Uma casa não pode estar à comissão e com renda no mesmo mês.`);
      await busy(btn, async () => {
        await api(c ? `/financas/contratos/${c.id}` : '/financas/contratos', { method: c ? 'PUT' : 'POST', body });
        closeModal();
        toast(c ? 'Contrato guardado.' : `Contrato «${body.name}» criado.`);
        await show({ keepScroll: true });
      });
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
  m.querySelector('#finContractDel')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: 'Apagar este contrato?', text: `«${c.name}» deixa de aparecer nas casas com renda. Só se apaga um contrato criado por engano: se já tiver valores guardados, escolha antes o último mês.` })) return;
    try { await api(`/financas/contratos/${c.id}`, { method: 'DELETE' }); toast('Contrato apagado.'); await show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  });
}

/* ---------- casas à comissão: um mês de uma casa ---------- */

const extraLine = (e = {}) => html`<div class="fin-extra">
  <input name="ex_description" type="text" value="${e.description || ''}" maxlength="120" placeholder="Descrição" aria-label="Descrição da despesa" autocomplete="off">
  <input name="ex_amount" type="text" value="${numText(e.amount)}" inputmode="decimal" placeholder="0,00" aria-label="Valor da despesa (€)" autocomplete="off">
  <button class="icon-btn" type="button" data-fin-remove aria-label="Tirar esta despesa">${icon('x')}</button>
</div>`;

// ctx.year: aberta a partir da janela do ano (como nas casas com renda).
function commissionForm(r, ctx = {}) {
  const d = fin.d, ym = r.ym, inYear = Boolean(ctx.year);
  const next = inYear ? nextMonth(fin.rows.find(x => x.id === r.id), ym) : nextRow(x => x.id, commissionMatches, r.id);
  const names = new Map(d.houses.map(h => [h.id, h.name]));
  const pctHint = r.h ? `A percentagem habitual desta casa é ${pctText(r.h.percent)}.` : '';
  const m = openModal(html`${modalHead(`${r.name} · ${monthLabel(ym)}`, r.h ? `Casa à comissão ${periodText(r.h)}` : '')}
    <form class="modal-b" id="finComForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${r.bookings ? '' : moneyField('Faturação (€)', 'revenue', r.revenue, { hint: 'O que a casa faturou neste mês.' })}
        ${field('Percentagem da HD Properties (%)', 'percent', { value: numText(r.percent), attrs: 'inputmode="decimal" autocomplete="off"', hint: pctHint, full: Boolean(r.bookings) })}
        ${r.bookings ? bookingsBox(r.bookings, ym, false) : ''}
        ${moneyField('Limpeza (€)', 'cleaning', r.cleaning, { full: true })}
        ${maintenanceBox(r.quotes, r.maintenance, names, false)}
      </div>
      <div class="field"><span class="fin-label">Despesas diversas</span>
        <div class="fin-extras" id="finExtras">${r.extras.map(e => extraLine(e))}</div>
        <button class="btn btn-ghost btn-sm fin-add" type="button" id="finExtraAdd">${icon('plus', 'ico sm')}Acrescentar despesa</button>
      </div>
      ${field('Notas (opcional)', 'notes', { type: 'textarea', value: r.row?.notes || '', attrs: 'maxlength="1000"' })}
      <p class="fin-sum" id="finSum" aria-live="polite"></p>
    </form>
    ${footer('finSave', 'Guardar', html`${r.h ? html`<button class="btn btn-ghost left" type="button" id="finComEdit">${icon('pencil', 'ico sm')}Alterar casa</button>` : ''}
      ${next ? html`<button class="btn btn-ghost" type="button" id="finSaveNext">${inYear ? 'Guardar e abrir o mês seguinte' : 'Guardar e abrir a seguinte'}</button>` : ''}`, inYear)}`, { submit: () => save(), wide: true });
  const form = m.querySelector('#finComForm'), box = m.querySelector('#finExtras');
  // Com reservas, a parte da HD Properties conta sobre a faturação menos as comissões das plataformas.
  const sum = () => {
    const v = k => { const n = parseNum(form.elements[k]?.value ?? ''); return Number.isNaN(n) ? 0 : n || 0; };
    const base = r.bookings ? Math.round((r.bookings.revenue - r.bookings.fees) * 100) / 100 : v('revenue');
    m.querySelector('#finSum').innerHTML = String(html`${r.bookings ? html`Faturação menos as comissões: <b>${eur(base)}</b> · ` : ''}Parte da HD Properties: <b>${eur(hdShare(base, v('percent')))}</b>`);
  };
  form.addEventListener('input', sum);
  sum();
  m.querySelector('#finExtraAdd').addEventListener('click', () => {
    box.insertAdjacentHTML('beforeend', String(extraLine()));
    box.lastElementChild.querySelector('input').focus();
  });
  box.addEventListener('click', e => { if (e.target.closest('[data-fin-remove]')) e.target.closest('.fin-extra').remove(); });
  m.querySelector('#finComEdit')?.addEventListener('click', () => commissionHouseForm(r.h));
  m.querySelector('#finBack')?.addEventListener('click', () => comYear(r.id));
  async function save(openNext = false) {
    const btn = m.querySelector(openNext ? '#finSaveNext' : '#finSave');
    try {
      const body = readForm(form, ['revenue', 'percent', 'cleaning']);
      if (r.bookings) body.revenue = r.row?.revenue ?? null; // a escrita à mão fica (não conta enquanto houver reservas)
      delete body.ex_description; delete body.ex_amount;
      body.extras = [...box.querySelectorAll('.fin-extra')].map((line, i) => {
        const description = line.querySelector('[name=ex_description]').value.trim();
        const amount = parseNum(line.querySelector('[name=ex_amount]').value);
        if (!description && amount === null) return null;
        if (Number.isNaN(amount)) throw new Error(`Valor inválido na despesa ${i + 1}.`);
        return { description, amount };
      }).filter(Boolean);
      await busy(btn, async () => {
        const res = await api(`/financas/comissao/${r.id}/${ym}`, { method: 'PUT', body });
        closeModal();
        toast(res.cleared ? `${r.name}: ${monthLabel(ym)} ficou sem valores.` : `${r.name}: ${monthLabel(ym)} guardado.`);
        await afterSave(() => {
          if (inYear) {
            const y = fin.rows.find(x => x.id === r.id);
            const n = openNext && next ? y?.monthRows.find(x => x.ym === next.ym) : null;
            if (n) commissionForm(n, ctx); else if (y) comYear(r.id);
          } else if (openNext && next) {
            const n = fin.rows.find(x => x.id === next.id);
            if (n) commissionForm(n);
          }
        });
      });
    } catch (err) { showFormError(err.message); }
  }
  m.querySelector('#finSave').addEventListener('click', () => save());
  m.querySelector('#finSaveNext')?.addEventListener('click', () => save(true));
}

/* ---------- casas à comissão: o ano de uma casa ---------- */

function comYear(id) {
  const r = fin.rows.find(x => x.id === id);
  if (!r?.monthRows) return;
  const rows = r.monthRows.map(x => ({ ym: x.ym, filled: x.filled, cols: [x.filled ? eur(x.revenue) : null, x.filled ? eur(x.hd) : null, eur(x.costs)] }));
  const total = [r.filled ? eur(r.revenue) : '—', r.filled ? eur(r.hd) : '—', eur(r.costs)];
  const pct = r.percentRange ? `${pctText(r.percentRange[0])} a ${pctText(r.percentRange[1])}` : pctText(r.percent);
  const m = openModal(html`${modalHead(`${r.name} · ${fin.d.year}`, `Casa à comissão · ${pct} para a HD Properties`)}
    <div class="modal-b">
      ${yearList(rows, ['Faturação', 'Parte da HD', 'Despesas'], total)}
      <p class="fin-yhint">${r.complete ? 'Toque num mês para ver ou mudar os valores.' : `Falta a faturação em ${plural(r.months - r.filledMonths, 'mês', 'meses')}: toque num mês para o preencher.`} As despesas são a limpeza, a manutenção e as despesas diversas.</p>
    </div>
    <div class="modal-f">
      ${r.h ? html`<button class="btn btn-ghost left" type="button" id="finComEdit">${icon('pencil', 'ico sm')}Alterar casa</button>` : ''}
      <button class="btn btn-primary" type="button" data-close>Fechar</button>
    </div>`, { wide: true, focus: false });
  m.querySelector('.fin-ylist').addEventListener('click', e => {
    const b = e.target.closest('[data-ym]');
    const x = b && r.monthRows.find(y => y.ym === b.dataset.ym);
    if (x) commissionForm(x, { year: true });
  });
  m.querySelector('#finComEdit')?.addEventListener('click', () => commissionHouseForm(r.h));
}

/* ---------- casas à comissão: acrescentar ou alterar uma casa ---------- */

function commissionHouseForm(h = null) {
  const d = fin.d, today = d.today;
  const name = h ? d.houses.find(x => x.id === h.house_id)?.name || 'Casa' : '';
  const listed = new Set(d.list.map(x => x.house_id));
  const rented = new Map(d.rented.map(x => [x.house_id, x]));
  // Primeiro as casas livres; as que têm contrato de renda vêm à parte (só podem estar à comissão nos meses fora do contrato).
  const free = d.houses.filter(x => x.active && !listed.has(x.id));
  const houseSelect = html`<div class="field full"><label for="f-house_id">Casa</label><select id="f-house_id" name="house_id">
    <option value="">Escolha a casa</option>
    ${free.filter(x => !rented.has(x.id)).map(x => html`<option value="${x.id}">${x.name}</option>`)}
    ${free.some(x => rented.has(x.id)) ? html`<optgroup label="Com contrato de renda (só nos meses fora do contrato)">${free.filter(x => rented.has(x.id)).map(x => html`<option value="${x.id}">${x.name} (contrato «${rented.get(x.id).name}»)</option>`)}</optgroup>` : ''}
  </select></div>`;
  const m = openModal(html`${modalHead(h ? `Alterar ${name}` : 'Acrescentar casa à comissão', h ? 'Percentagem e meses em que a casa está à comissão.' : 'A casa e a percentagem da HD Properties.')}
    <form class="modal-b" id="finComHouseForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${h ? '' : houseSelect}
        ${field('Percentagem da HD Properties (%)', 'percent', { value: numText(h?.percent), full: true, attrs: 'inputmode="decimal" autocomplete="off"', placeholder: 'Ex.: 25', hint: h ? 'Muda a percentagem dos meses ainda por preencher. Os meses já preenchidos ficam com a que tinham.' : '' })}
        ${periodFields(h, today)}
      </div>
      ${field('Notas (opcional)', 'notes', { type: 'textarea', value: h?.notes || '', attrs: 'maxlength="1000"' })}
    </form>
    ${footer('finComHouseSave', h ? 'Guardar' : 'Acrescentar', h ? html`<button class="btn btn-ghost left fin-danger" type="button" id="finComHouseDel">${icon('trash', 'ico sm')}Tirar da lista</button>` : '')}`, { submit: () => save() });
  const form = m.querySelector('#finComHouseForm');
  const btn = m.querySelector('#finComHouseSave');
  async function save() {
    try {
      const body = readForm(form, ['percent']);
      if (!h && !body.house_id) throw new Error('Escolha a casa.');
      if (body.percent === undefined || body.percent === null) throw new Error('Indique a percentagem da HD Properties.');
      await busy(btn, async () => {
        await api(h ? `/financas/comissao/${h.house_id}` : '/financas/comissao', { method: h ? 'PUT' : 'POST', body: { ...body, house_id: h ? undefined : Number(body.house_id) } });
        closeModal();
        toast(h ? 'Casa guardada.' : 'Casa acrescentada às casas à comissão.');
        await show({ keepScroll: true });
      });
    } catch (err) { showFormError(err.message); }
  }
  btn.addEventListener('click', save);
  m.querySelector('#finComHouseDel')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: 'Tirar esta casa da lista?', text: `${name} deixa de aparecer nas casas à comissão. Só se tira uma casa acrescentada por engano: se já tiver valores guardados, escolha antes o último mês.`, action: 'Tirar da lista' })) return;
    try { await api(`/financas/comissao/${h.house_id}`, { method: 'DELETE' }); toast('Casa tirada da lista.'); await show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  });
}

/* ---------- botões ---------- */

export const financeActions = {
  ...bookingActions,
  'fin-rent': el => { const r = fin.rows.find(x => x.c.id === Number(el.dataset.id)); if (r) rentForm(r); },
  'fin-com': el => { const r = fin.rows.find(x => x.id === Number(el.dataset.id)); if (r) commissionForm(r); },
  'fin-rent-year': el => rentYear(Number(el.dataset.id)),
  'fin-com-year': el => comYear(Number(el.dataset.id)),
  // Do painel ou da página de um gasto: abre a página das casas no mesmo período e, nela, o contrato ou a casa.
  'fin-goto': el => {
    const hash = el.getAttribute('href');
    fin.pending = { kind: el.dataset.kind, id: Number(el.dataset.id), hash };
    location.hash = hash;
  },
  'fin-contract-new': () => contractForm(),
  'fin-com-new': () => commissionHouseForm(),
  'fin-csv': () => {
    const com = kind(fin.route) === 'comissao', year = Boolean(fin.d.year);
    const list = fin.rows.filter(r => (com ? commissionMatches : rentMatches)(r, fin.q));
    const when = fin.d.year || fin.d.ym;
    if (com) download(commissionCsv(list, { year }), `casas-a-comissao-${when}.csv`);
    else download(rentCsv(list, { year }), `casas-com-renda-${when}.csv`);
  },
};

// opts.hasArea(area): se a pessoa tem uma área (o painel só leva à frota e aos seguros quem tem essas áreas).
export function initFinance(showFn, opts = {}) {
  show = showFn;
  initBookings(showFn);
  if (opts.hasArea) hasArea = opts.hasArea;
}
