// Reservas da Avantio nas Finanças: os ficheiros «Reservas e comissões por portal» (CSV) e «Cancelamentos» (XLS), lidos
// no browser (./folhas.js) e guardados no servidor. Regras comuns ao browser, ao servidor e aos testes.
// Regras do negócio (pedido de 18/12/2026):
// - Cada reserva conta no mês da entrada (check-in).
// - O valor da reserva é o de antes da taxa da plataforma, com a limpeza: no ficheiro, o «Pendente de pagamento pela
//   agência» (o aluguer mais a limpeza). Tem IVA (6%, também sobre a limpeza): a faturação é esse valor sem o IVA.
// - A taxa da plataforma é a «Comissão do agente» do ficheiro. Fica para a casa a faturação menos a taxa.
// - Uma reserva cancelada conta só o que ficou com prova no ficheiro dos cancelamentos (o que o hóspede pagou, menos o
//   que se lhe devolveu, ou a penalização prevista), nunca mais do que o «Balanço»; também sem IVA, no mês da entrada que
//   estava prevista e sem taxa da plataforma (regra de 29/12/2026: ver cancelledKept).
// - Nas casas à comissão, a percentagem da HD Properties conta sobre a faturação menos a taxa da plataforma.
// Dos ficheiros só se guarda o que as contas precisam: nunca os nomes dos clientes e dos hóspedes nem o país.

/* ---------- ler as linhas dos ficheiros ---------- */

export const normText = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// "Aluguer sem IVA (€)" → "aluguer sem iva".
const headKey = s => normText(s).replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();

// Colunas de cada ficheiro (pelo nome do cabeçalho, sem acentos nem maiúsculas). As outras ficam de fora.
const COLUMNS = {
  ref: ['referencia reserva', 'referencia da reserva'],
  checkin: ['data check-in', 'check-in', 'data de entrada', 'entrada'],
  checkout: ['data check-out', 'check-out', 'data de saida', 'saida'],
  name: ['alojamento'],
  platform: ['agente/intermediario', 'agente', 'intermediario', 'portal'],
  rent: ['aluguer sem iva'],
  rent_vat: ['aluguer com iva'],
  commission: ['comissao do agente', 'comissao do portal', 'comissao'],
  pending: ['pendente de pagamento pela agencia'],
  booked: ['data de registo'],
  cancelled: ['data de cancelamento'],
  amount: ['montante'],
  paid: ['valor pago pelo turista'],
  penalty: ['penalizacao prevista por cancelamento', 'penalizacao'],
  refunded: ['valor reembolsado ao turista'],
  kept: ['balanco'],
};

export const KINDS = { reservas: 'Reservas e comissões', cancelamentos: 'Cancelamentos' };
// Erro de um ficheiro que não é das reservas nem dos cancelamentos da Avantio (a mensagem é para mostrar).
export class AvantioError extends Error {}

// Valor em euros: número da folha ou texto como "1.234,56", "1234.56", "-635,11", "1 234,56 €". Vazio ou inválido: null.
export function parseAmount(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/[€\s\u00a0]/g, '');
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
  else if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const pad = n => String(n).padStart(2, '0');
const validDay = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

// Dia AAAA-MM-DD: número de série do Excel ou texto "dd-mm-aaaa", "dd/mm/aaaa" ou "aaaa-mm-dd" (com ou sem horas).
export function parseDay(v, date1904 = false) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 1) return null;
    const t = new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + Math.floor(v) * 86400000);
    return validDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  if (m) return validDay(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})\b/);
  return m ? validDay(+m[1], +m[2], +m[3]) : null;
}

// Entidades de HTML que às vezes vêm nos nomes da Avantio ("&atilde;" em vez de "ã", "&amp;" em vez de "&").
const NAMED = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ordm: 'º', ordf: 'ª' };
const ACCENTS = { acute: '\u0301', grave: '\u0300', tilde: '\u0303', circ: '\u0302', uml: '\u0308', cedil: '\u0327' };
function entity(e) {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : null;
  }
  if (NAMED[e]) return NAMED[e];
  const m = e.match(/^([a-zA-Z])(acute|grave|tilde|circ|uml|cedil)$/);
  return m ? (m[1] + ACCENTS[m[2]]).normalize('NFC') : null;
}
export const cleanName = s => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => entity(e) ?? m).replace(/\s+/g, ' ').trim();

const text = (v, max) => { const s = cleanName(typeof v === 'number' ? String(v) : v); return s ? s.slice(0, max) : null; };
// Referência da reserva: o número da Avantio (às vezes vem como número da folha).
const refOf = v => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : null) : text(v, 40));
const REF_OK = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,39}$/;

// Reservas de cada carregamento: um ano da Avantio (alguns milhares) e os cancelamentos cabem. Cada reserva nova escreve 4 linhas
// na base de dados (com os índices), e o plano gratuito da Cloudflare só deixa escrever 100 000 por dia.
export const MAX_ITEMS = 15000;

