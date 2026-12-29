// Folhas de cálculo lidas no browser (e no Node, nos testes), sem bibliotecas: CSV (separador ";", "," ou tabulação), XLS
// (o formato antigo do Excel, em que a Avantio exporta os cancelamentos), XLSX e o «XLS» que é uma página HTML com uma
// tabela (como o das reservas e comissões da Avantio). Lê-se só a primeira folha: uma lista de
// linhas, cada uma uma lista de células (texto, número ou null). As datas do Excel ficam números, como no próprio Excel
// (dias desde 30/12/1899; com date1904, desde 01/01/1904).
import { filesInZip, ZipError } from '../fleet/zip.js';

export class SheetError extends Error {}

const MAX_BYTES = 20 * 1024 * 1024;
const NOT_SHEET = 'Este ficheiro não é uma folha de cálculo (CSV, XLS ou XLSX).';

// bytes: Uint8Array com o ficheiro todo. { rows, date1904 }
export async function readSheet(bytes) {
  if (bytes.length > MAX_BYTES) throw new SheetError('O ficheiro é demasiado grande (no máximo 20 MB).');
  if (isCfb(bytes)) return readXls(bytes);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) return readXlsx(bytes);
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) throw new SheetError(NOT_SHEET); // %PDF
  const text = decodeText(bytes);
  if (text.includes('\u0000')) throw new SheetError(NOT_SHEET);
  if (isHtml(text)) return { rows: readHtml(text), date1904: false };
  return { rows: readCsv(text), date1904: false };
}

/* ---------- HTML ---------- */

// O «XLS» de alguns relatórios (o das reservas e comissões da Avantio, por exemplo) é uma página HTML com uma tabela,
// que o Excel abre como se fosse uma folha.
const isHtml = text => /^\s*</.test(text) && /<table\b/i.test(text);

// Entidades de HTML: as numéricas, as do XML, o espaço (&nbsp;) e as letras com acento (&atilde;, &ccedil;, …).
const HTML_NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª', euro: '€' };
const MARKS = { acute: '\u0301', grave: '\u0300', tilde: '\u0303', circ: '\u0302', uml: '\u0308', cedil: '\u0327' };
function htmlEntity(m, e) {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  if (HTML_NAMED[e]) return HTML_NAMED[e];
  const a = e.match(/^([a-zA-Z])(acute|grave|tilde|circ|uml|cedil)$/);
  return a ? (a[1] + MARKS[a[2]]).normalize('NFC') : m;
}
// O texto de uma célula: sem as etiquetas (<b>, <span>, …), com as entidades e os espaços arrumados.
const htmlCell = s => s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, htmlEntity).replace(/\s+/g, ' ');

// As linhas das tabelas da página, por ordem: cada <tr> é uma linha e cada <td> (ou <th>) uma célula; uma célula que
// ocupa várias colunas (colspan) deixa as seguintes vazias.
export function readHtml(text) {
  const page = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '');
  return page.split(/<tr\b[^>]*>/i).slice(1).map(tr => {
    const row = [];
    for (const m of tr.split(/<\/(?:tr|table)>/i)[0].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)(?=<\/t[dh]>|<t[dh]\b|$)/gi)) {
      row.push(cellText(htmlCell(m[2])));
      const span = Math.min(Number(/\bcolspan\s*=\s*["']?(\d+)/i.exec(m[1])?.[1]) || 1, 100);
      for (let i = 1; i < span; i++) row.push(null);
    }
    return row;
  });
}

/* ---------- CSV ---------- */

function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

// O separador mais usado nas primeiras linhas (fora das aspas).
function delimiterOf(text) {
  const head = text.slice(0, 20000);
  let best = ';', most = -1;
  for (const d of [';', '\t', ',']) {
    let n = 0, q = false;
    for (const ch of head) { if (ch === '"') q = !q; else if (!q && ch === d) n++; }
    if (n > most) { best = d; most = n; }
  }
  return best;
}

const cellText = s => { const t = s.trim(); return t === '' ? null : t; };

// O CSV da Avantio escreve o "&" dos nomes como "&amp;", sem aspas: com o separador ";", esse ";" não separa células
// (senão, as colunas dessa linha ficavam desalinhadas). Só as entidades conhecidas, para não colar células de verdade.
const ENTITY_END = /&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp|ordm|ordf|euro|[a-z](?:acute|grave|tilde|circ|uml|cedil))$/i;

