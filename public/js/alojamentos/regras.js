// Alojamentos: o que se verifica em cada casa (documentação e o que tem de estar na casa), o seguro de cada casa
// e o estado da casa (urgente, pendente, por verificar ou conforme).
// Partilhado entre o browser e o servidor, sem base de dados, para poder ser testado à parte.
import { houseCover, MANDATORY } from '../seguros/regras.js';

// Sem acentos nem maiúsculas (também corre no servidor, sem o resto do browser).
const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const GROUPS = { doc: 'Documentação', casa: 'Na casa' };

// Estados que se marcam à mão. Sem estado = por verificar.
export const STATUS = {
  ok: { label: 'OK', cls: 'done', ico: 'check' },
  falta: { label: 'Em falta', cls: 'open', ico: 'x' },
  corrigir: { label: 'A corrigir', cls: 'warn', ico: 'alert' },
  na: { label: 'Não se aplica', short: 'N/A', cls: 'mute', ico: 'minus' },
};
export const UNKNOWN = { label: 'Por verificar', cls: 'none', ico: 'circle' };
const MANUAL = Object.keys(STATUS);

/**
 * Itens pela ordem do Excel de conformidade. A documentação só a vê e marca quem tem a área Conformidade e seguros;
 * o que está na casa vê-o e marca-o toda a gente (equipa incluída). `urgent`: em falta ou a corrigir deixa a casa urgente.
 * O seguro não se marca como os outros: o estado vem das apólices; sem apólice, só se pode marcar "em falta".
 */
export const ITEMS = [
  { key: 'registo_al', label: 'Registo AL', short: 'Registo AL', group: 'doc', urgent: true },
  { key: 'seguro', label: 'Seguro multirriscos', short: 'Seguro', group: 'doc', urgent: true, manual: ['falta'] },
  { key: 'livro_reclamacoes', label: 'Livro de reclamações', short: 'Livro recl.', group: 'doc', urgent: true },
  { key: 'livro_online', label: 'Livro de reclamações online', short: 'Livro online', group: 'doc' },
  { key: 'siba', label: 'SIBA', short: 'SIBA', group: 'doc', hint: 'Comunicação dos hóspedes estrangeiros' },
  { key: 'sinaletica', label: 'Sinalética', short: 'Sinalética', group: 'casa' },
  { key: 'placa_al', label: 'Placa AL', short: 'Placa AL', group: 'casa' },
  { key: 'extintor', label: 'Extintor', short: 'Extintor', group: 'casa', urgent: true },
  { key: 'sinal_extintor', label: 'Sinal do extintor', short: 'Sinal extintor', group: 'casa' },
  { key: 'manta', label: 'Manta de incêndio', short: 'Manta', group: 'casa', urgent: true },
  { key: 'sinal_manta', label: 'Sinal da manta', short: 'Sinal manta', group: 'casa' },
  { key: 'primeiros_socorros', label: 'Caixa de primeiros socorros', short: '1.º socorros', group: 'casa', urgent: true },
  { key: 'sinal_primeiros_socorros', label: 'Sinal dos primeiros socorros', short: 'Sinal 1.º soc.', group: 'casa' },
  { key: 'sinal_112', label: 'Sinal 112', short: 'Sinal 112', group: 'casa' },
  { key: 'sinal_nao_fumar', label: 'Sinal de não fumar', short: 'Não fumar', group: 'casa' },
  { key: 'livro_informacoes', label: 'Livro de informações', short: 'Livro info.', group: 'casa' },
].map(it => ({ ...it, urgent: Boolean(it.urgent), manual: it.manual || MANUAL }));

export const ITEM = Object.fromEntries(ITEMS.map(it => [it.key, it]));
export const TEAM_ITEMS = ITEMS.filter(it => it.group === 'casa').map(it => it.key);

// Itens que cada pessoa vê: com a área Conformidade e seguros, tudo; as outras contas, só o que está na casa.
export const itemsFor = full => (full ? ITEMS : ITEMS.filter(it => it.group === 'casa'));
export const canMark = (full, key) => Boolean(ITEM[key]) && (full || ITEM[key].group === 'casa');

