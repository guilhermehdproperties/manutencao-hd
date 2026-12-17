// Frota: página Combustível (#frota/combustivel), secção do combustível na ficha de cada veículo e janela do cartão.
// Os totais saem das regras de ./consumo.js; as faturas carregam-se em ./fuel-import.js.
import { R, html, icon, api, plate, eur, vname, fmtDate, modalHead, openModal, closeModal, showFormError, busy, toast, field, readForm } from './core.js';
import { KINDS, MONTHS_SHORT, unitOf, fuelSummary, historyMoves, vehicleOf, cardLabel, cardNumber, consumption, lastKm } from './consumo.js';

const nf = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (n, unit) => `${nf.format(n)} ${unit}`;
const plural = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;
const wide = () => matchMedia('(min-width: 861px)').matches;

// Filtros da página: ano e carro ("v3") ou cartão sem carro ("c5"); quantos movimentos se mostram.
export const fuelUi = { year: null, who: '', shown: 40, allInvoices: false };

const moveIcon = m => m.kind === 'eletricidade' ? ['zap', 'ic-soon'] : m.kind === 'historico' ? ['history', 'ic-mute'] : ['fuel', 'ic-mute'];

/* ---------- página Combustível ---------- */

export function renderCombustivel(d, o) {
  const vehicles = o.vehicles;
  const cardsById = new Map(d.cards.map(c => [c.id, c]));
  const all = [...d.moves, ...historyMoves(d.history)];
  const s = fuelSummary({ moves: all, cards: d.cards, vehicles });
  const who = fuelUi.who;
  const mine = m => !who || (who[0] === 'v' ? vehicleOf(m, cardsById) === Number(who.slice(1)) : vehicleOf(m, cardsById) === null && m.card_id === Number(who.slice(1)));
  const list = all.filter(mine).sort((a, b) => `${b.date} ${b.time || ''}`.localeCompare(`${a.date} ${a.time || ''}`) || String(b.id).localeCompare(String(a.id)));
  const ev = all.filter(m => m.kind === 'eletricidade');
  const evTotal = ev.reduce((a, m) => a + m.total, 0);
  const monthsWith = s.months.filter(v => v > 0).length;
  const filtered = who ? fuelSummary({ moves: list, cards: d.cards, vehicles }) : s;
  const options = [
    ...s.cars.map(c => [`v${c.vehicle.id}`, `${c.vehicle.plate} · ${vname(c.vehicle)}`]),
    ...s.free.filter(f => f.card).map(f => [`c${f.card.id}`, `${cardLabel(f.card)} (cartão sem carro)`]),
  ];

  return html`
    <div class="page-head"><div><span class="pill">Despesas</span><h1>Combustível</h1>
      <p class="sub">${d.year} · ${eur(s.total)}${s.litres ? ` · ${qtyText(s.litres, 'L')}` : ''}${s.kwh ? ` · ${qtyText(s.kwh, 'kWh')}` : ''}${d.last_invoice ? ` · última fatura de ${fmtDate(d.last_invoice)}` : ''}</p></div>
      <div class="v-actions">
        ${all.length ? html`<a class="btn btn-ghost" href="/api/frota/fuel?year=${d.year}&format=csv">${icon('download', 'ico sm')}Exportar para Excel (CSV)</a>` : ''}
        <button class="btn btn-primary" type="button" data-action="f-fuel-import">${icon('upload', 'ico sm')}Carregar faturas</button>
      </div></div>
    ${!d.invoices_count && !all.length ? emptyFuel() : html`
    <div class="toolbar">
      <select class="inline" id="fuel-year" aria-label="Ano">${d.years.map(y => html`<option value="${y}"${y === d.year ? ' selected' : ''}>${y}</option>`)}</select>
      ${options.length ? html`<select class="inline" id="fuel-who" aria-label="Carro ou cartão"><option value="">Todos os carros e cartões</option>
        ${options.map(([k, l]) => html`<option value="${k}"${k === who ? ' selected' : ''}>${l}</option>`)}</select>` : ''}
    </div>
    <div class="kpis fuel-kpis">
      <div class="kpi hero"><span>Gasto em ${d.year}</span><b class="num">${eur(s.total)}</b><small>${plural(s.count, 'movimento', 'movimentos')}${s.manual ? ` e ${plural(s.manual, 'registo', 'registos')} do Histórico` : ''}</small></div>
      <div class="kpi"><span>Combustível</span><b class="num">${qtyText(s.fuelLitres, 'L')}</b><small>${s.avgPrice ? `${nf2.format(s.avgPrice)} € por litro, em média` : 'Sem abastecimentos'}</small></div>
      <div class="kpi"><span>Carregamentos elétricos</span><b class="num">${eur(evTotal)}</b><small>${s.kwh ? `${qtyText(s.kwh, 'kWh')} · ${nf2.format(evTotal / s.kwh)} € por kWh` : 'Sem carregamentos'}</small></div>
      <div class="kpi fuel-month"><span>Por mês</span><b class="num">${eur(monthsWith ? s.total / monthsWith : 0)}</b><small>Média dos meses com despesas</small></div>
    </div>
    <div class="grid-main">
      <div class="card"><div class="card-h"><h2>Por carro</h2><span class="meta">Do que gasta mais para o que gasta menos</span></div>
        ${s.cars.length || s.free.length ? (wide() ? carsTable(s) : carsCards(s)) : html`<p class="empty">Sem movimentos em ${d.year}.</p>`}
      </div>
      <div class="card"><div class="card-h"><h2>Por mês</h2><span class="meta">${who ? options.find(([k]) => k === who)?.[1] : 'Todos os carros e cartões'}</span></div>
        <div class="card-b">${monthBars(filtered.months, d.year === d.today.slice(0, 4) ? Number(d.today.slice(5, 7)) : 12)}</div></div>
    </div>
    <div class="section-title"><h2>Movimentos</h2><span class="meta">${list.length === all.length ? plural(list.length, 'movimento', 'movimentos') : `${nf.format(list.length)} de ${plural(all.length, 'movimento', 'movimentos')}`} · ${eur(filtered.total)}</span></div>
    <div class="card">${list.length ? html`<ol class="tl">${list.slice(0, fuelUi.shown).map(m => moveRow(m, cardsById, vehicles, !who))}</ol>
      ${list.length > fuelUi.shown ? html`<div class="card-b" style="padding-top:0"><button class="btn btn-ghost btn-sm" type="button" data-action="f-fuel-more">Mostrar mais ${Math.min(list.length - fuelUi.shown, 100)}</button></div>` : ''}`
      : html`<p class="empty">Sem movimentos com estes filtros.</p>`}</div>
    <div class="section-title"><h2>Cartões</h2><span class="meta">O carro de cada cartão decide de que carro é cada abastecimento</span></div>
    <div class="card">${d.cards.length ? html`<ul class="docs fuel-cards">${d.cards.map(c => cardRow(c, vehicles))}</ul>` : html`<p class="empty">Os cartões aparecem aqui ao carregar as faturas.</p>`}</div>
    <div class="section-title"><h2>Faturas carregadas</h2><span class="meta">${d.invoices.length ? `${plural(d.invoices.length, 'fatura', 'faturas')} de ${d.year} · ${eur(d.invoices.reduce((a, i) => a + Math.round(i.fuel_total * 100), 0) / 100)}` : d.year}</span></div>
    <div class="card">${d.invoices.length ? html`<ul class="docs">${(fuelUi.allInvoices ? d.invoices : d.invoices.slice(0, 6)).map(invoiceRow)}</ul>
      ${!fuelUi.allInvoices && d.invoices.length > 6 ? html`<div class="card-b" style="padding-top:0"><button class="btn btn-ghost btn-sm" type="button" data-action="f-fuel-invoices">Mostrar as ${d.invoices.length} faturas</button></div>` : ''}`
      : html`<p class="empty">Nenhuma fatura de ${d.year}.</p>`}</div>
    <p class="big-note fin-note">Os valores são os pagos (com IVA). Das faturas trazem-se o combustível, o AdBlue e os carregamentos elétricos; as taxas do cartão e os serviços de localização dos carros ficam de fora. O consumo médio é aproximado: usa os quilómetros escritos na bomba ao abastecer.</p>`}`;
}