export function readCsv(text) {
  const d = delimiterOf(text);
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
    } else if (ch === '"' && cell.trim() === '') { cell = ''; q = true; } else if (ch === d && d === ';' && cell.includes('&') && ENTITY_END.test(cell.slice(-12))) {
      cell += ch;
    } else if (ch === d) { row.push(cellText(cell)); cell = ''; } else if (ch === '\n' || ch === '\r') {
      row.push(cellText(cell)); rows.push(row); row = []; cell = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cellText(cell)); rows.push(row); }
  return rows;
}

/* ---------- XLS: o contentor (Compound File) e o livro (BIFF8) ---------- */

const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const isCfb = b => b.length >= 512 && CFB.every((x, i) => b[i] === x);
const END = 0xfffffffe;
const broken = () => new SheetError('O ficheiro XLS está danificado ou incompleto.');

// Um fluxo (stream) do contentor pelo nome, como Uint8Array, ou null.
function cfbStream(bytes, wanted) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = o => { if (o + 4 > bytes.length) throw broken(); return dv.getUint32(o, true); };
  const size = 1 << dv.getUint16(0x1e, true), miniSize = 1 << dv.getUint16(0x20, true);
  if (size !== 512 && size !== 4096) throw broken();
  const nFat = u32(0x2c), cutoff = u32(0x38);
  const at = s => (s + 1) * size;
  // Os setores da tabela FAT: os 109 primeiros no cabeçalho e os outros nos setores DIFAT encadeados.
  const fatSectors = [];
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) fatSectors.push(u32(0x4c + i * 4));
  for (let s = u32(0x44), n = 0; s < END && fatSectors.length < nFat && n < 10000; n++) {
    for (let i = 0; i < size / 4 - 1 && fatSectors.length < nFat; i++) fatSectors.push(u32(at(s) + i * 4));
    s = u32(at(s) + size - 4);
  }
  const per = size / 4, fat = new Uint32Array(fatSectors.length * per);
  fatSectors.forEach((s, i) => { for (let j = 0; j < per; j++) fat[i * per + j] = u32(at(s) + j * 4); });
  const chain = (start, table) => {
    const out = [];
    for (let s = start; s < END; s = table[s]) {
      if (s >= table.length || out.length > table.length) throw broken();
      out.push(s);
    }
    return out;
  };
  const read = (start, length) => {
    const secs = chain(start, fat), out = new Uint8Array(secs.length * size);
    secs.forEach((s, i) => out.set(bytes.subarray(at(s), Math.min(at(s) + size, bytes.length)), i * size));
    return length === undefined ? out : out.subarray(0, length);
  };
  const dir = read(u32(0x30)), ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const type = dir[o + 0x42];
    if (!type) continue;
    const len = Math.min(64, ddv.getUint16(o + 0x40, true));
    let name = '';
    for (let i = 0; i + 2 < len; i += 2) name += String.fromCharCode(ddv.getUint16(o + i, true));
    entries.push({ name, type, start: ddv.getUint32(o + 0x74, true), size: ddv.getUint32(o + 0x78, true) });
  }
  const e = entries.find(x => x.type === 2 && x.name.toLowerCase() === wanted.toLowerCase());
  if (!e) return null;
  if (e.size >= cutoff) return read(e.start, e.size);
  // Fluxo pequeno: está no mini-fluxo (dentro do fluxo da raiz), com a sua própria tabela.
  const root = entries.find(x => x.type === 5);
  const mf = read(u32(0x3c)), mdv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
  const miniFat = new Uint32Array(mf.length / 4);
  for (let i = 0; i < miniFat.length; i++) miniFat[i] = mdv.getUint32(i * 4, true);
  const mini = read(root.start, root.size);
  const secs = chain(e.start, miniFat), out = new Uint8Array(secs.length * miniSize);
  secs.forEach((s, i) => out.set(mini.subarray(s * miniSize, (s + 1) * miniSize), i * miniSize));
  return out.subarray(0, e.size);
}

// Número RK do Excel: inteiro de 30 bits ou os 30 bits de cima de um número com vírgula; às vezes vezes 100.
function rk(dv, o) {
  const raw = dv.getInt32(o, true);
  let n;
  if (raw & 2) n = raw >> 2;
  else {
    const t = new DataView(new ArrayBuffer(8));
    t.setInt32(4, raw & ~3, true);
    n = t.getFloat64(0, true);
  }
  return raw & 1 ? n / 100 : n;
}