// As linhas de um ficheiro da Avantio: { kind: 'reservas' ou 'cancelamentos', items, skipped }. Cada item só leva os
// campos das contas. skipped: linhas sem referência ou sem data de entrada (a linha dos totais não conta).
export function avantioRows({ rows, date1904 = false }) {
  const at = rows.slice(0, 15).findIndex(r => {
    const keys = (r || []).map(headKey);
    return COLUMNS.ref.some(k => keys.includes(k)) && keys.includes('alojamento');
  });
  if (at < 0) throw new AvantioError('Este ficheiro não parece ser das reservas nem dos cancelamentos da Avantio: não tem as colunas «Referência reserva» e «Alojamento».');
  const keys = rows[at].map(headKey);
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, names.map(n => keys.indexOf(n)).find(i => i >= 0) ?? -1]));
  const kind = col.cancelled >= 0 ? 'cancelamentos' : col.rent >= 0 || col.rent_vat >= 0 ? 'reservas' : null;
  if (!kind) throw new AvantioError('Este ficheiro da Avantio não tem os valores das reservas («Aluguer sem IVA») nem a data de cancelamento.');
  if (col.checkin < 0) throw new AvantioError('Este ficheiro não tem a coluna da data de entrada («Data check-in»).');
  const get = (r, k) => (col[k] >= 0 ? r[col[k]] ?? null : null);
  const items = [];
  let skipped = 0;
  for (const r of rows.slice(at + 1)) {
    if (!r || r.every(v => v === null || v === '')) continue;
    // A linha dos totais, no fim.
    if (/^total/i.test(String(r[0] ?? '').trim())) continue;
    const ref = refOf(get(r, 'ref'));
    const checkin = parseDay(get(r, 'checkin'), date1904);
    if (!ref || !REF_OK.test(ref) || !checkin) { skipped++; continue; }
    const base = { ref, name: text(get(r, 'name'), 120) || 'Sem alojamento', checkin, checkout: parseDay(get(r, 'checkout'), date1904), platform: text(get(r, 'platform'), 60) || '' };
    if (kind === 'reservas') {
      const rentVat = parseAmount(get(r, 'rent_vat'));
      items.push({ ...base, rent: parseAmount(get(r, 'rent')) ?? rentVat, rent_vat: rentVat, commission: parseAmount(get(r, 'commission')), pending: parseAmount(get(r, 'pending')) });
    } else {
      items.push({
        ...base, booked: parseDay(get(r, 'booked'), date1904), cancelled: parseDay(get(r, 'cancelled'), date1904) || checkin,
        amount: parseAmount(get(r, 'amount')), paid: parseAmount(get(r, 'paid')), penalty: parseAmount(get(r, 'penalty')),
        refunded: parseAmount(get(r, 'refunded')), kept: parseAmount(get(r, 'kept')),
      });
    }
  }
  return { kind, items, skipped };
}

/* ---------- fazer corresponder os alojamentos da Avantio às casas ---------- */