const emptyFuel = () => html`<div class="empty-big">
  <span class="r-ico ic-soon" style="width:48px;height:48px;border-radius:14px;display:grid;place-items:center">${icon('fuel')}</span>
  <h2>Ainda não há combustível</h2>
  <p>Carregue as faturas dos cartões de combustível (os PDF da Radius). A aplicação lê cada abastecimento e junta-o ao carro do cartão.</p>
  <button class="btn btn-primary" type="button" data-action="f-fuel-import">${icon('upload')}Carregar faturas</button>
</div>`;

const consText = c => c ? `${nf1.format(c.per100)} L/100 km` : '—';
const perKmText = c => c ? `${nf2.format(c.perKm)} €` : '—';
const qtyOf = r => r.litres || !r.kwh ? qtyText(r.litres, 'L') : qtyText(r.kwh, 'kWh');
// "24 abastecimentos · 1112 L", "19 carregamentos · 918 kWh", "1 registo do Histórico" (ou mais de um destes).
const countText = r => [
  r.count ? `${!r.litres && r.kwh ? plural(r.count, 'carregamento', 'carregamentos') : plural(r.count, 'abastecimento', 'abastecimentos')} · ${qtyOf(r)}` : '',
  r.manual ? plural(r.manual, 'registo do Histórico', 'registos do Histórico') : '',
].filter(Boolean).join(' · ');

