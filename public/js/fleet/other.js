// Prazos, Histórico e Definições.
import { R, html, icon, plate, km, eur, eur0, vname, fmtDate, relText, dueText, ruleText, taskName, GROUPS, TYPE_ICON, HIST_ICON, field , fileUrl } from './core.js';
import { rankDeadlines } from './dashboard.js';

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
      <div class="v-actions"><a class="btn btn-ghost" href="/api/history?${qs}">${icon('download', 'ico sm')}Exportar para Excel (CSV)</a>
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

/* ---------- Definições ---------- */

const STATUS_LABEL = { enviado: ['ok', 'Enviado'], simulado: ['mute', 'Simulado'], erro: ['crit', 'Falhou'] };

export function renderDefinicoes(d) {
  const s = d.settings;
  return html`
    <div class="page-head"><div><span class="pill">Frota</span><h1>Definições da frota</h1>
      <p class="sub">Lembretes por email, envios feitos e cópia de segurança.</p></div></div>
    <div class="settings-grid">
      <div class="card">
        <div class="card-h"><h2>Lembretes por email</h2>${s.email_configured ? html`<span class="st ok">${icon('check')}Envio configurado</span>` : html`<span class="st warn">${icon('alert')}Envio por configurar</span>`}</div>
        <form class="card-b form-section" id="settingsForm" novalidate>
          ${!s.reminders_on ? html`<div class="notice warn">${icon('alert', 'ico sm')}<span>Os lembretes da frota ainda são enviados pela antiga aplicação. Passam para aqui quando os dados da frota forem trazidos.</span></div>`
            : s.email_configured ? '' : html`<div class="notice warn">${icon('alert', 'ico sm')}<span>O envio de email ainda não está ligado ao Make. Até lá, nenhum lembrete é enviado.</span></div>`}
          ${field('Enviar para', 'recipients', { value: s.recipients, hint: 'Vários endereços separados por vírgulas.', attrs: 'autocomplete="email"' })}
          <div class="form-grid">
            ${field('Dias de aviso antes de cada data', 'days_before', { value: s.days_before.join(', '), hint: 'Por exemplo: 2, 1', attrs: 'inputmode="numeric"' })}
            ${field('Hora de envio', 'send_hour', { value: s.send_hour, options: Array.from({ length: 24 }, (_, h) => [h, `${String(h).padStart(2, '0')}:00`]) })}
          </div>
          ${field('Aviso para prazos por quilómetros', 'km_threshold', { value: s.km_threshold, hint: 'Envia um email quando faltarem estes km para o limite (0 desliga).', attrs: 'inputmode="numeric"' })}
          <p class="form-error" hidden></p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-primary" type="submit" id="settingsSave">${icon('check', 'ico sm')}Guardar</button>
            <button class="btn btn-ghost" type="button" data-action="f-test-email">${icon('send', 'ico sm')}Enviar email de teste</button>
            <button class="btn btn-ghost" type="button" data-action="f-run-reminders">${icon('refresh', 'ico sm')}Verificar lembretes agora</button>
          </div>
        </form>
      </div>
      <div class="stack">
        <div class="card">
          <div class="card-h"><h2>Envio</h2></div>
          <div class="card-b"><dl class="kv">
            <dt>Remetente</dt><dd>${d.from}</dd>
            <dt>Verificação</dt><dd>Automática, de hora a hora a partir da hora de envio</dd>
            <dt>Última verificação</dt><dd>${s.last_run ? new Date(s.last_run).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : 'Ainda não houve'}</dd>
          </dl></div>
        </div>
        <div class="card">
          <div class="card-h"><h2>Antiga aplicação da frota</h2></div>
          <div class="card-b" style="display:grid;gap:12px">${s.imported
            ? html`<p style="color:var(--muted);font-size:13.5px">Os dados foram trazidos a ${new Date(s.imported.at).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })}: ${importSummary(s.imported.counts)}. A antiga aplicação ficou como cópia de segurança e manda para aqui quem a abrir.</p>`
            : html`<p style="color:var(--muted);font-size:13.5px">Os dados da frota ainda estão na antiga aplicação. Use o botão no painel da frota para os trazer.</p>`}
          </div>
        </div>
        <div class="card">
          <div class="card-h"><h2>Cópia de segurança</h2></div>
          <div class="card-b" style="display:grid;gap:12px">
            <p style="color:var(--muted);font-size:13.5px">Junta todos os dados, fotografias e documentos num ficheiro .zip. Guarde uma cópia de vez em quando, fora da aplicação.</p>
            <div><button class="btn btn-ghost" data-action="f-backup">${icon('download', 'ico sm')}Descarregar cópia (.zip)</button></div>
          </div>
        </div>
      </div>
    </div>
    <div class="section-title"><h2>Emails enviados</h2></div>
    <div class="card table-wrap">${d.log.length ? html`<table class="log-table">
      <thead><tr><th>Data</th><th>Assunto</th><th>Para</th><th>Estado</th></tr></thead>
      <tbody>${d.log.map(l => {
        const [cls, label] = STATUS_LABEL[l.status] || ['mute', l.status];
        return html`<tr><td class="num">${new Date(l.sent_at.replace(' ', 'T') + 'Z').toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' })}</td>
          <td>${l.subject}${l.error ? html`<br><small style="color:var(--crit-ink)">${l.error}</small>` : ''}</td><td>${l.recipients}</td>
          <td><span class="st ${cls}">${label}</span></td></tr>`;
      })}</tbody></table>` : html`<p class="empty">Ainda não foi enviado nenhum email.</p>`}</div>`;
}

// "13 veículos, 34 prazos, 26 registos no histórico, 4 ficheiros e 12 emails"
export function importSummary(c) {
  const n = (k, one, many) => `${c[k]} ${c[k] === 1 ? one : many}`;
  const parts = [n('vehicles', 'veículo', 'veículos'), n('deadlines', 'prazo', 'prazos'), n('history', 'registo no histórico', 'registos no histórico'), n('files', 'ficheiro', 'ficheiros')];
  return `${parts.join(', ')} e ${n('email_log', 'email', 'emails')}`;
}