// Tamanho da placa AL de cada casa (coluna `al_plate` da casa: pequena ou grande; vazio = por indicar). É um dado da
// casa: escolhe-se na janela da casa e ao verificar a Placa AL (a equipa também). Não conta para o estado da casa.
export const PLATE_ITEM = 'placa_al';
export const PLATES = { pequena: 'Pequena', grande: 'Grande' };
export const plateText = v => (PLATES[v] ? `Placa ${PLATES[v].toLowerCase()}` : 'Tamanho por indicar');

// «Tudo OK» numa casa: os itens que se marcam OK (o seguro não, porque vem das apólices). Passam a OK os que estão
// por verificar, em falta ou a corrigir; os que estão OK ou «não se aplica» ficam como estão. `checks`: Map item → { status }.
export const ALL_OK_ITEMS = ITEMS.filter(it => it.manual.includes('ok')).map(it => it.key);
export const toMarkOk = checks => ALL_OK_ITEMS.filter(k => !['ok', 'na'].includes(checks.get(k)?.status));

/* ---------- seguro de cada casa ---------- */

// `level`: o que o seguro conta para o estado da casa.
export const INSURANCE = {
  falta: { label: 'Em falta', cls: 'open', level: 'urgente' },
  expirado: { label: 'Expirado', cls: 'open', level: 'urgente' },
  por_registar: { label: 'Renovação por registar', cls: 'warn', level: 'pendente' },
  a_acabar: { label: 'Acaba em breve', cls: 'warn', level: 'ok' },
  valido: { label: 'Válido', cls: 'done', level: 'ok' },
  por_verificar: { label: 'Por verificar', cls: 'none', level: 'por_verificar' },
};

/**
 * Seguro obrigatório (multirriscos com RC) de uma casa hoje. Com apólice ativa, o estado vem dela:
 * válido, a acabar (15 dias ou menos), renovação por registar (passou o fim de uma que se renova sozinha),
 * expirado (acabou e não se renova sozinha). Sem apólice ativa: em falta se já teve uma (terminada) ou se alguém
 * marcou "em falta"; senão, por verificar. `mark` é a marca manual do item "seguro" ({ status, note }).
 */
export function insuranceOf(houseId, policies, mark, today) {
  const c = houseCover(houseId, policies, today);
  if (c.policy) {
    const state = c.status === 'ok' ? 'valido' : c.status === 'a_renovar' ? 'a_acabar' : c.status === 'por_registar' ? 'por_registar'
      : c.left < 0 ? 'expirado' : 'falta'; // a única apólice ainda não começou: hoje não há seguro
    return { state, policy: c.policy, left: c.left };
  }
  // had: a casa já teve uma apólice (terminada); note: a nota da marca (por exemplo, vinda do Excel).
  const had = policies.some(p => p.house_id === houseId && p.type === MANDATORY);
  return { state: had || mark?.status === 'falta' ? 'falta' : 'por_verificar', policy: null, left: null, had, note: mark?.note || null };
}

/* ---------- estado de cada casa ---------- */

export const HOUSE_STATES = {
  urgente: { label: 'Urgente', cls: 'open', sub: 'seguro, registo, livro de reclamações ou segurança' },
  pendente: { label: 'Pendente', cls: 'warn', sub: 'outras coisas em falta ou a corrigir' },
  por_verificar: { label: 'Por verificar', cls: 'none', sub: 'ainda há itens por verificar' },
  conforme: { label: 'Conforme', cls: 'done', sub: 'tudo verificado e em ordem' },
};
export const STATE_ORDER = Object.keys(HOUSE_STATES);

// Problema (em falta ou a corrigir) de um item: o estado que conta, ou null.
const problem = (key, checks, insurance) => {
  if (key === 'seguro') return INSURANCE[insurance.state].level === 'urgente' || insurance.state === 'por_registar' ? insurance.state : null;
  const s = checks.get(key)?.status;
  return s === 'falta' || s === 'corrigir' ? s : null;
};

/**
 * Estado de uma casa: urgente (algum item urgente em falta ou a corrigir, ou o seguro expirado ou em falta),
 * pendente (outros itens em falta ou a corrigir, ou a renovação do seguro por registar), por verificar
 * (sem problemas, mas com itens por verificar) ou conforme. `checks`: Map item → { status, note }.
 * Devolve também os itens urgentes, os pendentes e os que estão por verificar.
 */