function carsTable(s) {
  return html`<div class="table-wrap" style="border-top:0"><table class="data fuel-table">
    <thead><tr><th scope="col">Carro</th><th scope="col">Abastecimentos</th><th scope="col">Quantidade</th><th scope="col" title="Litros aos 100 km e custo por km, aproximados">Consumo</th><th scope="col">Total</th></tr></thead>
    <tbody>${s.cars.map(c => html`<tr>
      <th scope="row"><a class="veh" href="#frota/veiculo-${c.vehicle.id}">${plate(c.vehicle.plate)}<span>${vname(c.vehicle)}</span></a>
        <small>${c.cards.length ? c.cards.map(cardNumber).join(', ') : 'Abastecimentos sem cartão do carro'}</small></th>
      <td>${nf.format(c.count)}${c.manual ? html`<small>+ ${c.manual} no Histórico</small>` : ''}</td><td>${qtyOf(c)}</td>
      <td>${consText(c.consumption)}${c.consumption ? html`<small>${perKmText(c.consumption)} por km</small>` : ''}</td><td><b>${eur(c.total)}</b></td></tr>`)}
    ${s.free.length ? html`<tr class="fuel-group"><th scope="rowgroup" colspan="5">Cartões sem carro</th></tr>` : ''}
    ${s.free.map(f => html`<tr>
      <th scope="row"><span class="fuel-free">${cardLabel(f.card)}</span><small>${f.card ? html`${cardNumber(f.card)} · <button class="link" type="button" data-action="f-fuel-card" data-id="${f.card.id}">Escolher o carro</button>` : 'Sem cartão'}</small></th>
      <td>${nf.format(f.count)}</td><td>${qtyOf(f)}</td><td>—</td><td><b>${eur(f.total)}</b></td></tr>`)}
    </tbody>
    <tfoot><tr><th scope="row">Total</th><td>${nf.format(s.count)}</td><td>${qtyText(s.litres, 'L')}${s.kwh ? html`<small>${qtyText(s.kwh, 'kWh')}</small>` : ''}</td><td></td><td>${eur(s.total)}</td></tr></tfoot>
  </table></div>`;
}

function carsCards(s) {
  return html`<div class="fuel-list">${s.cars.map(c => html`<div class="fuel-item">
      <a class="veh" href="#frota/veiculo-${c.vehicle.id}">${plate(c.vehicle.plate)}<span>${vname(c.vehicle)}</span></a>
      <span class="fin-lines"><span>${countText(c)}</span><b>${eur(c.total)}</b>
        ${c.consumption ? html`<span>Consumo médio (aprox.)</span><b>${consText(c.consumption)}</b>` : ''}</span>
    </div>`)}
    ${s.free.map(f => html`<div class="fuel-item">
      <span class="fuel-free">${cardLabel(f.card)} <span class="tag">sem carro</span></span>
      <span class="fin-lines"><span>${countText(f)}</span><b>${eur(f.total)}</b></span>
      ${f.card ? html`<button class="btn btn-ghost btn-sm" type="button" data-action="f-fuel-card" data-id="${f.card.id}">${icon('car', 'ico sm')}Escolher o carro</button>` : ''}
    </div>`)}</div>`;
}

