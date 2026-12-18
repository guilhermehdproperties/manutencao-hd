// Página inicial (#inicio), a mesma para todos: a saudação, o que precisa de atenção nas áreas da pessoa e um cartão por
// área (com os números principais e os atalhos para as páginas dessa área). Os números vêm de /api/inicio, só das áreas
// a que a pessoa tem acesso.
import { html, icon, eur, plural, firstName } from './core.js';
import { fmtDate, longDate, hourLisbon, MONTHS } from './dates.js';
import { AREAS, areasFor, seesHouses } from './areas.js';
import { eur0 } from './views-quotes.js';
import { TYPE_ICONS, typePage } from './financas/painel.js';

// Tom de cada área (oklch), no ícone e no fundo de cada cartão: só identifica a área, ao lado do nome.
const HUES = { manutencao: 226, frota: 285, conformidade: 178, rh: 345, financas: 70 };
const ABOUT = {
  manutencao: 'Tarefas, orçamentos e fornecedores',
  frota: 'Veículos, prazos, combustível e custos',
  conformidade: 'Verificações das casas e seguros',
  rh: 'Trabalhadores e medicina do trabalho',
  financas: 'Gastos, rendas e casas à comissão',
};

const monthName = ym => MONTHS[+ym.slice(5, 7) - 1];
const nf = new Intl.NumberFormat('pt-PT');
const kmText = n => `${nf.format(n)} km`;
// "04/12".
const dayMonth = s => fmtDate(s).slice(0, 5);
// A palavra sem o número: "tarefa" ou "tarefas".
const word = (n, one, many) => (n === 1 ? one : many);
const hourGreeting = h => (h >= 6 && h < 12 ? 'Bom dia' : h >= 12 && h < 20 ? 'Boa tarde' : 'Boa noite');

// O que precisa de atenção: [{ area, level ('crit', 'warn' ou 'info'), text, href }], o mais urgente primeiro.
function attention(s, d) {
  const out = [];
  const add = (area, level, text, href) => out.push({ area, level, text, href });
  const m = d.manutencao, f = d.frota, c = d.conformidade, r = d.rh, fin = d.financas;
  if (m?.late) add('manutencao', 'crit', `${plural(m.late, 'tarefa', 'tarefas')} em atraso`, '#tarefas');
  if (f?.crit) add('frota', 'crit', `${plural(f.crit, 'prazo vencido', 'prazos vencidos')} na frota`, '#frota/prazos');
  if (c?.urgente) add('conformidade', 'crit', `${plural(c.urgente, 'casa', 'casas')} com problemas urgentes`, '#alojamentos/casas');
  if (r?.urgent) add('rh', 'crit', `${plural(r.urgent, 'pessoa', 'pessoas')} com a medicina do trabalho em falta ou em atraso`, '#rh/trabalhadores');
  if (f?.warn) add('frota', 'warn', `${plural(f.warn, 'prazo', 'prazos')} da frota esta semana`, '#frota/prazos');
  if (r?.confirmar) add('rh', 'warn', `${plural(r.confirmar, 'consulta marcada', 'consultas marcadas')} por confirmar`, '#rh');
  if (fin) {
    const p = fin.prev, miss = [p.rentMissing ? plural(p.rentMissing, 'contrato', 'contratos') : '', p.comMissing ? plural(p.comMissing, 'casa à comissão', 'casas à comissão') : ''].filter(Boolean);
    if (miss.length) add('financas', 'warn', `Faturação de ${monthName(p.ym)} por preencher: ${miss.join(' e ')}`, `#financas/${p.rentMissing ? 'rendas' : 'comissao'}/${p.ym}`);
    const days = Math.round((Date.parse(fin.pay.date) - Date.parse(d.today)) / 864e5);
    if (fin.pay.count && days <= 7) add('financas', 'info', `Rendas de ${monthName(fin.pay.ym)} a pagar até ${fmtDate(fin.pay.date)}: ${eur(fin.pay.total)}`, `#financas/rendas${fin.pay.ym === d.today.slice(0, 7) ? '' : `/${fin.pay.ym}`}`);
  }
  if (m?.today) add('manutencao', 'info', `${plural(m.today, 'tarefa', 'tarefas')} para hoje`, '#calendario');
  return out;
}

const LEVEL = { crit: ['crit', 'Urgente'], warn: ['warn', 'A tratar'] };