export function houseState(checks, insurance) {
  const urgent = [], pending = [], unknown = [];
  for (const it of ITEMS) {
    const p = problem(it.key, checks, insurance);
    if (p) ((it.urgent && p !== 'por_registar') ? urgent : pending).push({ key: it.key, status: p });
    else if (it.key === 'seguro' ? insurance.state === 'por_verificar' : !checks.get(it.key)?.status) unknown.push(it.key);
  }
  const state = urgent.length ? 'urgente' : pending.length ? 'pendente' : unknown.length ? 'por_verificar' : 'conforme';
  return { state, urgent, pending, unknown };
}

// Estado de um item numa casa, para mostrar: { cls, label, ico } (o seguro com o estado vindo das apólices).
export function itemView(key, checks, insurance) {
  if (key === 'seguro') {
    const s = INSURANCE[insurance.state];
    return { status: insurance.state, cls: s.cls, label: s.label, ico: s.cls === 'done' ? 'check' : s.cls === 'open' ? 'x' : s.cls === 'warn' ? 'alert' : 'circle' };
  }
  const st = checks.get(key)?.status || null;
  return { status: st, ...(st ? STATUS[st] : UNKNOWN) };
}

// Frase curta de um problema: "Extintor em falta", "Placa AL a corrigir", "Seguro expirado".
export function problemText({ key, status }) {
  const it = ITEM[key];
  if (key === 'seguro') return { falta: 'Seguro em falta', expirado: 'Seguro expirado', por_registar: 'Renovação do seguro por registar' }[status] || it.label;
  return `${it.label} ${status === 'falta' ? 'em falta' : 'a corrigir'}`;
}

/* ---------- todas as casas ---------- */

/**
 * Estado de todas as casas em uso (as arquivadas não contam).
 * `d`: { today, houses, policies, checks } como vêm do servidor. Devolve [{ h, checks, insurance, ...houseState }].
 */
export function buildHouses(d) {
  const byHouse = checksByHouse(d.checks || []);
  const policies = d.policies || [];
  return d.houses.filter(h => h.active).map(h => {
    const checks = byHouse.get(h.id) || new Map();
    const insurance = insuranceOf(h.id, policies, checks.get('seguro'), d.today);
    return { h, checks, insurance, ...houseState(checks, insurance) };
  });
}

export function checksByHouse(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.house_id)) out.set(r.house_id, new Map());
    out.get(r.house_id).set(r.item, r);
  }
  return out;
}

/**
 * Progresso de cada item: quantas casas OK, em falta, a corrigir, não se aplica e por verificar.
 * No seguro: válido e a acabar contam como OK; renovação por registar como a corrigir; expirado e em falta como em falta.
 */
export function itemProgress(rows, key) {
  const n = { ok: 0, falta: 0, corrigir: 0, na: 0, none: 0, total: rows.length };
  for (const r of rows) {
    if (key === 'seguro') {
      const s = r.insurance.state;
      n[s === 'valido' || s === 'a_acabar' ? 'ok' : s === 'por_registar' ? 'corrigir' : s === 'por_verificar' ? 'none' : 'falta']++;
    } else n[r.checks.get(key)?.status || 'none']++;
  }
  n.done = n.total - n.none;
  return n;
}

/* ---------- número de registo ---------- */

// "12345/AL", "12345/al", "12345 AL" e "12345" ficam "12345/AL"; outros formatos ficam como foram escritos.
export function cleanAlNumber(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  const m = s.match(/^(\d+)(?:\.0+)?\s*(?:\/\s*)?(?:AL)?$/i);
  return m ? `${m[1]}/AL` : s.slice(0, 40);
}

// Casas com o mesmo número de registo (em uso): Map número → [casas].
export function repeatedNumbers(houses) {
  const by = new Map();
  for (const h of houses) {
    if (!h.active || !h.al_number) continue;
    const k = fold(h.al_number).replace(/\s+/g, '');
    by.set(k, [...(by.get(k) || []), h]);
  }
  return new Map([...by].filter(([, list]) => list.length > 1));
}