// Texto com o comprimento em 16 bits, a opção (bit 0: 2 bytes por letra) e as letras.
function biffText(b, o) {
  const n = b[o] | (b[o + 1] << 8), wide = b[o + 2] & 1;
  let s = '';
  for (let i = 0, p = o + 3; i < n && p < b.length; i++, p += wide ? 2 : 1) s += String.fromCharCode(wide ? b[p] | (b[p + 1] << 8) : b[p]);
  return s;
}

// A tabela dos textos (SST), que pode continuar em registos CONTINUE: aí, um texto partido recomeça com um byte de opção.
function sharedStrings(segs) {
  let si = 0, seg = segs[0], pos = 8;
  const unique = seg.length >= 8 ? (seg[4] | (seg[5] << 8) | (seg[6] << 16) | (seg[7] << 24)) >>> 0 : 0;
  const next = () => { si++; seg = segs[si]; pos = 0; if (!seg) throw broken(); };
  const byte = () => { if (pos >= seg.length) next(); return seg[pos++]; };
  const u16 = () => byte() | (byte() << 8);
  const skip = n => { while (n > 0) { if (pos >= seg.length) next(); const k = Math.min(n, seg.length - pos); pos += k; n -= k; } };
  const out = [];
  for (let i = 0; i < unique; i++) {
    if (pos >= seg.length) next();
    const cch = u16();
    let flags = byte();
    const runs = flags & 0x08 ? u16() : 0;
    const ext = flags & 0x04 ? (u16() | (u16() << 16)) >>> 0 : 0;
    let s = '', got = 0;
    while (got < cch) {
      const wide = flags & 1;
      const avail = wide ? (seg.length - pos) >> 1 : seg.length - pos;
      if (avail <= 0) { next(); flags = seg[pos++]; continue; }
      const n = Math.min(cch - got, avail);
      for (let k = 0; k < n; k++) {
        s += String.fromCharCode(wide ? seg[pos] | (seg[pos + 1] << 8) : seg[pos]);
        pos += wide ? 2 : 1;
      }
      got += n;
    }
    skip(runs * 4 + ext);
    out.push(s);
  }
  return out;
}

export function readXls(bytes) {
  const wb = cfbStream(bytes, 'Workbook');
  if (!wb) {
    if (cfbStream(bytes, 'Book')) throw new SheetError('Este XLS é de uma versão muito antiga do Excel. Abra-o e guarde-o como XLSX.');
    throw new SheetError(NOT_SHEET);
  }
  const dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
  const recAt = p => ({ type: dv.getUint16(p, true), len: dv.getUint16(p + 2, true), start: p + 4 });
  // Primeiro, o livro: a versão, as datas desde 1904, as folhas e a tabela dos textos.
  let p = 0, date1904 = false, sst = [], sheetAt = null;
  const first = recAt(0);
  if (first.type !== 0x0809) throw new SheetError(NOT_SHEET);
  if (dv.getUint16(first.start, true) !== 0x0600) throw new SheetError('Este XLS é de uma versão muito antiga do Excel. Abra-o e guarde-o como XLSX.');
  while (p + 4 <= wb.length) {
    const r = recAt(p);
    if (r.start + r.len > wb.length) throw broken();
    if (r.type === 0x0022 && r.len >= 2) date1904 = dv.getUint16(r.start, true) === 1;
    else if (r.type === 0x0085 && r.len >= 6 && sheetAt === null && wb[r.start + 5] === 0 && wb[r.start + 4] === 0) sheetAt = dv.getUint32(r.start, true);
    else if (r.type === 0x00fc) {
      const segs = [wb.subarray(r.start, r.start + r.len)];
      let q = r.start + r.len;
      while (q + 4 <= wb.length && dv.getUint16(q, true) === 0x003c) {
        const c = recAt(q);
        segs.push(wb.subarray(c.start, c.start + c.len));
        q = c.start + c.len;
      }
      sst = sharedStrings(segs);
      p = q;
      continue;
    } else if (r.type === 0x000a) break;
    p = r.start + r.len;
  }
  if (sheetAt === null || sheetAt + 4 > wb.length) throw new SheetError('Este ficheiro não tem nenhuma folha visível.');
  // Depois, a folha: as células até ao fim da folha.
  const rows = [];
  const put = (row, col, v) => {
    while (rows.length <= row) rows.push([]);
    const line = rows[row];
    while (line.length < col) line.push(null);
    line[col] = v;
  };
  let pendingString = null;
  for (p = sheetAt; p + 4 <= wb.length;) {
    const r = recAt(p), o = r.start;
    if (o + r.len > wb.length) throw broken();
    const row = () => dv.getUint16(o, true), col = () => dv.getUint16(o + 2, true);
    switch (r.type) {
      case 0x00fd: put(row(), col(), sst[dv.getUint32(o + 6, true)] ?? null); break; // LABELSST
      case 0x0203: put(row(), col(), dv.getFloat64(o + 6, true)); break; // NUMBER
      case 0x027e: put(row(), col(), rk(dv, o + 6)); break; // RK
      case 0x00bd: { // MULRK
        const n = (r.len - 6) / 6;
        for (let i = 0; i < n; i++) put(row(), col() + i, rk(dv, o + 4 + i * 6 + 2));
        break;
      }
      case 0x0204: case 0x00d6: put(row(), col(), biffText(wb, o + 6)); break; // LABEL, RSTRING
      case 0x0205: put(row(), col(), wb[o + 7] ? null : Boolean(wb[o + 6])); break; // BOOLERR
      case 0x0006: { // FORMULA: o resultado guardado
        if (dv.getUint16(o + 12, true) !== 0xffff) put(row(), col(), dv.getFloat64(o + 6, true));
        else if (wb[o + 6] === 0) pendingString = [row(), col()];
        else if (wb[o + 6] === 1) put(row(), col(), Boolean(wb[o + 8]));
        break;
      }
      case 0x0207: if (pendingString) { put(...pendingString, biffText(wb, o)); pendingString = null; } break; // STRING
      default: break;
    }
    if (r.type === 0x000a) break; // EOF
    p = o + r.len;
  }
  return { rows: rows.map(l => l.map(v => (typeof v === 'string' ? cellText(v) : v))), date1904 };
}