function attentionCard(list, s) {
  if (!list.length) {
    return html`<section class="card home-calm"><span class="hm-ico">${icon('check-circle')}</span>
      <div><h2>Está tudo em dia</h2><p>Nada em atraso nem urgente ${areasFor(s).length > 1 ? 'nas suas áreas' : 'na sua área'}.</p></div></section>`;
  }
  return html`<section class="card home-attn">
    <div class="card-h"><h2>Precisa de atenção</h2><span class="meta">${plural(list.length, 'assunto', 'assuntos')}</span></div>
    <ul class="ha-list">${list.map(x => html`<li><a class="ha-row" href="${x.href}" style="--h:${HUES[x.area]}">
      <span class="ha-ico" aria-hidden="true">${icon(AREAS[x.area].icon, 'ico sm')}</span>
      <span class="ha-t"><b>${x.text}</b><small>${AREAS[x.area].label}</small></span>
      ${LEVEL[x.level] ? html`<span class="st ${LEVEL[x.level][0]}">${LEVEL[x.level][1]}</span>` : ''}
      ${icon('chevron-right', 'ico sm ha-go')}</a></li>`)}</ul>
  </section>`;
}

// Um número do cartão: o valor e o que é. level: realça o valor (em atraso, a tratar) quando não é zero.
const stat = (value, label, level = '', zero = false) => html`<div class="hc-stat${zero ? ' is-zero' : level ? ` is-${level}` : ''}"><b>${value}</b><span>${label}</span></div>`;
const num = (n, label, level = '') => stat(n, label, n ? level : '', !n);

// Lista curta de um cartão (as 3 primeiras coisas a tratar): linhas [marca, título, linha de baixo, endereço]. A marca é
// uma data ou uma hora ({ text }) ou um ícone ({ icon }), com cls para a cor (is-crit, is-warn, is-soon).
function miniList(rows) {
  if (!rows.length) return '';
  return html`<ul class="hc-list${rows[0][0].icon ? ' is-ico' : ''}">${rows.map(([mark, title, sub, href]) => html`<li><a href="${href}">
    ${mark.icon ? html`<span class="hl-mark ${mark.cls || ''}" aria-hidden="true">${icon(mark.icon, 'ico sm')}</span>` : html`<span class="hl-mark ${mark.cls || ''}">${mark.text}</span>`}
    <b>${title}</b>${sub ? html`<small>${sub}</small>` : ''}</a></li>`)}</ul>`;
}

// Prazo da frota: "venceu a 04/12/2026", "passou dos 120 000 km", "até 20/01/2027 ou aos 120 000 km".
function fleetWhen(x, today) {
  const date = x.due_date && fmtDate(x.due_date), kms = x.due_km != null && kmText(x.due_km);
  if (x.key === 'crit') return x.due_date && x.due_date < today ? `venceu a ${date}` : `passou dos ${kms}`;
  return [date && `até ${date}`, kms && `aos ${kms}`].filter(Boolean).join(' ou ');
}
const FLEET_MARK = { crit: ['alert', 'is-crit'], warn: ['clock', 'is-warn'], soon: ['cal-clock', 'is-soon'] };
const HR_MARK = { falta: ['alert', 'is-crit'], atraso: ['alert', 'is-crit'], confirmar: ['clock', 'is-warn'], breve: ['cal-clock', 'is-warn'] };
function hrWhen(x) {
  if (x.state === 'falta') return 'Sem consulta registada';
  if (!x.date) return x.state === 'atraso' ? 'Consulta em atraso' : x.state === 'confirmar' ? 'Consulta por confirmar' : 'Consulta em breve';
  return { atraso: `Consulta em atraso desde ${fmtDate(x.date)}`, confirmar: `Consulta de ${fmtDate(x.date)} por confirmar`, breve: `Próxima consulta até ${fmtDate(x.date)}` }[x.state];
}

