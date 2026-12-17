// Prazos, Histórico e Avisos.
import { R, html, icon, plate, km, eur, eur0, vname, fmtDate, relText, dueText, ruleText, taskName, GROUPS, TYPE_ICON, HIST_ICON, field , fileUrl } from './core.js';
import { rankDeadlines } from './dashboard.js';
import { renderAvisos, avisoNotice, fromHour } from '../views-avisos.js';
import { daysText } from '../avisos.js';

/* ---------- Prazos ---------- */

let typeFilter = 'all';
export function setTypeFilter(k) { typeFilter = k; }

function prazoRow({ d, v, s }) {
  return html`<div class="row">
    <span class="r-ico ic-${s.key}">${icon(TYPE_ICON[d.type])}</span>
    <div class="r-main">
      <div class="r-t">${taskName(d)}</div>
      <div class="r-s"><a class="veh" href="#frota/veiculo-${v.id}">${plate(v.plate)}<span>${vname(v)}</span></a><span>${ruleText(d, v)}</span></div>
    </div>
    <div class="r-due"><b class="num">${dueText(d, s)}</b><span>${relText(d, s)}</span></div>
    <div class="r-act">
      <button class="btn btn-ghost btn-sm btn-icon" data-action="f-edit-deadline" data-id="${d.id}" aria-label="Editar prazo" title="Editar prazo">${icon('pencil', 'ico sm')}</button>
      <button class="btn btn-ghost btn-sm" data-action="f-done" data-id="${d.id}">${icon('check', 'ico sm')}Marcar feito</button>
    </div>
  </div>`;
}

export function renderPrazos(o) {
  const ranked = rankDeadlines(o.deadlines, o.vehicles, o.today).filter(x => typeFilter === 'all' || x.d.type === typeFilter);
  const types = ['all', ...Object.keys(R.TYPES).filter(t => o.deadlines.some(d => d.type === t))];
  return html`
    <div class="page-head"><div><span class="pill">Agenda</span><h1>Prazos</h1>
      <p class="sub">Todos os prazos dos veículos em uso, do mais urgente para o menos urgente.</p></div></div>
    <div class="toolbar"><div class="chips" style="margin:0" role="group" aria-label="Filtrar por tipo">
      ${types.map(t => html`<button class="chip" data-action="f-type-filter" data-key="${t}" aria-pressed="${typeFilter === t}">${t === 'all' ? 'Todos' : R.TYPES[t]}</button>`)}
    </div></div>
    <div class="card">${ranked.length ? ['crit', 'warn', 'soon', 'ok'].map(k => {
      const items = ranked.filter(x => x.s.key === k);
      return items.length ? html`<div class="group-h s-${k}">${icon(GROUPS[k].icon, 'ico sm')}${GROUPS[k].label}<span class="n">${items.length}</span></div>${items.map(prazoRow)}` : '';
    }) : html`<p class="empty">Ainda não há prazos. Abra a ficha de um veículo para os adicionar.</p>`}</div>`;
}

/* ---------- Histórico ---------- */

export const histFilters = { vehicle_id: '', category: '', year: String(new Date().getFullYear()) };

export function renderHistorico(o, rows) {
  const totals = Object.entries(rows.reduce((acc, h) => { acc[h.category] = (acc[h.category] || 0) + (h.cost || 0); return acc; }, {})).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((a, h) => a + (h.cost || 0), 0);
  const years = [...new Set([o.today.slice(0, 4), histFilters.year, ...rows.map(h => h.date.slice(0, 4))].filter(Boolean))].sort().reverse();
  const qs = new URLSearchParams({ format: 'csv', ...Object.fromEntries(Object.entries(histFilters).filter(([, v]) => v)) });
  return html`
    <div class="page-head"><div><span class="pill">Despesas e operações</span><h1>Histórico</h1>
      <p class="sub">${rows.length} ${rows.length === 1 ? 'registo' : 'registos'} · ${eur(total)}</p></div>
      <div class="v-actions"><a class="btn btn-ghost" href="#frota/combustivel">${icon('fuel', 'ico sm')}Combustível</a>
      <a class="btn btn-ghost" href="/api/history?${qs}">${icon('download', 'ico sm')}Exportar para Excel (CSV)</a>
      <button class="btn btn-primary" data-action="f-new-history">${icon('plus', 'ico sm')}Registar operação</button></div></div>
    <div class="toolbar">
      <select class="inline" id="hf-vehicle" aria-label="Veículo"><option value="">Todos os veículos</option>
        ${o.vehicles.map(v => html`<option value="${v.id}"${String(v.id) === histFilters.vehicle_id ? ' selected' : ''}>${v.plate} · ${vname(v)}</option>`)}</select>
      <select class="inline" id="hf-category" aria-label="Categoria"><option value="">Todas as categorias</option>
        ${Object.entries(R.HISTORY_CATEGORIES).map(([k, l]) => html`<option value="${k}"${k === histFilters.category ? ' selected' : ''}>${l}</option>`)}</select>
      <select class="inline" id="hf-year" aria-label="Ano"><option value="">Todos os anos</option>
        ${years.map(y => html`<option value="${y}"${y === histFilters.year ? ' selected' : ''}>${y}</option>`)}</select>
    </div>
    ${totals.length > 1 ? html`<div class="totals" style="margin-bottom:14px">${totals.map(([c, t]) => html`<span class="chip">${R.HISTORY_CATEGORIES[c]}: <b>${eur0(t)}</b></span>`)}</div>` : ''}
    <div class="card">${rows.length ? html`<ol class="tl">${rows.map(h => {
      const [ic, cls] = HIST_ICON[h.category] || HIST_ICON.outro;
      return html`<li class="hist-row" data-action="f-edit-history" data-id="${h.id}" tabindex="0">
        <span class="r-ico ${cls}">${icon(ic, 'ico sm')}</span>
        <div><div class="h-t">${h.description}</div>
          <div class="h-s"><span class="num">${fmtDate(h.date)}</span><a class="att" href="#frota/veiculo-${h.vehicle_id}" style="color:var(--ink-2)">${h.plate} · ${h.make} ${h.model}</a>
          ${h.km != null ? html`<span class="num">${km(h.km)}</span>` : ''}${h.supplier ? html`<span>${h.supplier}</span>` : ''}
          ${h.files.map(f => html`<a class="att" href="${fileUrl(f.id)}" target="_blank" rel="noopener">${icon('clip', 'ico sm')}${f.name}</a>`)}</div></div>
        <div class="h-v">${h.cost ? eur(h.cost) : '—'}<small>${R.HISTORY_CATEGORIES[h.category] || ''}</small></div>
      </li>`;
    })}</ol>` : html`<p class="empty">Sem registos com estes filtros.</p>`}</div>`;
}