// Nome para comparar: sem acentos, maiúsculas, pontuação nem "by HD Properties" (e variantes) no fim.
export function nameKey(s) {
  return normText(cleanName(s)).replace(/\bby\s*hd\s*(properties|prope\w*)?\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}
// A parte antes de " - " ou de " (": "Casa da Serra V (402) - Centro" → "casa da serra v".
const baseKey = s => nameKey(String(s).split(/\s+[-–—]\s*|\s*\(/)[0]);

// A casa de um nome da Avantio. houses: [{ id, name, active }]. Devolve { how, house_id, options }:
// how: 'igual' (o mesmo nome), 'comeca' (um nome começa pelo outro), 'base' (a parte antes de " - " ou de " ("),
// 'parecido' (quase as mesmas palavras: precisa de confirmação), 'varias' (podem ser várias) ou 'nenhuma'.
// Entre várias que começam da mesma forma, fica a de nome mais comprido ("Casa do Vale II" e não "Casa do Vale").
export function matchHouse(name, houses) {
  const list = houses.map(h => ({ h, k: nameKey(h.name), b: baseKey(h.name) })).filter(x => x.k);
  const k = nameKey(name);
  if (!k) return { how: 'nenhuma', house_id: null, options: [] };
  const pick = (how, found, longest = false) => {
    if (!found.length) return null;
    const active = found.filter(x => x.h.active !== 0 && x.h.active !== false);
    let use = active.length ? active : found;
    if (longest && use.length > 1) {
      const max = Math.max(...use.map(x => x.k.length));
      use = use.filter(x => x.k.length === max);
    }
    return use.length === 1 ? { how, house_id: use[0].h.id, options: [] } : { how: 'varias', house_id: null, options: found.map(x => x.h.id) };
  };
  const b = baseKey(name);
  return pick('igual', list.filter(x => x.k === k))
    || pick('comeca', list.filter(x => k.startsWith(`${x.k} `) || x.k.startsWith(`${k} `)), true)
    || (b && pick('base', list.filter(x => x.b === b || x.k === b || x.k.startsWith(`${b} `) || b.startsWith(`${x.k} `)), true))
    || similar(k, list);
}

// Quase as mesmas palavras (pelo menos metade das palavras dos dois nomes, contadas juntas): só uma sugestão.
function similar(k, list) {
  const words = new Set(k.split(' '));
  const scored = list.map(x => {
    const w = new Set(x.k.split(' '));
    const common = [...words].filter(t => w.has(t)).length;
    return { x, s: common / new Set([...words, ...w]).size };
  }).filter(y => y.s >= 0.5).sort((a, c) => c.s - a.s);
  if (scored.length && (scored.length === 1 || scored[0].s > scored[1].s)) return { how: 'parecido', house_id: scored[0].x.h.id, options: [] };
  return { how: 'nenhuma', house_id: null, options: scored.slice(0, 3).map(y => y.x.h.id) };
}

// Correspondências que se aceitam sem perguntar (as outras mostram-se para confirmar ou escolher).
export const SURE = ['igual', 'comeca', 'base'];

/* ---------- juntar os ficheiros ---------- */

// Junta as linhas de vários ficheiros (os das reservas e os dos cancelamentos): uma reserva por referência. Um cancelamento
// junta os seus valores aos da reserva (que fica cancelada); a mesma reserva em dois ficheiros do mesmo tipo fica com a
// última. files: [{ kind, items }], como avantioRows.
export function mergeBookings(files) {
  const out = new Map();
  for (const f of files) {
    for (const x of f.items) {
      const prev = out.get(x.ref) || {};
      out.set(x.ref, { ...prev, ...x, platform: x.platform || prev.platform || '' });
    }
  }
  return [...out.values()];
}

/* ---------- contas ---------- */

// IVA do alojamento (%), também sobre a limpeza. Os valores das reservas no ficheiro têm-no; a faturação é sem ele.
export const VAT = 6;
const cents = v => Math.round((Number(v) || 0) * 100);
const euros = c => c / 100;
export const withoutVat = v => euros(Math.round(cents(v) / (1 + VAT / 100)));

// Valor da reserva antes da taxa da plataforma, com a limpeza e o IVA: o «Pendente de pagamento pela agência» (o aluguer
// mais a limpeza). Numa reserva já paga (toda ou em parte) o pendente fica menor e só se sabe o aluguer.
export const bookingGross = b => Math.max(Number(b.rent_vat ?? b.rent) || 0, Number(b.pending) || 0);
// Reservas de plataformas em que o ficheiro não traz a limpeza (o pendente é menor do que o aluguer).
export const withoutCleaning = b => !b.cancelled && !!b.platform && (Number(b.pending) || 0) < (Number(b.rent_vat ?? b.rent) || 0);

// Mês em que a reserva conta: o da entrada.
export const bookingMonth = b => String(b.checkin).slice(0, 7);

// O que conta de uma reserva cancelada: só o que tem prova no ficheiro — o que o hóspede pagou, menos o que se lhe
// devolveu (que vem negativo), ou a penalização prevista pela política de cancelamento —, nunca mais do que o «Balanço».
// Nos ficheiros da Avantio há cancelamentos feitos meses antes da entrada com o «Balanço» igual ao valor todo da reserva,
// sem nenhum pagamento nem penalização: esses não contam (por prudência, 29/12/2026). A mesma regra, em SQL, em
// worker/financas/reservas.js (KEPT).
export function cancelledKept(b) {
  const proof = Math.max(cents(b.paid) - Math.abs(cents(b.refunded)), cents(b.penalty));
  return euros(Math.max(0, Math.min(cents(b.kept), proof)));
}
// O que o «Balanço» de uma reserva cancelada tem a mais do que conta (sem prova no ficheiro).
export const keptWithoutProof = b => (b.cancelled ? euros(Math.max(0, cents(b.kept) - cents(cancelledKept(b)))) : 0);

// O valor com IVA que a reserva conta (cancelada: o que ficou com prova) e a taxa da plataforma (cancelada: nenhuma).
export const bookingValue = b => (b.cancelled ? cancelledKept(b) : Number(b.gross ?? bookingGross(b)) || 0);
export const bookingFee = b => (b.cancelled ? 0 : Number(b.commission) || 0);

// Contas de um grupo de reservas, a partir das somas do valor com IVA (gross) e das taxas das plataformas (fees):
// o IVA, a faturação (sem IVA) e o que fica depois da taxa.
export function bookingSums(gross, fees) {
  const revenue = withoutVat(gross);
  return { gross: euros(cents(gross)), vat: euros(cents(gross) - cents(revenue)), revenue, fees: euros(cents(fees)), left: euros(cents(revenue) - cents(fees)) };
}

// As mesmas contas de uma lista de reservas (na pré-visualização do carregamento), com quantas são e quantas canceladas.
export function bookingTotals(list) {
  const sums = bookingSums(euros(list.reduce((a, b) => a + cents(bookingValue(b)), 0)), euros(list.reduce((a, b) => a + cents(bookingFee(b)), 0)));
  return { count: list.filter(b => !b.cancelled).length, cancelled: list.filter(b => b.cancelled).length, ...sums };
}

// Nome da plataforma para mostrar: sem agente, é uma reserva direta.
export const platformName = p => (p ? p : 'Direta (sem plataforma)');
