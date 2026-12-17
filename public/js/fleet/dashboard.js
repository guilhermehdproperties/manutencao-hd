// Painel e lista de veículos.
import { R, html, icon, plate, km, eur0, vname, fmtDate, longDate, statusOf, relText, dueText, ruleText, taskName, GROUPS, SEV, TYPE_ICON , fileUrl } from './core.js';
import { vehicleArt } from './art.js';

export const activeVehicle = v => v.status === 'ativo' || v.status === 'oficina';

// Prazos abertos de veículos em uso, com o estado calculado, do mais urgente para o menos urgente.
export function rankDeadlines(deadlines, vehicles, today) {
  const byId = new Map(vehicles.map(v => [v.id, v]));
  return deadlines
    .filter(d => activeVehicle(byId.get(d.vehicle_id) || {}))
    .map(d => ({ d, v: byId.get(d.vehicle_id), s: statusOf(d, byId.get(d.vehicle_id).km, today) }))
    .sort((a, b) => SEV.indexOf(a.s.key) - SEV.indexOf(b.s.key) || Math.min(a.s.left, a.s.kmLeft / 50) - Math.min(b.s.left, b.s.kmLeft / 50));
}

export function vehiclePill(list) {
  if (!list.length) return html`<span class="st mute">${icon('calendar')}Sem prazos</span>`;
  const n = list.filter(x => x.s.key === 'crit').length;
  const w = list[0].s.key;
  if (w === 'crit') return html`<span class="st crit">${icon('alert')}${n} ${n > 1 ? 'vencidos' : 'vencido'}</span>`;
  if (w === 'warn') return html`<span class="st warn">${icon('clock')}Esta semana</span>`;
  if (w === 'soon') return html`<span class="st soon">${icon('cal-clock')}Em breve</span>`;
  return html`<span class="st ok">${icon('check')}Em dia</span>`;
}

export const coverOf = (v, opts) => v.cover_file_id
  ? html`<img src="${fileUrl(v.cover_file_id)}" alt="Fotografia do ${vname(v)}" loading="lazy">`
  : vehicleArt(v, opts);

export function vehicleCard(v, ranked) {
  const mine = ranked.filter(x => x.v.id === v.id);
  const tag = v.status !== 'ativo' ? html`<span class="ph-tag">${icon(v.status === 'oficina' ? 'wrench' : 'x', 'ico sm')}${R.STATUSES[v.status]}</span>` : '';
  return html`<a class="vcard" href="#frota/veiculo-${v.id}" aria-label="${vname(v)}, ${v.plate}">
    <div class="ph">${coverOf(v)}${tag}</div>
    <div class="vb">
      <div class="vt"><span>${vname(v)}</span></div>
      <div class="vs">${plate(v.plate)}${v.fuel ? html`<span>${v.fuel}</span>` : ''}</div>
      ${v.team || v.base ? html`<div class="vs">${icon('pin', 'ico sm')}<span>${[v.team, v.base].filter(Boolean).join(' · ')}</span></div>` : ''}
      <div class="vf"><span class="km">${km(v.km)}</span>${activeVehicle(v) ? vehiclePill(mine) : ''}</div>
    </div>
  </a>`;
}

export function agendaRow({ d, v, s }) {
  return html`<div class="row">
    <span class="r-ico ic-${s.key}">${icon(TYPE_ICON[d.type])}</span>
    <div class="r-main">
      <div class="r-t">${taskName(d)}</div>
      <div class="r-s"><a class="veh" href="#frota/veiculo-${v.id}">${plate(v.plate)}<span>${vname(v)}</span></a><span>${ruleText(d, v)}</span></div>
    </div>
    <div class="r-due"><b class="num">${dueText(d, s)}</b><span>${relText(d, s)}</span></div>
    <div class="r-act"><button class="btn btn-ghost btn-sm" data-action="f-done" data-id="${d.id}">${icon('check', 'ico sm')}Marcar feito</button></div>
  </div>`;
}

export function agendaGroups(ranked, keys) {
  return keys.map(k => {
    const items = ranked.filter(x => x.s.key === k);
    if (!items.length) return '';
    return html`<div class="group-h s-${k}">${icon(GROUPS[k].icon, 'ico sm')}${GROUPS[k].label}<span class="n">${items.length}</span></div>${items.map(agendaRow)}`;
  });
}

// Frota vazia. Enquanto os dados não forem trazidos da antiga aplicação (waiting), não se convida a criar veículos.
const emptyFleet = (waiting = false) => waiting ? html`<div class="empty-big">
  <span class="r-ico ic-soon" style="width:48px;height:48px;border-radius:14px;display:grid;place-items:center">${icon('download')}</span>
  <h2>Os veículos ainda estão na antiga aplicação</h2>
  <p>Traga-os no painel da frota, com o botão "Trazer os dados da frota". Vêm com os prazos, o histórico, as fotografias e os documentos.</p>
  <a class="btn btn-primary" href="#frota">${icon('arrow-right')}Ir para o painel</a>
</div>` : html`<div class="empty-big">
  <span class="r-ico ic-soon" style="width:48px;height:48px;border-radius:14px;display:grid;place-items:center">${icon('car')}</span>
  <h2>Ainda não há veículos</h2>
  <p>Comece por adicionar um veículo. A IPO e o IUC são calculados a partir da data da 1.ª matrícula, e os lembretes por email ficam logo agendados.</p>
  <button class="btn btn-primary" data-action="f-new-vehicle">${icon('plus')}Adicionar o primeiro veículo</button>
</div>`;