function cards(s, d) {
  const out = [];
  const m = d.manutencao;
  if (m) {
    const quotes = Object.values(m.quotes).reduce((a, n) => a + n, 0);
    out.push(['manutencao', '#calendario', [num(m.late, 'em atraso', 'crit'), num(m.today, 'para hoje', 'brand'), num(quotes, word(quotes, 'orçamento em curso', 'orçamentos em curso'))],
      miniList(m.next.map(t => [t.due_date < d.today ? { text: dayMonth(t.due_date), cls: 'is-crit' } : { text: t.due_time ? t.due_time.slice(0, 5) : 'Hoje' }, t.title, t.house, `#tarefa-${t.id}`])),
      [['#tarefas', 'Tarefas'], ['#orcamentos', 'Orçamentos'], s.areas.has('conformidade') ? null : ['#verificacoes', 'Verificações']].filter(Boolean)]);
  }
  const f = d.frota;
  if (f) out.push(['frota', '#frota', [num(f.crit, word(f.crit, 'prazo vencido', 'prazos vencidos'), 'crit'), num(f.warn, 'esta semana', 'warn'), num(f.vehicles, word(f.vehicles, 'veículo em uso', 'veículos em uso'))],
    miniList(f.next.map(x => [{ icon: FLEET_MARK[x.key][0], cls: FLEET_MARK[x.key][1] }, x.task, `${x.name} · ${fleetWhen(x, d.today)}`, `#frota/veiculo-${x.vid}`])),
    [['#frota/prazos', 'Prazos'], ['#frota/veiculos', 'Veículos'], ['#frota/combustivel', 'Combustível']]]);
  const c = d.conformidade;
  if (c) out.push(['conformidade', '#alojamentos', [num(c.urgente, word(c.urgente, 'casa urgente', 'casas urgentes'), 'crit'), num(c.pendente, word(c.pendente, 'casa pendente', 'casas pendentes'), 'warn'), stat(`${c.conforme}/${c.total}`, 'casas conformes')],
    miniList(c.next.map(x => [{ icon: 'alert', cls: x.state === 'urgente' ? 'is-crit' : 'is-warn' }, x.name, x.more ? `${x.problem} e mais ${x.more}` : x.problem, `#alojamentos/casa-${x.id}`])),
    [['#alojamentos/casas', 'Conformidade'], ['#alojamentos/verificar', 'Verificar'], ['#alojamentos/seguros', 'Seguros']]]);
  const r = d.rh;
  if (r) out.push(['rh', '#rh', [num(r.urgent, 'em falta ou em atraso', 'crit'), num(r.confirmar, 'por confirmar', 'warn'), num(r.marcada, word(r.marcada, 'consulta marcada', 'consultas marcadas'))],
    miniList(r.next.map(x => [{ icon: HR_MARK[x.state][0], cls: HR_MARK[x.state][1] }, x.name, hrWhen(x), `#rh/trabalhador-${x.id}`])),
    [['#rh/trabalhadores', 'Trabalhadores'], ['#rh/avisos', 'Avisos']]]);
  const fin = d.financas;
  if (fin) {
    out.push(['financas', '#financas', [stat(eur0(fin.total), `gastos em ${monthName(fin.ym)}`), num(fin.prev.rentMissing, `${word(fin.prev.rentMissing, 'contrato', 'contratos')} sem faturação de ${monthName(fin.prev.ym)}`, 'warn'),
      stat(dayMonth(fin.pay.date), fin.pay.count ? `próximas rendas · ${eur0(fin.pay.total)}` : 'próximo pagamento das rendas')],
      miniList(fin.types.map(t => [{ icon: TYPE_ICONS[t.key] }, t.label, `${eur0(t.total)} · ${Math.round((t.total / fin.total) * 100)}% dos gastos de ${monthName(fin.ym)}`, typePage(t.key, a => s.areas.has(a))])),
      [['#financas/rendas', 'Casas com renda'], ['#financas/comissao', 'Casas à comissão']]]);
  }
  return out.map(([area, href, stats, extra, links]) => html`<article class="home-card" style="--h:${HUES[area]}">
    <div class="hc-head">
      <span class="hc-ico" aria-hidden="true">${icon(AREAS[area].icon)}</span>
      <div class="hc-name"><h2><a class="hc-main" href="${href}">${AREAS[area].label}</a></h2><p>${ABOUT[area]}</p></div>
      ${icon('arrow-right', 'ico sm hc-go')}
    </div>
    <div class="hc-stats">${stats}</div>
    ${extra}
    <nav class="hc-links" aria-label="${AREAS[area].label}">${links.map(([h, label]) => html`<a href="${h}">${label}</a>`)}</nav>
  </article>`);
}

export function renderHome(s) {
  const d = s.home, u = s.me.user;
  const list = attention(s, d);
  // As páginas que não são de nenhuma área, num último cartão (sem cor de área).
  const others = [
    seesHouses(s) ? [{ icon: 'home' }, 'Alojamentos', 'Todas as casas', '#casas'] : null,
    s.managesPeople ? [{ icon: 'users' }, 'Pessoas', 'Contas e acessos', '#pessoas'] : null,
    [{ icon: 'user' }, 'A minha conta', 'Palavra-passe e notificações', '#conta'],
  ].filter(Boolean);
  return html`<section class="home-hero">
      <p class="home-date">${longDate(d.today)}</p>
      <h1>${hourGreeting(hourLisbon())}, ${firstName(u.name)}</h1>
      <p class="sub">${areasFor(s).length > 1 ? 'O que precisa de atenção e o caminho para cada área.' : 'O que precisa de atenção e o caminho para as suas páginas.'}</p>
    </section>
    ${attentionCard(list, s)}
    <div class="home-grid">${cards(s, d)}
      <nav class="home-card is-plain" aria-label="Outras páginas">
        <div class="hc-head"><span class="hc-ico" aria-hidden="true">${icon('grid')}</span>
          <div class="hc-name"><h2>Outras páginas</h2><p>As que não são de nenhuma área</p></div></div>
        ${miniList(others)}
      </nav>
    </div>`;
}