// Barras dos 12 meses (até ao mês atual, no ano corrente).
function monthBars(months, upTo) {
  const max = Math.max(1, ...months);
  return html`<div class="bars fuel-bars">${months.slice(0, upTo).map((v, i) => html`<div class="bar-row" tabindex="0" title="${MONTHS_SHORT[i]}: ${eur(v)}">
    <span class="lab">${R.MONTHS[i]}</span>
    <span class="bar-track"><span class="bar" style="width:calc((100% - 92px) * ${(v / max).toFixed(3)})"></span><span class="val">${v ? eur(v) : '—'}</span></span>
  </div>`)}</div>`;
}

function moveRow(m, cardsById, vehicles, showWho) {
  const [ic, cls] = moveIcon(m);
  const card = cardsById.get(m.card_id);
  const vid = vehicleOf(m, cardsById);
  const v = vid ? vehicles.find(x => x.id === vid) : null;
  const unit = unitOf(m.kind);
  return html`<li>
    <span class="r-ico ${cls}">${icon(ic, 'ico sm')}</span>
    <div><div class="h-t">${m.kind === 'historico' ? m.product : `${m.product || KINDS[m.kind]}${m.qty ? ` · ${nf2.format(m.qty)} ${unit}` : ''}`}</div>
      <div class="h-s"><span class="num">${fmtDate(m.date)}${m.time ? ` ${m.time}` : ''}</span>
        ${showWho ? (v ? html`<a class="att" href="#frota/veiculo-${v.id}" style="color:var(--ink-2)">${v.plate}</a>` : html`<span>${cardLabel(card)}</span>`) : ''}
        ${m.place ? html`<span>${m.place}</span>` : ''}${m.km ? html`<span class="num">${nf.format(m.km)} km</span>` : ''}
        ${m.kind === 'historico' ? html`<span>registo do Histórico</span>` : ''}</div></div>
    <div class="h-v">${eur(m.total)}<small>${m.kind === 'historico' ? 'Histórico' : m.price ? `${nf2.format(m.price)} €/${unit} s/ IVA` : ''}</small></div>
  </li>`;
}

function cardRow(c, vehicles) {
  const v = c.vehicle_id ? vehicles.find(x => x.id === c.vehicle_id) : null;
  return html`<li>
    <span class="r-ico ${v ? 'ic-ok' : 'ic-warn'}" style="width:32px;height:32px;border-radius:9px;display:grid;place-items:center">${icon(v ? 'car' : 'alert', 'ico sm')}</span>
    <span class="d-n"><b>${cardLabel(c)}</b><small>${c.code}${c.uses ? ` · ${plural(c.uses, 'movimento', 'movimentos')}, o último a ${fmtDate(c.last_date)}` : ' · sem movimentos'}${c.notes ? ` · ${c.notes}` : ''}</small></span>
    <span class="fuel-car">${v ? html`${plate(v.plate)}` : html`<span class="st warn">Sem carro</span>`}</span>
    <button class="btn btn-ghost btn-sm" type="button" data-action="f-fuel-card" data-id="${c.id}">${icon('pencil', 'ico sm')}Alterar</button>
  </li>`;
}

function invoiceRow(i) {
  const other = i.total != null ? Math.round((i.total - i.fuel_total) * 100) / 100 : null;
  return html`<li>
    <span class="r-ico ic-mute" style="width:32px;height:32px;border-radius:9px;display:grid;place-items:center">${icon('file', 'ico sm')}</span>
    <span class="d-n"><b>Fatura ${i.number}</b><small>${fmtDate(i.date)} · ${plural(i.moves, 'movimento', 'movimentos')}${other ? ` · total da fatura ${eur(i.total)} (${eur(other)} de taxas e serviços, que não se trazem)` : ''}</small></span>
    <b class="num">${eur(i.fuel_total)}</b>
    <button class="btn btn-ghost btn-sm btn-icon" type="button" data-action="f-fuel-invoice-delete" data-id="${i.id}" data-number="${i.number}" aria-label="Apagar a fatura ${i.number}" title="Apagar a fatura">${icon('trash', 'ico sm')}</button>
  </li>`;
}

/* ---------- ficha do veículo ---------- */

