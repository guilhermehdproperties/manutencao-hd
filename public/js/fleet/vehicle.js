// Ficha do veículo.
import { R, html, icon, plate, km, eur, vname, fmtDate, statusOf, relText, dueText, ruleText, reminderText, taskName, SEV, TYPE_ICON, HIST_ICON , fileUrl } from './core.js';
import { vehicleArt } from './art.js';
import { activeVehicle, vehiclePill } from './dashboard.js';
import { fuelSection } from './fuel.js';

const ui = { photo: 0, hist: 'all', vehicleId: null };
export function setPhoto(i) { ui.photo = i; }
export function setHistFilter(k) { ui.hist = k; }

const sizeText = b => b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

function meterOf(d, s, v) {
  let frac, from, to;
  if (d.due_km != null && (!d.due_date || s.kmLeft <= 2000) && d.repeat_km) {
    const start = d.due_km - d.repeat_km;
    frac = (v.km - start) / d.repeat_km; from = km(Math.max(0, start)); to = km(d.due_km);
  } else if (d.due_date && (d.repeat_months || ['seguro', 'iuc'].includes(d.type))) {
    const start = R.addMonths(d.due_date, -(d.repeat_months || 12));
    frac = R.diffDays(s.today, start) / R.diffDays(d.due_date, start); from = fmtDate(start); to = fmtDate(d.due_date);
  } else return '';
  const pct = Math.max(2, Math.min(100, frac * 100)).toFixed(0);
  return html`<div class="meter ${s.key}" role="img" aria-label="${pct}% do intervalo decorrido"><i style="width:${pct}%"></i></div>
    <div class="meter-l"><span>${from}</span><span>${to}</span></div>`;
}

function deadlineRow(d, s, v, settings) {
  return html`<div class="dlrow">
    <span class="r-ico ic-${s.key}">${icon(TYPE_ICON[d.type])}</span>
    <div class="dl-main"><div class="r-t">${taskName(d)}<span class="st ${s.key}">${icon(s.icon)}${s.label}</span></div>
      <div class="r-s"><span>${ruleText(d, v)}</span>${activeVehicle(v) && reminderText(d, settings) ? html`<span class="mail">${icon('mail', 'ico sm')}Email ${reminderText(d, settings)}</span>` : ''}</div>
      ${d.notes && d.type !== 'outro' ? html`<div class="r-s">${d.notes}</div>` : ''}</div>
    <div class="dl-meter">${meterOf(d, s, v)}</div>
    <div class="r-due"><b class="num">${dueText(d, s)}</b><span>${relText(d, s)}</span></div>
    <div class="dl-btns">
      <button class="btn btn-ghost btn-sm btn-icon" data-action="f-edit-deadline" data-id="${d.id}" aria-label="Editar prazo" title="Editar prazo">${icon('pencil', 'ico sm')}</button>
      <button class="btn btn-ghost btn-sm btn-icon" data-action="f-mail-preview" data-id="${d.id}" aria-label="Ver o email de lembrete" title="Ver o email de lembrete">${icon('eye', 'ico sm')}</button>
      <button class="btn btn-ghost btn-sm" data-action="f-done" data-id="${d.id}">${icon('check', 'ico sm')}Marcar feito</button>
    </div>
  </div>`;
}

function historyItem(h, files) {
  const [ic, cls] = HIST_ICON[h.category] || HIST_ICON.outro;
  const att = files.filter(f => f.history_id === h.id);
  return html`<li class="hist-row" data-action="f-edit-history" data-id="${h.id}" tabindex="0">
    <span class="r-ico ${cls}">${icon(ic, 'ico sm')}</span>
    <div><div class="h-t">${h.description}</div>
      <div class="h-s"><span class="num">${fmtDate(h.date)}</span>${h.km != null ? html`<span class="num">${km(h.km)}</span>` : ''}${h.supplier ? html`<span>${h.supplier}</span>` : ''}
      ${att.map(f => html`<a class="att" href="${fileUrl(f.id)}" target="_blank" rel="noopener">${icon('clip', 'ico sm')}${f.name}</a>`)}</div></div>
    <div class="h-v">${h.cost ? eur(h.cost) : '—'}<small>${R.HISTORY_CATEGORIES[h.category] || ''}</small></div>
  </li>`;
}