/* ---------- Avisos (a página é a mesma nas três áreas: ../views-avisos.js) ---------- */

const nf = new Intl.NumberFormat('pt-PT');
const shortDate = iso => new Date(iso).toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' });

export function renderAvisosFrota(d) {
  const s = d.settings;
  return renderAvisos({
    area: 'Frota', sub: 'Lembretes por email dos prazos dos veículos: seguro, inspeção, IUC, revisões, pneus e renting.',
    path: '/frota/settings', testPath: '/frota/settings/test-email', s,
    daysHint: 'Dias antes de cada data. Por exemplo: 7, 2, 1 (0 é no próprio dia).',
    notice: !s.reminders_on ? avisoNotice('Os lembretes da frota ainda são enviados pela antiga aplicação. Passam para aqui quando os dados da frota forem trazidos.')
      : s.email_configured ? '' : avisoNotice('O envio de email ainda não está configurado. Até lá, não sai nenhum lembrete.'),
    extraFields: field('Aviso para prazos por quilómetros', 'km_threshold', { value: s.km_threshold, hint: 'Envia um email quando faltarem estes km para o limite (0 desliga).', attrs: 'inputmode="numeric" autocomplete="off"' }),
    extraButtons: html`<button class="btn btn-ghost" type="button" data-action="f-run-reminders">${icon('refresh', 'ico sm')}Verificar lembretes agora</button>`,
    rules: [
      ['Antes da data', `${daysText(s.days_before)} da data de cada prazo, um email por prazo`],
      ['Por quilómetros', s.km_threshold > 0 ? `Quando faltarem ${nf.format(s.km_threshold)} km ou menos para o limite de uma revisão ou da troca de pneus` : 'Desligado'],
      ['Depois da data', 'Não saem mais lembretes: o prazo fica no painel até ser marcado como feito'],
      ['Hora', fromHour(s.send_hour)],
    ],
    rows: d.log.map(l => {
      const what = String(l.subject || '').replace(/^Lembrete: /, '');
      return {
        when: l.sent_at, status: l.status, error: l.error, to: l.recipients, test: l.kind === 'teste',
        what: l.vehicle_id ? html`<a class="link" href="#frota/veiculo-${l.vehicle_id}">${what}</a>` : what,
      };
    }),
    after: html`<div class="section-title"><h2>Cópia de segurança</h2></div>
      <section class="card"><div class="card-b">
        <p class="muted">Junta todos os dados da frota, as fotografias e os documentos num ficheiro .zip. Guarde uma cópia de vez em quando, fora da aplicação.
          ${s.imported ? `Os dados vieram da antiga aplicação da frota a ${shortDate(s.imported.at)} (${importSummary(s.imported.counts)}); ela ficou como cópia de segurança.`
            : 'Os dados da frota ainda estão na antiga aplicação: use o botão no painel da frota para os trazer.'}</p>
        <div><button class="btn btn-ghost" type="button" data-action="f-backup">${icon('download', 'ico sm')}Descarregar cópia (.zip)</button></div>
      </div></section>`,
  });
}

// "13 veículos, 34 prazos, 26 registos no histórico, 4 ficheiros e 12 emails"
export function importSummary(c) {
  const n = (k, one, many) => `${c[k]} ${c[k] === 1 ? one : many}`;
  const parts = [n('vehicles', 'veículo', 'veículos'), n('deadlines', 'prazo', 'prazos'), n('history', 'registo no histórico', 'registos no histórico'), n('files', 'ficheiro', 'ficheiros')];
  return `${parts.join(', ')} e ${n('email_log', 'email', 'emails')}`;
}
