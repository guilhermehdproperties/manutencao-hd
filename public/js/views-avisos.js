// Página «Avisos», igual na Frota, na Conformidade e seguros e nos Recursos Humanos: para quem vão os emails, quantos dias
// antes de cada data, a partir de que hora, o email de teste e os últimos avisos. Cada área dá os seus textos e as linhas
// do registo já preparadas; o formulário (#avisosForm) e o botão do email de teste («avisos-test») são os mesmos.
import { html, icon, field, api, toast } from './core.js';
import { fromHourText, hourLabel, sameRecipients } from './avisos.js';

const HOURS = Array.from({ length: 24 }, (_, h) => [h, hourLabel(h)]);
const STATUS = { enviado: ['done', 'Enviado'], erro: ['open', 'Falhou'], simulado: ['mute', 'Simulado'] };
export const FROM = 'info@hdproperties.pt (através do Make)';

// "2026-12-16 09:00:12" (registos, em UTC) ou "2026-12-16T09:00:12.000Z" → "16/12/26, 09:00" em Lisboa.
const at = s => new Date(/T/.test(s) ? s : `${s.replace(' ', 'T')}Z`)
  .toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Lisbon' });

// "a partir das 8h" → "A partir das 8h".
export const fromHour = h => { const t = fromHourText(h); return t[0].toUpperCase() + t.slice(1); };

// Aviso no topo do formulário (por exemplo, enquanto o envio de email não está configurado).
export const avisoNotice = text => html`<div class="notice warn" style="margin:0">${icon('alert', 'ico sm')}<span>${text}</span></div>`;

/**
 * `cfg`:
 * - area: nome na etiqueta («Frota»); sub: a frase debaixo do título;
 * - path e testPath: endereços das definições e do email de teste (sem /api);
 * - s: as definições (recipients, days_before, send_hour, last_run, email_configured);
 * - daysHint: a explicação debaixo do campo dos dias; notice, extraFields e extraButtons: o que a área acrescenta ao formulário;
 * - rules: [[título, texto], …] para «Quando saem os avisos»;
 * - rows: os últimos avisos, [{ when, what (html), to, status, error, test }]; after: cartões no fim da página.
 */
export function renderAvisos(cfg) {
  const s = cfg.s;
  return html`<div class="page-head">
    <div><span class="pill">${cfg.area}</span><h1>Avisos</h1><p class="sub">${cfg.sub}</p></div>
  </div>
  <div class="two">
    <section class="card">
      <div class="card-h"><h2>Avisos por email</h2>${s.email_configured ? html`<span class="st done">${icon('check')}Envio configurado</span>` : html`<span class="st warn">${icon('alert')}Envio por configurar</span>`}</div>
      <form class="card-b" id="avisosForm" data-path="${cfg.path}" novalidate>
        ${cfg.notice || ''}
        ${field('Enviar para', 'recipients', { value: s.recipients, hint: 'Vários endereços separados por vírgulas.', attrs: 'autocomplete="email" autocapitalize="none" spellcheck="false"' })}
        <div class="form-grid">
          ${field('Dias de aviso', 'days_before', { value: s.days_before.join(', '), hint: cfg.daysHint, attrs: 'inputmode="numeric" autocomplete="off"' })}
          ${field('Hora de envio', 'send_hour', { value: s.send_hour, options: HOURS, hint: 'Hora de Lisboa.' })}
        </div>
        ${cfg.extraFields || ''}
        <p class="form-error" hidden></p>
        <div class="detail-acts">
          <button class="btn btn-primary" type="submit">${icon('check', 'ico sm')}Guardar</button>
          <button class="btn btn-ghost" type="button" data-action="avisos-test" data-path="${cfg.testPath}" data-to="${s.recipients}">${icon('send', 'ico sm')}Enviar email de teste</button>
          ${cfg.extraButtons || ''}
        </div>
      </form>
    </section>
    <section class="card">
      <div class="card-h"><h2>Quando saem os avisos</h2></div>
      <div class="card-b"><dl class="kv">
        ${cfg.rules.map(([dt, dd]) => html`<dt>${dt}</dt><dd>${dd}</dd>`)}
        <dt>Remetente</dt><dd>${FROM}</dd>
        <dt>Última verificação</dt><dd>${s.last_run ? at(s.last_run) : 'Ainda não houve'}</dd>
      </dl></div>
    </section>
  </div>
  <div class="section-title"><h2>Últimos avisos</h2></div>
  <section class="card">${cfg.rows.length ? html`<table class="avisos-log">
    <thead><tr><th scope="col">Quando</th><th scope="col">Aviso</th><th scope="col">Para</th><th scope="col">Estado</th></tr></thead>
    <tbody>${cfg.rows.map(r => {
      const [cls, label] = STATUS[r.status] || ['mute', r.status];
      return html`<tr>
        <th scope="row" class="num">${at(r.when)}</th>
        <td class="al-what">${r.test ? html`<span class="al-test">${icon('send', 'ico sm')}Email de teste</span>` : r.what}${r.error ? html`<small class="err">${r.error}</small>` : ''}</td>
        <td class="al-to">${r.to || ''}</td>
        <td class="al-state"><span class="st ${cls}">${label}</span></td>
      </tr>`;
    })}</tbody></table>` : html`<p class="empty">Ainda não saiu nenhum aviso.</p>`}</section>
  ${cfg.after || ''}`;
}

/* ---------- guardar e email de teste (os mesmos nas três áreas) ---------- */

let show = async () => {};
export function initAvisos(fn) { show = fn; }

export const avisosActions = {
  'avisos-test': async el => {
    // O email de teste vai para os endereços guardados: se foram mudados no campo, guarda-se primeiro.
    const typed = document.querySelector('#avisosForm [name=recipients]')?.value;
    if (typed != null && !sameRecipients(typed, el.dataset.to)) return toast('Guarde primeiro os endereços novos: o email de teste vai para os que estão guardados.', true);
    el.disabled = true;
    try { await api(el.dataset.path, { method: 'POST' }); toast(`Email de teste enviado para ${el.dataset.to}.`); }
    catch (err) { toast(err.message, true); }
    finally { el.disabled = false; show({ keepScroll: true }); }
  },
};

export async function avisosSubmit(e) {
  if (e.target.id !== 'avisosForm') return false;
  e.preventDefault();
  const form = e.target, btn = form.querySelector('[type=submit]'), box = form.querySelector('.form-error');
  btn.disabled = true;
  box.hidden = true;
  try {
    await api(form.dataset.path, { method: 'PUT', body: Object.fromEntries(new FormData(form)) });
    toast('Avisos guardados.');
    show({ keepScroll: true });
  } catch (err) { box.textContent = err.message; box.hidden = false; }
  finally { btn.disabled = false; }
  return true;
}