// Combustível do carro: o ano corrente, o consumo dos últimos 12 meses e os últimos movimentos.
export function fuelSection(data) {
  const { fuel, today, vehicle: v } = data;
  const year = today.slice(0, 4);
  const hist = historyMoves(data.history.filter(h => h.category === 'combustivel'));
  const all = [...(fuel?.moves || []), ...hist];
  const cards = fuel?.cards || [];
  if (!all.length && !cards.length) return '';
  const yearMoves = all.filter(m => m.date.startsWith(year));
  const from = R.addDays(today, -365);
  const cons = consumption(all.filter(m => m.date >= from));
  const total = yearMoves.reduce((a, m) => a + Math.round(m.total * 100), 0) / 100;
  const litres = yearMoves.filter(m => m.kind !== 'eletricidade' && m.kind !== 'historico').reduce((a, m) => a + (m.qty || 0), 0);
  const kwh = yearMoves.filter(m => m.kind === 'eletricidade').reduce((a, m) => a + (m.qty || 0), 0);
  const last = lastKm(all);
  const recent = [...all].sort((a, b) => `${b.date} ${b.time || ''}`.localeCompare(`${a.date} ${a.time || ''}`)).slice(0, 5);
  const byId = new Map(cards.map(c => [c.id, c]));
  return html`<div class="card fuel-car-card">
    <div class="card-h"><h2>Combustível</h2><span class="meta">${cards.length ? cards.map(c => `Cartão ${cardNumber(c)}`).join(' · ') : 'Sem cartão de combustível'}</span></div>
    <div class="facts">
      <div class="fact"><span class="k">${icon('euro', 'ico sm')}Em ${year}</span><span class="v">${eur(total)}<small>${plural(yearMoves.length, 'movimento', 'movimentos')}${litres ? ` · ${qtyText(litres, 'L')}` : ''}${kwh ? ` · ${qtyText(kwh, 'kWh')}` : ''}</small></span></div>
      ${cons ? html`<div class="fact"><span class="k">${icon('gauge', 'ico sm')}Consumo médio</span><span class="v">${consText(cons)}<small>aprox., nos últimos 12 meses · ${perKmText(cons)} por km</small></span></div>` : ''}
      ${last ? html`<div class="fact"><span class="k">${icon('fuel', 'ico sm')}Km na bomba</span><span class="v">${nf.format(last.km)} km<small>a ${fmtDate(last.date)}${last.km > v.km ? ' · mais do que na ficha' : ''}</small></span></div>` : ''}
    </div>
    ${recent.length ? html`<ol class="tl">${recent.map(m => moveRow(m, byId, [], false))}</ol>` : ''}
    <div class="card-b" style="padding-top:0"><button class="btn btn-ghost btn-sm" type="button" data-action="f-fuel-of" data-id="${v.id}">${icon('fuel', 'ico sm')}Ver todo o combustível deste carro</button></div>
  </div>`;
}

/* ---------- janela do cartão ---------- */

export function openCardForm(card, vehicles, after) {
  const opts = [['', 'Sem carro (por exemplo, um cartão de uma pessoa)'], ...vehicles.map(v => [v.id, `${v.plate} · ${vname(v)}${v.status === 'ativo' || v.status === 'oficina' ? '' : ` (${R.STATUSES[v.status].toLowerCase()})`}`])];
  openModal(html`${modalHead(`Cartão ${cardLabel(card)}`, card.code)}
    <form class="modal-b" id="fuelCardForm" novalidate>
      <div class="form-grid">
        ${field('Carro', 'vehicle_id', { options: opts, value: card.vehicle_id ?? '', full: true, hint: 'Os abastecimentos com este cartão passam a contar para este carro (também os que já estão carregados).' })}
        ${field('Nome do cartão', 'name', { value: card.name ?? '', full: true, placeholder: card.code, hint: 'Opcional. Por exemplo, "Equipa de Faro".' })}
        ${field('Notas', 'notes', { type: 'textarea', value: card.notes ?? '', full: true })}
      </div>
      <p class="form-error" hidden></p>
    </form>
    <div class="modal-f"><button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="fuelCardForm">${icon('check', 'ico sm')}Guardar</button></div>`);
  document.getElementById('fuelCardForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = readForm(e.target);
    await busy(e.submitter, async () => {
      try {
        await api(`/fuel/cards/${card.id}`, { method: 'PUT', body: { vehicle_id: f.vehicle_id || null, name: f.name, notes: f.notes } });
        closeModal(); toast('Cartão guardado.'); after();
      } catch (err) { showFormError(err.message); }
    });
  });
}