/* ---------- XLSX ---------- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const xmlText = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
  : ENTITIES[e] ?? m)).replace(/_x([0-9A-F]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
const attrs = s => Object.fromEntries([...s.matchAll(/([\w:]+)="([^"]*)"/g)].map(m => [m[1], xmlText(m[2])]));
const textsIn = s => [...s.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => xmlText(m[1])).join('');
const colIndex = ref => [...ref.replace(/\d+$/, '')].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export async function readXlsx(bytes) {
  let files;
  try {
    files = await filesInZip(bytes, n => /\.(xml|rels)$/i.test(n));
  } catch (e) {
    throw new SheetError(e instanceof ZipError ? 'Este ficheiro não é um XLSX válido.' : NOT_SHEET);
  }
  const byPath = new Map(files.map(f => [f.path.toLowerCase(), f.data]));
  const text = path => { const d = byPath.get(path.toLowerCase()); return d ? new TextDecoder().decode(d) : ''; };
  const book = text('xl/workbook.xml');
  if (!book) throw new SheetError(NOT_SHEET);
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(book);
  // A primeira folha visível e o ficheiro dela (pelas ligações do livro).
  const sheet = [...book.matchAll(/<sheet\b([^>]*?)\/?>/g)].map(m => attrs(m[1])).find(a => !a.state || a.state === 'visible');
  const rels = new Map([...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*?)\/?>/g)].map(m => attrs(m[1])).map(a => [a.Id, a.Target]));
  const target = sheet && rels.get(sheet['r:id']);
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const xml = text(path);
  if (!xml) throw new SheetError('Este ficheiro não tem nenhuma folha visível.');
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)].map(m => (m[1] ? textsIn(m[1]) : ''));
  const rows = [];
  let next = 0;
  for (const m of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const at = attrs(m[1]);
    const r = at.r ? Number(at.r) - 1 : next;
    next = r + 1;
    while (rows.length <= r) rows.push([]);
    const line = rows[r];
    let c = 0;
    for (const cm of (m[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = attrs(cm[1]);
      const col = a.r ? colIndex(a.r) : c;
      c = col + 1;
      const inner = cm[2] || '';
      const v = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      let value = null;
      if (a.t === 's') value = v === undefined ? null : shared[Number(v)] ?? null;
      else if (a.t === 'inlineStr') value = textsIn(inner);
      else if (a.t === 'str' || a.t === 'e') value = a.t === 'e' || v === undefined ? null : xmlText(v);
      else if (a.t === 'b') value = v === '1';
      else if (a.t === 'd') value = v === undefined ? null : xmlText(v);
      else if (v !== undefined && v.trim() !== '') value = Number(v);
      while (line.length < col) line.push(null);
      line[col] = typeof value === 'string' ? cellText(value) : Number.isNaN(value) ? null : value;
    }
  }
  return { rows, date1904 };
}