export function renderVeiculo(data, settings) {
  const { vehicle: v, today, files } = data;
  if (ui.vehicleId !== v.id) { ui.vehicleId = v.id; ui.photo = 0; ui.hist = 'all'; }
  const photos = files.filter(f => f.kind === 'foto');
  const docs = files.filter(f => f.kind === 'documento');
  if (ui.photo >= photos.length) ui.photo = 0;
  const sel = photos[ui.photo];
  const ranked = data.deadlines.map(d => ({ d, s: { ...statusOf(d, v.km, today), today } }))
    .sort((a, b) => SEV.indexOf(a.s.key) - SEV.indexOf(b.s.key) || Math.min(a.s.left, a.s.kmLeft / 50) - Math.min(b.s.left, b.s.kmLeft / 50));
  const year = today.slice(0, 4);
  const yearOps = data.history.filter(h => h.date.startsWith(year));
  // Os abastecimentos dos cartões contam para os custos do ano, como as operações do Histórico.
  const yearFuel = (data.fuel?.moves || []).filter(m => m.date.startsWith(year));
  const yearCost = (yearOps.reduce((a, h) => a + Math.round((h.cost || 0) * 100), 0) + yearFuel.reduce((a, m) => a + Math.round(m.total * 100), 0)) / 100;
  const next = ranked[0];
  const cats = ['all', ...Object.keys(R.HISTORY_CATEGORIES).filter(c => data.history.some(h => h.category === c))];
  const hist = ui.hist === 'all' ? data.history : data.history.filter(h => h.category === ui.hist);
  const age = v.first_registration ? R.diffDays(today, v.first_registration) / 365.25 : null;
  const specs = [
    ['Marca', v.make], ['Modelo', v.model], ['Versão', v.version], ['Categoria', R.CATEGORIES[v.category]],
    ['1.ª matrícula', fmtDate(v.first_registration)], ['Combustível', v.fuel], ['Cilindrada', v.engine_cc ? `${v.engine_cc} cm³` : null],
    ['Potência', v.power_hp ? `${v.power_hp} cv` : null], ['Caixa', v.gearbox], ['Cor', v.color], ['Lugares', v.seats],
    ['Peso bruto', v.gross_weight_kg ? `${v.gross_weight_kg} kg` : null], ['Via Verde', v.via_verde], ['Cartão de frota', v.fuel_card],
    ['Data de compra', fmtDate(v.purchase_date)], ['Valor de compra', v.purchase_price != null ? eur(v.purchase_price) : null], ['Fornecedor', v.seller],
  ];

  return html`
    <a class="back" href="#frota/veiculos">${icon('arrow-left', 'ico sm')}Veículos</a>
    <div class="v-head">
      <div class="v-id">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${plate(v.plate, true)}
          ${v.status !== 'ativo' ? html`<span class="st mute">${icon(v.status === 'oficina' ? 'wrench' : 'x')}${R.STATUSES[v.status]}</span>` : ''}
          ${activeVehicle(v) ? vehiclePill(ranked) : ''}</div>
        <h1>${vname(v)}</h1>
        <p class="v-sub">${[v.version, v.first_registration ? `1.ª matrícula ${fmtDate(v.first_registration)} (${Math.floor(age)} ${Math.floor(age) === 1 ? 'ano' : 'anos'})` : null, R.CATEGORIES[v.category]].filter(Boolean).join(' · ')}</p>
      </div>
      <div class="v-actions">
        <button class="btn btn-ghost" data-action="f-edit-vehicle">${icon('pencil', 'ico sm')}Editar ficha</button>
        <button class="btn btn-primary" data-action="f-new-history">${icon('plus', 'ico sm')}Registar operação</button>
      </div>
    </div>

    <div class="v-top">
      <div class="card gallery">
        <div class="main">${sel ? html`<img src="${fileUrl(sel.id)}" alt="Fotografia ${ui.photo + 1} do ${vname(v)}">` : vehicleArt(v)}
          ${sel ? html`<span class="cap">Foto ${ui.photo + 1} de ${photos.length}${v.cover_file_id === sel.id ? ' · capa' : ''}</span>
            <span class="main-actions">${v.cover_file_id !== sel.id ? html`<button class="btn btn-ghost btn-sm" data-action="f-cover" data-id="${sel.id}">${icon('star', 'ico sm')}Usar como capa</button>` : ''}
            <button class="btn btn-ghost btn-sm btn-icon" data-action="f-delete-file" data-id="${sel.id}" aria-label="Apagar fotografia" title="Apagar fotografia">${icon('trash', 'ico sm')}</button></span>`
          : html`<span class="cap">Ainda sem fotografias</span>`}</div>
        <div class="thumbs">
          ${photos.map((p, i) => html`<button class="thumb" data-action="f-photo" data-index="${i}" aria-current="${i === ui.photo}" aria-label="Fotografia ${i + 1}"><img src="${fileUrl(p.id)}" alt="" loading="lazy"></button>`)}
          <button class="thumb add" data-action="f-add-photos">${icon('camera')}<span>Adicionar<br>fotos</span></button>
        </div>
      </div>
      <div class="card facts">
        <div class="fact"><span class="k">${icon('gauge', 'ico sm')}Quilómetros</span><span class="v">${km(v.km)}<small>${v.km_date ? `atualizado a ${fmtDate(v.km_date)} · ` : ''}<button class="link" data-action="f-update-km">Atualizar</button></small></span></div>
        <div class="fact"><span class="k">${icon('calendar', 'ico sm')}Próximo prazo</span><span class="v">${next ? taskName(next.d) : '—'}<small>${next ? `${dueText(next.d, next.s)} · ${relText(next.d, next.s)}` : 'Sem prazos registados'}</small></span></div>
        <div class="fact"><span class="k">${icon('euro', 'ico sm')}Custos em ${year}</span><span class="v">${eur(yearCost)}<small>${yearOps.length} ${yearOps.length === 1 ? 'operação' : 'operações'}${yearFuel.length ? ` e ${yearFuel.length} ${yearFuel.length === 1 ? 'abastecimento' : 'abastecimentos'}` : ''}</small></span></div>
        <div class="fact"><span class="k">${icon('pin', 'ico sm')}Afetação</span><span class="v">${v.team || '—'}<small>${v.base || ''}</small></span></div>
        <div class="fact"><span class="k">${icon('shield', 'ico sm')}Seguro</span><span class="v">${v.insurer || '—'}<small>${v.policy_number ? `Apólice ${v.policy_number}` : ''}</small></span></div>
        <div class="fact"><span class="k">${icon('mail', 'ico sm')}Lembretes</span><span class="v">${activeVehicle(v) ? `${settings.days_before.join(' e ')} ${settings.days_before.length === 1 && settings.days_before[0] === 1 ? 'dia' : 'dias'} antes` : 'Desligados'}<small>${activeVehicle(v) ? settings.recipients : `veículo ${R.STATUSES[v.status].toLowerCase()}`}</small></span></div>
      </div>
    </div>

    <div class="section-title"><h2>Prazos e lembretes</h2><button class="btn btn-ghost btn-sm" data-action="f-new-deadline">${icon('plus', 'ico sm')}Adicionar prazo</button></div>
    <div class="card">${ranked.length ? ranked.map(({ d, s }) => deadlineRow(d, s, v, settings))
      : html`<p class="empty">Sem prazos. Adicione o seguro, a IPO, o IUC e as revisões para receber os lembretes.</p>`}</div>

    <div class="v-bottom">
      <div class="card">
        <div class="card-h"><h2>Histórico</h2><span class="meta">${data.history.length} ${data.history.length === 1 ? 'registo' : 'registos'} · ${eur(data.history.reduce((a, h) => a + (h.cost || 0), 0))} no total</span></div>
        ${data.history.length ? html`
          <div class="card-b" style="padding-bottom:4px"><div class="chips" style="margin:0" role="group" aria-label="Filtrar histórico">
            ${cats.map(c => html`<button class="chip" data-action="f-hist-filter" data-key="${c}" aria-pressed="${ui.hist === c}">${c === 'all' ? 'Tudo' : R.HISTORY_CATEGORIES[c]}</button>`)}
          </div></div>
          <ol class="tl">${hist.map(h => historyItem(h, files))}</ol>`
        : html`<p class="empty">Ainda sem registos. Use "Registar operação" para compras, reparações, abastecimentos e outras despesas.</p>`}
      </div>
      <div class="stack">
        ${fuelSection(data)}
        <div class="card">
          <div class="card-h"><h2>Características</h2><button class="btn btn-ghost btn-sm" data-action="f-edit-vehicle">${icon('pencil', 'ico sm')}Editar</button></div>
          <dl class="specs">
            ${specs.map(([k, val]) => html`<div><dt>${k}</dt><dd>${val ?? '—'}</dd></div>`)}
            <div style="grid-column:1/-1"><dt>N.º de quadro (VIN)</dt><dd class="mono">${v.vin || '—'}</dd></div>
            ${v.notes ? html`<div style="grid-column:1/-1"><dt>Notas</dt><dd style="white-space:pre-line">${v.notes}</dd></div>` : ''}
          </dl>
        </div>
        <div class="card">
          <div class="card-h"><h2>Documentos</h2><button class="btn btn-ghost btn-sm" data-action="f-add-docs">${icon('upload', 'ico sm')}Carregar</button></div>
          ${docs.length ? html`<ul class="docs">${docs.map(f => {
            const h = data.history.find(x => x.id === f.history_id);
            return html`<li><a href="${fileUrl(f.id)}" target="_blank" rel="noopener" style="display:flex;gap:10px;align-items:center;flex:1;min-width:0">
              <span class="r-ico ic-mute" style="width:32px;height:32px;border-radius:9px;display:grid;place-items:center">${icon('file', 'ico sm')}</span>
              <span class="d-n">${f.name}<small>${sizeText(f.size)}${h ? ` · anexo de ${fmtDate(h.date)}` : ''}</small></span></a>
              <button class="btn btn-ghost btn-sm btn-icon" data-action="f-delete-file" data-id="${f.id}" aria-label="Apagar ${f.name}" title="Apagar">${icon('trash', 'ico sm')}</button></li>`;
          })}</ul>` : html`<p class="empty">Guarde aqui o certificado de matrícula (DUA), a apólice, a ficha da IPO e outros documentos.</p>`}
        </div>
      </div>
    </div>`;
}