let tileFilter = null;
export function setTileFilter(k) { tileFilter = tileFilter === k ? null : k; }

export function renderPainel(o, waiting = false) {
  const ranked = rankDeadlines(o.deadlines, o.vehicles, o.today);
  const count = k => ranked.filter(x => x.s.key === k).length;
  const attention = count('crit') + count('warn');
  const inUse = o.vehicles.filter(activeVehicle);
  const inShop = o.vehicles.filter(v => v.status === 'oficina').length;
  const st = o.emails.settings;
  const keys = tileFilter ? [tileFilter] : ['crit', 'warn', 'soon'];
  const rows = agendaGroups(ranked, keys);
  const totalCost = o.costs.byCategory.reduce((a, c) => a + c.total, 0);
  const maxCost = Math.max(1, ...o.costs.byCategory.map(c => c.total));
  const days = st.days_before.map(n => n === 0 ? 'no dia' : `${n} ${n === 1 ? 'dia' : 'dias'}`).join(' e ');

  return html`
    <div class="page-head"><div>
      <span class="pill">${longDate(o.today)}</span>
      <h1>Painel da frota.<span class="hl">${attention ? `${attention} ${attention === 1 ? 'prazo precisa' : 'prazos precisam'} de atenção.` : inUse.length ? 'Está tudo em dia.' : waiting ? 'Falta trazer os dados.' : 'Vamos começar.'}</span></h1>
      <p class="sub">${inUse.length} ${inUse.length === 1 ? 'veículo' : 'veículos'} em uso${inShop ? ` · ${inShop} em oficina` : ''} · avisos por email ${days} antes</p>
    </div></div>
    ${!o.vehicles.length ? (waiting ? '' : emptyFleet()) : html`
    <div class="tiles" role="group" aria-label="Filtrar prazos por urgência">
      ${['crit', 'warn', 'soon', 'ok'].map(k => html`<button class="tile s-${k}" data-action="f-tile" data-key="${k}" aria-pressed="${tileFilter === k}">
        <span class="t-ico">${icon(GROUPS[k].icon)}</span><span class="t-val">${count(k)}</span><span class="t-lab">${GROUPS[k].label}</span></button>`)}
    </div>
    <div class="grid-main">
      <div class="card">
        <div class="card-h"><h2>Prazos a acompanhar</h2>
          <span class="meta">${tileFilter ? html`A mostrar: ${GROUPS[tileFilter].label.toLowerCase()} · <button class="link" data-action="f-tile" data-key="${tileFilter}">Ver todos</button>` : 'Do mais urgente para o menos urgente'}</span></div>
        ${rows.some(Boolean) ? rows : html`<p class="empty">${tileFilter ? 'Nada nesta categoria.' : 'Nenhum prazo nos próximos 30 dias.'}</p>`}
      </div>
      <div class="stack">
        ${emailCard(o, days)}
        <div class="card">
          <div class="card-h"><h2>Custos em ${o.costs.year}</h2><span class="meta">Toda a frota, até hoje</span></div>
          <div class="card-b">${o.costs.byCategory.length ? html`
            <div class="cost-total"><span class="big">${eur0(totalCost)}</span>${inUse.length ? html`<span class="vs">${eur0(totalCost / inUse.length)} por veículo em uso</span>` : ''}</div>
            <div class="bars">${o.costs.byCategory.map(c => html`<div class="bar-row" tabindex="0" title="${R.HISTORY_CATEGORIES[c.category]}: ${eur0(c.total)} (${Math.round(c.total / totalCost * 100)}% do total)">
              <span class="lab">${R.HISTORY_CATEGORIES[c.category] || c.category}</span>
              <span class="bar-track"><span class="bar" style="width:calc((100% - 84px) * ${(c.total / maxCost).toFixed(3)})"></span><span class="val">${eur0(c.total)}</span></span>
            </div>`)}</div>`
          : html`<p style="color:var(--muted)">Ainda não há custos registados este ano. Aparecem aqui quando registar operações no histórico dos veículos ou carregar as faturas do combustível.</p>`}
            <p style="margin:14px 0 0"><a class="link" href="#frota/combustivel">${icon('fuel', 'ico sm')}Combustível por carro ${icon('arrow-right', 'ico sm')}</a></p></div>
        </div>
      </div>
    </div>
    <div class="section-title"><h2>Veículos</h2><a class="link" href="#frota/veiculos">Ver todos ${icon('arrow-right', 'ico sm')}</a></div>
    <div class="fleet">${inUse.map(v => vehicleCard(v, ranked))}</div>`}`;
}

