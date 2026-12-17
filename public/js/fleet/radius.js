// Faturas dos cartões de combustível da Radius (cartões BP). O browser lê o texto de cada PDF (com o pdf.js, em
// ./fuel-import.js) e dá-o aqui, página a página, como bocados de texto com a posição: { str, x, y, w }.
// Daqui sai o número, a data e o total da fatura e os movimentos de cada cartão (data, posto, produto, quantidade e
// valores), conferidos com os totais da própria fatura: se não baterem certo, a fatura não se carrega.
// Também é usado pelos testes (test/combustivel.test.js), com faturas inventadas.

const DATE = /^(\d{2})[/-](\d{2})[/-](\d{4})$/;
const TIME = /^\d{2}:\d{2}$/;
const ZONES = ['EDC Plug Plus', 'EDC BP', 'EDC 1'];

// "1.5723", "23,0", "1,234.56" → número; o resto → null.
export function numberOf(s) {
  const t = String(s).trim().replace(/%$/, '').trim();
  if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(t)) return Number(t.replace(/,/g, ''));
  if (/^-?\d+(?:[.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  return null;
}

const isoOf = s => { const m = String(s).trim().match(DATE); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const cents = n => Math.round(n * 100);

// Bocados de cada página em linhas (de cima para baixo), cada uma com os bocados da esquerda para a direita.
export function linesOf(pages) {
  const out = [];
  pages.forEach((items, page) => {
    const list = items.filter(it => String(it.str).trim()).map(it => ({ str: String(it.str).trim(), x: it.x, y: it.y, end: it.x + (it.w || 0) }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    let row = null;
    for (const it of list) {
      if (!row || Math.abs(row.y - it.y) > 2) { row = { page, y: it.y, items: [] }; out.push(row); }
      row.items.push(it);
    }
  });
  for (const r of out) r.items.sort((a, b) => a.x - b.x);
  return out;
}

const textOf = r => r.items.map(i => i.str).join(' ');
const after = (r, label) => {
  const i = r.items.findIndex(it => it.str.startsWith(label));
  if (i < 0) return null;
  const rest = r.items[i].str.slice(label.length).trim();
  return rest || r.items[i + 1]?.str || null;
};

// Colunas da tabela "Detalhes da transação", a partir da linha dos títulos (Data, Hora, Quilómetro ou Data Fim, ...).
function columnsOf(r) {
  const at = name => r.items.find(i => i.str === name) || r.items.find(i => i.str.startsWith(name));
  if (['Data', 'Hora', 'Detalhes', 'Zona', 'Produto', 'Quantidade', 'Preço'].some(n => !at(n))) return null;
  return {
    time: at('Hora').x, km: at('Quilómetro')?.x ?? null, plate: at('Matrícula')?.x ?? null, endDate: at('Data Fim')?.x ?? null,
    details: at('Detalhes').x, zone: at('Zona').x, product: at('Produto').x, numbers: at('Quantidade').x - 25,
    // Os números ficam encostados à direita do título da coluna.
    right: { qty: at('Quantidade').end, price: at('Preço').end, net: at('Valor total')?.end ?? null, rate: at('IVA')?.end ?? null,
      vat: at('IVA EUR')?.end ?? null, total: at('Montante')?.end ?? null },
  };
}

// Números de uma linha, cada um na coluna cujo título termina mais perto do fim dele.
function amountsOf(r, cols) {
  const out = {};
  for (const it of r.items) {
    if (it.x < cols.numbers) continue;
    const n = numberOf(it.str);
    if (n === null) continue;
    let best = null, gap = Infinity;
    for (const [k, edge] of Object.entries(cols.right)) {
      if (edge == null || out[k] !== undefined) continue;
      const d = Math.abs(edge - it.end);
      if (d < gap) { gap = d; best = k; }
    }
    if (best && gap < 14) out[best] = n;
  }
  return out;
}

// Texto das colunas de texto de uma linha de movimento (entre a hora e os números).
function cellsOf(r, cols) {
  const cell = (from, to) => r.items.filter(i => i.x >= from - 6 && i.x < to - 6).map(i => i.str).join(' ').trim();
  const c = {
    place: cell(cols.details, cols.zone),
    zone: cell(cols.zone, cols.product),
    product: cell(cols.product, cols.numbers + 25),
    name: cols.plate != null ? cell(cols.plate, cols.details) : '',
    km: cols.km != null ? numberOf(cell(cols.km, cols.plate ?? cols.details)) : null,
    end: cols.endDate != null ? cell(cols.endDate, cols.details) : '',
  };
  // A zona às vezes traz colado o início do produto ("EDC Plug Plus P").
  const z = ZONES.find(name => c.zone.startsWith(name));
  if (z) c.zone = z;
  return c;
}

// Produtos que são combustível ou carregamento (o resto da fatura são taxas e serviços, que ficam de fora).
export function fuelKind(product) {
  const p = String(product || '');
  if (/charge|kwh|carregamento|el[eé]tric/i.test(p)) return 'eletricidade';
  if (/ad\s*-?\s*blue/i.test(p)) return 'adblue';
  if (/diesel|gas[oó]leo|gasolina|gpl|petrol|unleaded|super/i.test(p)) return 'combustivel';
  return null;
}

export function parseRadius(pages) {
  const inv = { number: null, date: null, client: null, total: null, cards: [], problems: [] };
  let cols = null, section = null, page = -1, pending = [], last = null;
  for (const r of linesOf(pages)) {
    // Cada página começa pelo cabeçalho da fatura; os movimentos só contam depois do título da tabela dessa página.
    if (r.page !== page) { page = r.page; section = null; cols = null; last = null; }
    const t = textOf(r);
    if (!inv.number) inv.number = after(r, 'FATURA Nº');
    if (!inv.date) inv.date = isoOf(after(r, 'Data da Fatura') || '');
    if (!inv.client) { const c = after(r, 'Código Cliente'); if (c && /^[A-Z]{2}\d+$/.test(c)) inv.client = c; }
    if (inv.total === null) {
      const lab = r.items.findIndex(i => i.str === 'Total (EUR)');
      const n = lab < 0 ? undefined : r.items.slice(lab + 1).map(i => numberOf(i.str)).find(v => v !== null);
      if (n !== undefined) inv.total = n;
    }
    if (t.includes('Detalhes da transação')) { section = 'head'; continue; }
    if (/Resumo do [Pp]roduto/.test(t)) { section = 'summary'; continue; }
    if (section === 'summary') {
      if (inv.summaryTotal === undefined && r.items.some(i => i.str.startsWith('Total de Fatura'))) {
        const nums = r.items.map(i => numberOf(i.str)).filter(n => n !== null);
        if (nums.length) inv.summaryTotal = nums.at(-1);
      }
      continue;
    }
    if (section === 'head') {
      const c = columnsOf(r);
      if (c) { cols = c; section = 'rows'; }
      continue;
    }
    if (section !== 'rows') continue;
    const first = r.items[0];
    if (first.str.startsWith('Número do Cartão')) {
      const code = after(r, 'Número do Cartão:') ?? '';
      inv.cards.push({ code: /^\d{3,}-/.test(code) ? code : '', ...amountsOf(r, cols), rows: pending });
      pending = []; last = null;
      continue;
    }
    const date = first.x < cols.time - 5 ? isoOf(first.str) : null;
    const a = amountsOf(r, cols);
    if (date || a.qty !== undefined || a.total !== undefined) {
      const c = cellsOf(r, cols);
      last = {
        date, time: date && TIME.test(r.items[1]?.str || '') ? r.items[1].str : null,
        place: c.place, zone: c.zone, product: c.product, name: c.name, km: c.km ? Math.round(c.km) : null, end: c.end || null,
        qty: a.qty ?? 0, price: a.price ?? 0, net: a.net ?? 0, rate: a.rate ?? 0, vat: a.vat ?? 0, total: a.total ?? 0, y: r.y,
      };
      pending.push(last);
      continue;
    }
    // Continuação da linha anterior (texto partido em duas linhas), logo por baixo.
    if (last && last.y - r.y < 14) {
      const c = cellsOf(r, cols);
      if (c.place) last.place = `${last.place} ${c.place}`.trim();
      if (c.product) last.product = `${last.product} ${c.product}`.trim();
    }
  }
  if (pending.length) inv.problems.push(`${pending.length} ${pending.length === 1 ? 'movimento sem cartão' : 'movimentos sem cartão'}`);
  if (inv.total === null && inv.summaryTotal !== undefined) inv.total = inv.summaryTotal;
  for (const c of inv.cards) for (const m of c.rows) delete m.y;
  return check(inv);
}

// Confere as contas: os movimentos de cada cartão com o total do cartão e os cartões com o total da fatura.
function check(inv) {
  if (!inv.number) inv.problems.push('Não se encontrou o número da fatura');
  if (!inv.date) inv.problems.push('Não se encontrou a data da fatura');
  if (inv.total === null) inv.problems.push('Não se encontrou o total da fatura');
  let sum = 0;
  for (const c of inv.cards) {
    const rows = c.rows.reduce((a, m) => a + cents(m.total), 0);
    const total = cents(c.total ?? 0);
    if (rows !== total) inv.problems.push(`Cartão ${c.code || '(taxas)'}: os movimentos somam ${(rows / 100).toFixed(2)} e o cartão ${(total / 100).toFixed(2)}`);
    sum += total;
  }
  if (inv.total !== null && inv.cards.length && sum !== cents(inv.total)) {
    inv.problems.push(`Os cartões somam ${(sum / 100).toFixed(2)} e a fatura ${inv.total.toFixed(2)}`);
  }
  if (inv.summaryTotal !== undefined && inv.total !== null && cents(inv.summaryTotal) !== cents(inv.total)) {
    inv.problems.push('O total da fatura não é o mesmo nas duas páginas');
  }
  delete inv.summaryTotal;
  return inv;
}

// Cartão impresso na fatura: "00022-000000/AA00BB" → número "00022-000000" e nome "AA00BB"; "30001-EQUIPA TESTE" → "30001" e "EQUIPA TESTE".
export function cardParts(code) {
  const s = String(code || '').trim();
  const m = s.match(/^([\d-]+?)\/(.+)$/) || s.match(/^(\d+)-(.+)$/);
  return m ? { number: m[1], name: m[2].trim() } : { number: s, name: s };
}

// Matrícula escrita no cartão ("AA00BB", "11-CC-22") → a do veículo com as mesmas letras e números, se houver.
export const plateKey = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function vehicleForCard(code, vehicles) {
  const key = plateKey(cardParts(code).name);
  if (key.length !== 6) return null;
  return vehicles.find(v => plateKey(v.plate) === key) || null;
}

// O que se grava de uma fatura lida: só os movimentos de combustível e carregamentos, com o cartão de cada um.
export function fuelOf(inv) {
  const moves = [];
  for (const c of inv.cards) {
    for (const m of c.rows) {
      const kind = fuelKind(m.product);
      if (!kind || !m.date) continue;
      moves.push({ card: c.code, kind, date: m.date, time: m.time, place: m.place || null, product: m.product, qty: m.qty, price: m.price,
        net: m.net, vat: m.vat, total: m.total, km: m.km || null });
    }
  }
  const fuelTotal = moves.reduce((a, m) => a + cents(m.total), 0) / 100;
  return { number: inv.number, date: inv.date, client: inv.client, total: inv.total, fuel_total: fuelTotal, moves };
}