function emailCard(o, days) {
  const st = o.emails.settings;
  const ok = st.email_configured;
  return html`<div class="card">
    <div class="card-h"><h2>Lembretes por email</h2>${ok ? html`<span class="st ok">${icon('check')}Ativos</span>` : html`<span class="st warn">${icon('alert')}Por configurar</span>`}</div>
    <div class="card-b">
      <div class="mail-sum"><span class="r-ico ic-soon">${icon('mail')}</span>
        <div><b>${days} antes de cada data, às ${String(st.send_hour).padStart(2, '0')}:00</b>
        <p>Para ${st.recipients}.${st.km_threshold ? ` Revisões e pneus por quilómetros: aviso a ${km(st.km_threshold)} do limite.` : ''}</p></div></div>
      ${ok ? '' : html`<div class="notice warn" style="margin-top:12px">${icon('alert', 'ico sm')}<span>O envio de email ainda não está configurado. Os lembretes começam assim que estiver ligado ao Make.</span></div>`}
      <p class="subhead">Próximos envios</p>
      ${o.emails.upcoming.length ? html`<ul class="log">${o.emails.upcoming.map(m => html`<li><span class="when">${m.date === o.today ? 'Hoje' : fmtDate(m.date).slice(0, 5)}</span>
        <a class="what" href="#frota/veiculo-${m.vehicle_id}" style="color:inherit;text-decoration:none">${m.task} · ${m.plate} · ${m.offset === 0 ? 'no dia' : `aviso de ${m.offset} ${m.offset === 1 ? 'dia' : 'dias'}`}</a><span class="tag next">${String(st.send_hour).padStart(2, '0')}:00</span></li>`)}</ul>`
        : html`<p style="color:var(--muted);font-size:13px;margin-top:8px">Nenhum envio agendado.</p>`}
      <p class="subhead">Últimos envios</p>
      ${o.emails.recent.length ? html`<ul class="log">${o.emails.recent.map(m => html`<li><span class="when">${fmtDate(m.sent_at.slice(0, 10)).slice(0, 5)}</span><span class="what">${m.subject}</span>
        <span class="tag ${m.status === 'erro' ? '' : 'sent'}" style="${m.status === 'erro' ? 'color:var(--crit-ink)' : ''}">${m.status === 'erro' ? 'Falhou' : m.status === 'simulado' ? 'Simulado' : 'Enviado'}</span></li>`)}</ul>`
        : html`<p style="color:var(--muted);font-size:13px;margin-top:8px">Ainda não foi enviado nenhum email.</p>`}
      <div style="margin-top:14px"><a class="btn btn-ghost btn-sm" href="#frota/avisos">${icon('bell', 'ico sm')}Avisos por email</a></div>
    </div>
  </div>`;
}

/* ---------- Veículos ---------- */

let vehicleQuery = '', vehicleStatus = 'uso';
export function setVehicleFilter(q, status) { if (q !== undefined) vehicleQuery = q; if (status !== undefined) vehicleStatus = status; }

export function renderVeiculos(o, waiting = false) {
  const ranked = rankDeadlines(o.deadlines, o.vehicles, o.today);
  const q = vehicleQuery.toLowerCase();
  const list = o.vehicles.filter(v =>
    (vehicleStatus === 'todos' || (vehicleStatus === 'uso' ? activeVehicle(v) : !activeVehicle(v))) &&
    (!q || [v.plate, v.make, v.model, v.team, v.base].join(' ').toLowerCase().includes(q)));
  const inShop = o.vehicles.filter(v => v.status === 'oficina').length;
  return html`
    <div class="page-head"><div><span class="pill">Frota</span><h1>Veículos</h1>
      <p class="sub">${o.vehicles.filter(activeVehicle).length} em uso${inShop ? ` · ${inShop} em oficina` : ''} · ${km(o.vehicles.filter(activeVehicle).reduce((a, v) => a + v.km, 0))} no total</p></div>
      <button class="btn btn-primary" data-action="f-new-vehicle">${icon('plus')}Novo veículo</button></div>
    ${!o.vehicles.length ? emptyFleet(waiting) : html`
    <div class="toolbar">
      <label class="search">${icon('search')}<input type="search" id="vehicleSearch" placeholder="Procurar matrícula, marca, equipa…" value="${vehicleQuery}" aria-label="Procurar veículos"></label>
      <div class="chips" style="margin:0" role="group" aria-label="Estado">
        ${[['uso', 'Em uso'], ['fora', 'Inativos e vendidos'], ['todos', 'Todos']].map(([k, l]) => html`<button class="chip" data-action="f-vehicle-status" data-key="${k}" aria-pressed="${vehicleStatus === k}">${l}</button>`)}
      </div>
    </div>
    ${list.length ? html`<div class="fleet">${list.map(v => vehicleCard(v, ranked))}</div>` : html`<p class="empty">Nenhum veículo encontrado.</p>`}`}`;
}
