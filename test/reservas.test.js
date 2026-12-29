// Finanças: as reservas da Avantio (página Reservas). As regras (ler os ficheiros, fazer corresponder os alojamentos às
// casas, as contas com o IVA e as comissões das plataformas), as folhas lidas sem bibliotecas (o CSV, o XLS e o XLSX
// feitos aqui) e o servidor numa base de dados de teste. Os nomes, as referências e os valores são inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fake-d1.js';
import { openDb } from '../worker/db.js';
import { sessionSecret, sessionCookie } from '../worker/auth.js';
import worker from '../worker/index.js';
import { readSheet, readCsv, SheetError } from '../public/js/financas/folhas.js';
import {
  parseAmount, parseDay, cleanName, avantioRows, AvantioError, matchHouse, mergeBookings, bookingGross, withoutCleaning, bookingValue, bookingFee,
  bookingSums, bookingTotals, withoutVat, platformName, cancelledKept, keptWithoutProof,
} from '../public/js/financas/reservas.js';
import { rentRows, rentTotals, commissionRows, houseBookings } from '../public/js/financas/regras.js';

/* ---------- ficheiros de teste, como os da Avantio ---------- */

const RES_HEAD = ['Referência reserva', 'Data check-in', 'Data check-out', 'Edifício', 'Alojamento', 'Cliente', 'Hóspede', 'Agente/intermediário',
  'Referência intermediário', 'Aluguer sem IVA (€)', 'Aluguer com IVA (€)', 'Comissão do agente (€)', 'Pendente de pagamento pela agência (€)'];
const CANC_HEAD = ['Referência reserva', 'Referência', 'Data de registo', 'Data check-in', 'Data check-out', 'Alojamento', 'Agente/intermediário',
  'Cliente', 'País cliente', 'Montante (€)', 'Data de cancelamento', 'Valor pago pelo turista (€)', 'Penalização prevista por cancelamento (€)',
  'Valor reembolsado ao turista (€)', 'Balanço (€)'];

// O ficheiro das reservas (CSV com ";"): o título, o cabeçalho, uma linha sem referência e a linha dos totais.
const RES_CSV = [
  'Reservas e comissões por portal',
  RES_HEAD.join(';'),
  '"90000001";"18-12-2026";"22-12-2026";"";"Casa do Vale by HD Properties";"Cliente Teste";"Hóspede Teste";"Booking.com";"B-1";"1000,00";"1000,00";"150,00";"1080,00"',
  '90000002;20-12-2026;27-12-2026;;Casa do Rio - Vista Mar;Cliente Teste;Hóspede Teste;Airbnb.com;A-2;2.000,00;2.000,00;300,00;1.500,00',
  '90000003;03/01/2027;05/01/2027;;Casa da Ponte;Cliente Teste;Hóspede Teste;;;500;500;;0',
  ';04-01-2027;06-01-2027;;Casa do Vale by HD Properties;Cliente Teste;Hóspede Teste;Booking.com;;100;100;15;110',
  '',
  'Total;;;;;;;;;3.500,00;3.500,00;450,00;2.580,00',
].join('\r\n');

// Dias do Excel (desde 30/12/1899), como vêm no XLS dos cancelamentos.
const serial = day => (Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 864e5;

// O ficheiro dos cancelamentos: os valores a partir de 1000 vêm como texto ("1.234,56"); uma linha sem data de
// cancelamento; a referência às vezes é um número.
const CANC_ROWS = [
  ['Cancelamentos'],
  CANC_HEAD,
  ['90000002', 'A-2', serial('2026-11-01'), serial('2026-12-20'), serial('2026-12-27'), 'Casa do Rio - Vista Mar', null, 'Cliente Teste', 'País Teste',
    '2.000,00', serial('2026-12-10'), 0, '1.234,56', 0, '1.234,56'],
  [90000010, 'B-10', serial('2026-05-02'), serial('2026-06-10'), serial('2026-06-14'), 'Casa do Vale by HD Properties', 'Booking.com', 'Cliente Teste',
    'País Teste', 400, serial('2026-06-01'), 0, 300, 0, 300],
  ['90000011', 'H-11', serial('2026-12-01'), serial('2026-12-28'), serial('2026-12-30'), 'Casa da Ponte', 'Holidu.com', 'Cliente Teste', 'País Teste',
    250.5, null, 0, 0, 0, 0],
  ['Total', null, null, null, null, null, null, null, null, 2650.5, null, 0, 1534.56, 0, 1534.56],
];

const bytesOf = s => new TextEncoder().encode(s);

// Um XLS mínimo: o contentor (Compound File, setores de 512 bytes) com o livro em BIFF8. Os textos vão para a tabela dos
// textos (SST), partida num registo CONTINUE a meio do último texto (que aí passa a 1 byte por letra); os da última
// linha vão em registos LABEL. stream: o nome do fluxo ("Workbook"; "Book" nos XLS muito antigos).
function xlsFile(rows, { date1904 = false, stream = 'Workbook' } = {}) {
  const u16 = n => [n & 255, (n >> 8) & 255];
  const u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const f64 = n => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return [...b]; };
  const rec = (type, body) => [...u16(type), ...u16(body.length), ...body];
  const bof = dt => rec(0x0809, [...u16(0x0600), ...u16(dt), ...u16(0), ...u16(1997), ...u32(0), ...u32(6)]);
  const eof = rec(0x000a, []);
  const last = rows.length - 1;
  const strings = [...new Set(rows.slice(0, last).flat().filter(v => typeof v === 'string'))];
  const wide = s => [...u16(s.length), 1, ...[...s].flatMap(ch => u16(ch.charCodeAt(0)))];
  const tail = strings.at(-1), cut = Math.floor(tail.length / 2);
  const sst = [...u32(strings.length), ...u32(strings.length), ...strings.slice(0, -1).flatMap(wide),
    ...u16(tail.length), 1, ...[...tail.slice(0, cut)].flatMap(ch => u16(ch.charCodeAt(0)))];
  const cont = [0, ...[...tail.slice(cut)].map(ch => ch.charCodeAt(0))];
  const sheetName = [...'Folha1'].map(ch => ch.charCodeAt(0));
  const globals = lbPlyPos => [...bof(0x0005), ...rec(0x0022, u16(date1904 ? 1 : 0)), ...rec(0x0085, [...u32(lbPlyPos), 0, 0, sheetName.length, 0, ...sheetName]),
    ...rec(0x00fc, sst), ...rec(0x003c, cont), ...eof];
  const cells = [];
  rows.forEach((r, ri) => r.forEach((v, ci) => {
    if (v === null || v === undefined) return;
    const at = [...u16(ri), ...u16(ci), ...u16(0)];
    if (typeof v === 'string' && ri === last) cells.push(...rec(0x0204, [...at, ...u16(v.length), 0, ...[...v].map(ch => ch.charCodeAt(0))]));
    else if (typeof v === 'string') cells.push(...rec(0x00fd, [...at, ...u32(strings.indexOf(v))]));
    else if (Number.isInteger(v) && Math.abs(v) < 2 ** 29) cells.push(...rec(0x027e, [...at, ...u32(((v << 2) | 2) >>> 0)]));
    else cells.push(...rec(0x0203, [...at, ...f64(v)]));
  }));
  const head = globals(0);
  const book = [...globals(head.length), ...bof(0x0010), ...cells, ...eof];
  while (book.length < 4096) book.push(0); // um fluxo grande: fica nos setores normais (não no mini-fluxo)
  return cfb(new Uint8Array(book), stream);
}

function cfb(data, name) {
  const S = 512, n = Math.ceil(data.length / S);
  const out = new Uint8Array(S * (n + 3)); // cabeçalho, FAT, os setores do fluxo e o diretório
  const dv = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  dv.setUint16(0x18, 0x3e, true); dv.setUint16(0x1a, 3, true); dv.setUint16(0x1c, 0xfffe, true); dv.setUint16(0x1e, 9, true); dv.setUint16(0x20, 6, true);
  dv.setUint32(0x2c, 1, true); dv.setUint32(0x30, n + 1, true); dv.setUint32(0x38, 4096, true); dv.setUint32(0x3c, 0xfffffffe, true); dv.setUint32(0x44, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) dv.setUint32(0x4c + i * 4, i ? 0xffffffff : 0, true);
  const sec = s => S * (s + 1);
  for (let i = 0; i < S / 4; i++) {
    const v = i === 0 ? 0xfffffffd : i < n ? i + 1 : i === n || i === n + 1 ? 0xfffffffe : 0xffffffff;
    dv.setUint32(sec(0) + i * 4, v, true);
  }
  out.set(data, sec(1));
  const entry = (k, label, type, start, size, child = 0xffffffff) => {
    const o = sec(n + 1) + k * 128;
    [...label].forEach((ch, i) => dv.setUint16(o + i * 2, ch.charCodeAt(0), true));
    dv.setUint16(o + 0x40, (label.length + 1) * 2, true);
    out[o + 0x42] = type; out[o + 0x43] = 1;
    dv.setUint32(o + 0x44, 0xffffffff, true); dv.setUint32(o + 0x48, 0xffffffff, true); dv.setUint32(o + 0x4c, child, true);
    dv.setUint32(o + 0x74, start, true); dv.setUint32(o + 0x78, size, true);
  };
  entry(0, 'Root Entry', 5, 0xfffffffe, 0, 1);
  entry(1, name, 2, 1, data.length);
  return out;
}

// Um ZIP com os ficheiros dados (texto); os de deflate vão comprimidos, os outros guardados como estão.
async function zipFile(files, deflate = []) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = bytesOf(text), nameB = bytesOf(name);
    const method = deflate.includes(name) ? 8 : 0;
    const data = method ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw;
    const local = new Uint8Array(30 + nameB.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(8, method, true);
    lv.setUint32(18, data.length, true); lv.setUint32(22, raw.length, true); lv.setUint16(26, nameB.length, true);
    local.set(nameB, 30);
    const cen = new Uint8Array(46 + nameB.length), cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(10, method, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
    cen.set(nameB, 46);
    parts.push(local, data); central.push(cen);
    offset += local.length + data.length;
  }
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true);
  ev.setUint32(12, central.reduce((a, c) => a + c.length, 0), true); ev.setUint32(16, offset, true);
  return new Uint8Array(await new Blob([...parts, ...central, end]).arrayBuffer());
}

// Um XLSX com uma folha: os textos na tabela dos textos (sharedStrings), os números como números.
function xlsxFile(rows) {
  const strings = [...new Set(rows.flat().filter(v => typeof v === 'string'))];
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = i => String.fromCharCode(65 + i);
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => (v === null || v === undefined ? ''
    : typeof v === 'number' ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>` : `<c r="${col(ci)}${ri + 1}" t="s"><v>${strings.indexOf(v)}</v></c>`)).join('')}</row>`).join('');
  return zipFile({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types/>',
    'xl/workbook.xml': '<workbook xmlns:r="r"><workbookPr date1904="0"/><sheets><sheet name="Folha1" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="folha" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${strings.map(s => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  }, ['xl/worksheets/sheet1.xml']);
}

/* ---------- regras ---------- */

test('valores, datas e nomes dos ficheiros', () => {
  assert.deepEqual(['1.234,56', '1,234.56', '-635,11', '1234.56', '1 234,56 €', '1.234', '7', '', '12,5%', 'abc'].map(parseAmount),
    [1234.56, 1234.56, -635.11, 1234.56, 1234.56, 1234, 7, null, null, null]);
  assert.deepEqual([parseAmount(7.5), parseAmount(NaN), parseAmount(null)], [7.5, null, null]);
  assert.deepEqual(['18-12-2026', '03/01/2027', '18.12.2026 10:00', '2026-12-18', '31/02/2026', '18-12-26', ''].map(v => parseDay(v)),
    ['2026-12-18', '2027-01-03', '2026-12-18', '2026-12-18', null, null, null]);
  assert.equal(parseDay(serial('2026-12-18')), '2026-12-18');
  assert.equal(parseDay(serial('2026-12-18') + 0.75), '2026-12-18'); // com horas
  assert.equal(parseDay(serial('2026-12-18') - 1462, true), '2026-12-18'); // datas desde 1904
  assert.equal(cleanName('Casa do Rio &amp; Mar'), 'Casa do Rio & Mar');
  assert.equal(cleanName('Liga&ccedil;&atilde;o  de  teste &#233; &x;'), 'Ligação de teste é &x;');
});

test('CSV: o separador mais usado, aspas, acentos de outros sistemas e UTF-16', async () => {
  assert.deepEqual(readCsv('a;b;c\n"x;1";"Casa ""Azul""";\n'), [['a', 'b', 'c'], ['x;1', 'Casa "Azul"', null]]);
  assert.deepEqual(readCsv('a,b\r\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(readCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  const latin1 = Uint8Array.from([...'Alojamento;Referência reserva\n'].map(ch => ch.charCodeAt(0)));
  assert.deepEqual((await readSheet(latin1)).rows[0], ['Alojamento', 'Referência reserva']);
  const utf16 = new Uint8Array([0xff, 0xfe, ...[...'Alojamento;Casa do Rio'].flatMap(ch => [ch.charCodeAt(0), 0])]);
  assert.deepEqual((await readSheet(utf16)).rows[0], ['Alojamento', 'Casa do Rio']);
  // O CSV da Avantio escreve o "&" dos nomes como "&amp;", sem aspas: o ";" da entidade não separa células. Um "&" que
  // não é uma entidade conhecida separa como sempre.
  assert.deepEqual(readCsv('a;b;c\n1;Casa do Rio &amp; Mar &#233;;x\n2;Casa&Vale;y\n'),
    [['a', 'b', 'c'], ['1', 'Casa do Rio &amp; Mar &#233;', 'x'], ['2', 'Casa&Vale', 'y']]);
  const amp = avantioRows(await readSheet(bytesOf(RES_CSV.replace('Casa do Rio - Vista Mar', 'Casa do Rio &amp; Mar - Vista Mar'))));
  assert.deepEqual(amp.items.find(x => x.ref === '90000002'), { ...avantioRows(await readSheet(bytesOf(RES_CSV))).items[1], name: 'Casa do Rio & Mar - Vista Mar' });
});

// O «XLS» das reservas e comissões da Avantio é uma página HTML com uma tabela (o Excel abre-a como se fosse uma folha):
// o título numa célula que ocupa a linha toda, o cabeçalho e os totais a negrito e as definições do Excel num comentário.
const htmlXls = rows => bytesOf(`
  <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
  <meta http-equiv="content-type" content="application/vnd.ms-excel; charset=UTF-8"/>
  <head><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Teste</x:Name></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head>
  <body><table>${rows.map((r, i) => `<tr>${r.map(v => (i === 0 ? `<td colspan="${RES_HEAD.length}">${v}</td>`
    : i === 1 || i === rows.length - 1 ? `<td><b>${v}</b></td>` : `<td>${v}</td>`)).join('')}</tr>`).join('\n')}</table></body></html>`);

test('XLS que é uma página HTML (o das reservas e comissões da Avantio): lê-se o mesmo que no CSV', async () => {
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const rows = readCsv(RES_CSV).filter(r => r.some(v => v !== null)).map(r => r.map(esc));
  const sheet = await readSheet(htmlXls(rows));
  assert.deepEqual(sheet.rows[0], ['Reservas e comissões por portal', ...Array(RES_HEAD.length - 1).fill(null)]);
  assert.deepEqual(sheet.rows[1], RES_HEAD);
  assert.deepEqual(avantioRows(sheet), avantioRows(await readSheet(bytesOf(RES_CSV))));
  // O "&" e os acentos como entidades, quebras de linha e etiquetas dentro das células.
  rows[3][4] = 'Casa do Rio &amp; Mar<br>Vista &#77;ar &atilde; &nbsp;';
  rows[3][7] = '<span class="x">Airbnb.com</span>';
  const odd = avantioRows(await readSheet(htmlXls(rows)));
  assert.deepEqual([odd.items[1].name, odd.items[1].platform], ['Casa do Rio & Mar Vista Mar ã', 'Airbnb.com']);
});

test('ficheiro das reservas: as colunas pelo nome, sem a linha dos totais e sem os nomes dos clientes e dos hóspedes', async () => {
  const r = avantioRows(await readSheet(bytesOf(RES_CSV)));
  assert.equal(r.kind, 'reservas');
  assert.equal(r.skipped, 1); // a linha sem referência
  assert.deepEqual(r.items, [
    { ref: '90000001', name: 'Casa do Vale by HD Properties', checkin: '2026-12-18', checkout: '2026-12-22', platform: 'Booking.com', rent: 1000, rent_vat: 1000, commission: 150, pending: 1080 },
    { ref: '90000002', name: 'Casa do Rio - Vista Mar', checkin: '2026-12-20', checkout: '2026-12-27', platform: 'Airbnb.com', rent: 2000, rent_vat: 2000, commission: 300, pending: 1500 },
    { ref: '90000003', name: 'Casa da Ponte', checkin: '2027-01-03', checkout: '2027-01-05', platform: '', rent: 500, rent_vat: 500, commission: null, pending: 0 },
  ]);
  assert.doesNotMatch(JSON.stringify(r), /Cliente Teste|Hóspede Teste/);
});

test('ficheiro dos cancelamentos (XLS da Avantio): datas do Excel, valores em texto e o que ficou', async () => {
  const sheet = await readSheet(xlsFile(CANC_ROWS));
  assert.equal(sheet.date1904, false);
  assert.equal(sheet.rows[1][0], 'Referência reserva');
  assert.equal(sheet.rows[4][5], 'Casa da Ponte'); // o texto partido no registo CONTINUE
  const r = avantioRows(sheet);
  assert.equal(r.kind, 'cancelamentos');
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.items.map(x => [x.ref, x.name, x.checkin, x.platform, x.booked, x.cancelled, x.amount, x.penalty, x.kept]), [
    ['90000002', 'Casa do Rio - Vista Mar', '2026-12-20', '', '2026-11-01', '2026-12-10', 2000, 1234.56, 1234.56],
    ['90000010', 'Casa do Vale by HD Properties', '2026-06-10', 'Booking.com', '2026-05-02', '2026-06-01', 400, 300, 300],
    ['90000011', 'Casa da Ponte', '2026-12-28', 'Holidu.com', '2026-12-01', '2026-12-28', 250.5, 0, 0], // sem data de cancelamento: a da entrada
  ]);
  assert.doesNotMatch(JSON.stringify(r), /Cliente Teste|País Teste/);
  // Datas desde 1904 (Excel antigo do Mac).
  const mac = await readSheet(xlsFile(CANC_ROWS.map(row => row.map((v, i) => ([2, 3, 4, 10].includes(i) && typeof v === 'number' ? v - 1462 : v))), { date1904: true }));
  assert.equal(mac.date1904, true);
  assert.deepEqual(avantioRows(mac).items.map(x => x.checkin), ['2026-12-20', '2026-06-10', '2026-12-28']);
});

test('XLSX: lê-se o mesmo que no CSV', async () => {
  const csv = avantioRows(await readSheet(bytesOf(RES_CSV)));
  const rows = [['Reservas e comissões por portal'], RES_HEAD,
    [90000001, serial('2026-12-18'), serial('2026-12-22'), null, 'Casa do Vale by HD Properties', 'Cliente Teste', 'Hóspede Teste', 'Booking.com', 'B-1', 1000, 1000, 150, 1080],
    ['90000002', '20-12-2026', '27-12-2026', null, 'Casa do Rio - Vista Mar', 'Cliente Teste', 'Hóspede Teste', 'Airbnb.com', 'A-2', 2000, 2000, 300, 1500],
    ['90000003', '03/01/2027', '05/01/2027', null, 'Casa da Ponte', 'Cliente Teste', 'Hóspede Teste', null, null, 500, 500, null, 0],
    ['Total', null, null, null, null, null, null, null, null, 3500, 3500, 450, 2580]];
  const x = avantioRows(await readSheet(await xlsxFile(rows)));
  assert.deepEqual(x, { ...csv, skipped: 0 });
});

test('ficheiros que não servem: mensagens para quem carrega', async () => {
  await assert.rejects(readSheet(bytesOf('%PDF-1.4 fatura')), e => e instanceof SheetError && /não é uma folha de cálculo/.test(e.message));
  await assert.rejects(readSheet(xlsFile(CANC_ROWS, { stream: 'Book' })), e => e instanceof SheetError && /versão muito antiga/.test(e.message));
  await assert.rejects(readSheet(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), e => e instanceof SheetError && /não é um XLSX válido/.test(e.message));
  const other = await readSheet(bytesOf('Nome;Valor\nCasa do Rio;10'));
  assert.throws(() => avantioRows(other), e => e instanceof AvantioError && /Referência reserva/.test(e.message));
  assert.throws(() => avantioRows({ rows: [['Referência reserva', 'Alojamento', 'Data check-in']] }), e => e instanceof AvantioError && /Aluguer sem IVA/.test(e.message));
  assert.throws(() => avantioRows({ rows: [['Referência reserva', 'Alojamento', 'Aluguer sem IVA (€)']] }), e => e instanceof AvantioError && /Data check-in/.test(e.message));
});

test('alojamentos da Avantio e casas: o mesmo nome, começa por, a parte antes de " - ", parecido, várias e nenhuma', () => {
  const houses = [
    { id: 1, name: 'Casa do Vale' }, { id: 2, name: 'Casa do Rio' }, { id: 3, name: 'Casa do Rio II' }, { id: 4, name: 'Casa da Ponte - 4p/2q' },
    { id: 5, name: 'Casa do Moinho Azul' }, { id: 6, name: 'Casa da Serra', active: 0 }, { id: 7, name: 'Casa da Serra' },
    { id: 8, name: 'Casa Teste' }, { id: 9, name: 'Casa Teste' },
  ];
  const m = name => matchHouse(name, houses);
  assert.deepEqual(m('Casa do Vale'), { how: 'igual', house_id: 1, options: [] });
  assert.deepEqual(m('casa do vale by HD Properties'), { how: 'igual', house_id: 1, options: [] });
  assert.deepEqual(m('Casa do Rio II - Vista Mar'), { how: 'comeca', house_id: 3, options: [] }); // a de nome mais comprido
  assert.deepEqual(m('Casa do Rio - Vista Mar'), { how: 'comeca', house_id: 2, options: [] });
  assert.deepEqual(m('Casa da Ponte (Centro) - Rio'), { how: 'base', house_id: 4, options: [] });
  assert.deepEqual(m('Moinho Azul Casa'), { how: 'parecido', house_id: 5, options: [] });
  assert.deepEqual(m('Casa da Serra'), { how: 'igual', house_id: 7, options: [] }); // a ativa
  assert.deepEqual(m('Casa Teste'), { how: 'varias', house_id: null, options: [8, 9] });
  assert.deepEqual(m('Vivenda Desconhecida'), { how: 'nenhuma', house_id: null, options: [] });
});

test('as contas de uma reserva: com a limpeza, sem o IVA (também da limpeza), menos a comissão da plataforma', () => {
  // O exemplo combinado: aluguer 1000 €, pendente 1080 € (com 80 € de limpeza), comissão 150 €.
  const b = { ref: '1', checkin: '2026-12-18', platform: 'Booking.com', rent: 1000, rent_vat: 1000, commission: 150, pending: 1080 };
  assert.equal(bookingGross(b), 1080);
  assert.deepEqual(bookingSums(bookingValue(b), bookingFee(b)), { gross: 1080, vat: 61.13, revenue: 1018.87, fees: 150, left: 868.87 });
  assert.equal(withoutVat(106), 100);
  // Já paga: o pendente fica menor do que o aluguer e só se sabe o aluguer.
  const paid = { ...b, pending: 300 };
  assert.deepEqual([bookingGross(paid), withoutCleaning(paid), withoutCleaning(b)], [1000, true, false]);
  assert.equal(withoutCleaning({ ...paid, platform: '' }), false); // direta: o pendente é o que falta pagar
  // Cancelada: conta o que ficou com prova no ficheiro (a penalização prevista, ou o que o hóspede pagou menos o que se lhe
  // devolveu), sem comissão e nunca mais do que o «Balanço».
  const gone = { ...b, cancelled: '2026-12-01', penalty: 200, kept: 200 };
  assert.deepEqual([bookingValue(gone), bookingFee(gone), withoutCleaning({ ...paid, cancelled: '2026-12-01' })], [200, 0, false]);
  const cases = [
    [{ kept: 1080, amount: 1080 }, 0, 1080], // o «Balanço» do valor todo, sem pagamento nem penalização: não conta
    [{ kept: 400, paid: 500, refunded: -100 }, 400, 0], // pagou 500 € e devolveram-se 100 € (vem negativo)
    [{ kept: 400, paid: 500, refunded: 100 }, 400, 0],
    [{ kept: 300, penalty: 500 }, 300, 0], // nunca mais do que o «Balanço»
    [{ kept: 0, paid: 200 }, 0, 0], // a Avantio diz que nada ficou
    [{ kept: null, penalty: 50 }, 0, 0],
    [{ kept: 250.5, paid: 100.25, refunded: -0.25, penalty: 80 }, 100, 150.5],
  ];
  for (const [x, counted, without] of cases) {
    const c = { ...b, cancelled: '2026-12-01', ...x };
    assert.deepEqual([cancelledKept(c), bookingValue(c), keptWithoutProof(c)], [counted, counted, without], JSON.stringify(x));
  }
  assert.equal(keptWithoutProof(b), 0); // uma reserva por cancelar
  assert.equal(platformName(''), 'Direta (sem plataforma)');
});

test('juntar os ficheiros: uma reserva por referência; o cancelamento junta-se à reserva (em qualquer ordem)', async () => {
  const res = avantioRows(await readSheet(bytesOf(RES_CSV)));
  const canc = avantioRows(await readSheet(xlsFile(CANC_ROWS)));
  const a = mergeBookings([res, canc]), b = mergeBookings([canc, res]);
  for (const list of [a, b]) {
    const rio = list.find(x => x.ref === '90000002');
    assert.deepEqual([rio.cancelled, rio.kept, rio.rent, rio.platform], ['2026-12-10', 1234.56, 2000, 'Airbnb.com']);
  }
  assert.equal(a.length, 5);
  assert.deepEqual(bookingTotals(a), { count: 2, cancelled: 3, gross: 3114.56, vat: 176.3, revenue: 2938.26, fees: 150, left: 2788.26 });
});

test('casas com renda e à comissão: com reservas no mês, a faturação é a delas e as comissões das plataformas contam', () => {
  const bookings = [
    { house_id: 1, ym: '2026-12', n: 1, cancelled: 0, gross: 1080, fees: 150 },
    { house_id: 2, ym: '2026-12', n: 0, cancelled: 1, gross: 1234.56, fees: 0 },
    { house_id: 3, ym: '2026-12', n: 0, cancelled: 1, gross: 0, fees: 0 }, // só um cancelamento em que nada ficou: não conta
    { house_id: 3, ym: '2027-01', n: 1, cancelled: 0, gross: 500, fees: 0 },
  ];
  const houses = [{ id: 1, name: 'Casa do Vale' }, { id: 2, name: 'Casa do Rio' }, { id: 3, name: 'Casa da Ponte' }];
  const d = {
    houses, bookings, quotes: [],
    contracts: [{ id: 10, name: 'Bloco Teste', from_ym: '2026-01', to_ym: null, house_ids: [1, 2], rents: [{ from_ym: '2026-01', rent: 1000, season: null }] }],
    months: [{ contract_id: 10, ym: '2026-12', revenue: 9999, electricity: 50 }], // a faturação escrita à mão não conta
  };
  const [row] = rentRows(d, '2026-12');
  assert.deepEqual(row.bookings, { n: 1, cancelled: 1, gross: 2314.56, vat: 131.01, revenue: 2183.55, fees: 150, left: 2033.55 });
  assert.deepEqual([row.revenue, row.platform, row.costs, row.left, row.filled], [2183.55, 150, 1200, 983.55, true]);
  assert.equal(rentTotals([row]).platform, 150);
  // Sem reservas nesse mês: a faturação escrita à mão.
  const [nov] = rentRows({ ...d, months: [{ contract_id: 10, ym: '2026-11', revenue: 3000 }] }, '2026-11');
  assert.deepEqual([nov.bookings, nov.revenue, nov.platform], [null, 3000, null]);
  assert.equal(houseBookings([3], new Map()), null);
  // À comissão: a parte da HD Properties sobre a faturação menos as comissões das plataformas.
  const c = { houses, bookings, quotes: [], extras: [], months: [], list: [{ house_id: 1, percent: 25, from_ym: '2026-01', to_ym: null }, { house_id: 3, percent: 25, from_ym: '2026-01', to_ym: null }] };
  const dec = commissionRows(c, '2026-12');
  assert.deepEqual(dec.map(r => [r.name, r.revenue, r.platform, r.hd]), [['Casa da Ponte', null, null, 0], ['Casa do Vale', 1018.87, 150, 217.22]]);
  const jan = commissionRows(c, '2027-01').find(r => r.id === 3);
  assert.deepEqual([jan.revenue, jan.platform, jan.hd], [471.7, 0, 117.93]);
});

/* ---------- servidor ---------- */

const env = { DB: fakeD1(), MAKE_WEBHOOK_URL: 'https://hook.make.test/financas', MAKE_KEY: 'chave-de-teste' };
const db = await openDb(env);
const secret = await sessionSecret(db);
const person = async (name, role, areas = '') => db.getRow('users', await db.insert('users', { name, username: name, role, areas }));
const fin = await person('vasco', 'nenhum', 'financas');
const admin = await person('nuno', 'admin', 'conformidade,frota,rh');
const equipa = await person('tiago', 'equipa');
const house = async name => db.insert('houses', { name });
const [vale, rio, ponte] = [await house('Casa do Vale'), await house('Casa do Rio'), await house('Casa da Ponte')];

async function call(method, path, user, b) {
  const headers = { 'Content-Type': 'application/json', 'X-Manutencao': '1', Cookie: (await sessionCookie(secret, user, true)).split(';')[0] };
  const req = new Request(`https://teste.local${path}`, { method, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const error = async (...a) => (await call(...a)).data.error;
const page = async q => (await call('GET', `/api/financas/reservas?${q}`, fin)).data;
const FILES = [{ name: 'reservas.csv', kind: 'reservas', rows: 3, skipped: 1 }, { name: 'cancelamentos.xls', kind: 'cancelamentos', rows: 3, skipped: 0 }];
const items = mergeBookings([avantioRows(await readSheet(bytesOf(RES_CSV))), avantioRows(await readSheet(xlsFile(CANC_ROWS)))]);

test('só quem tem a área Finanças vê e carrega as reservas', async () => {
  for (const u of [admin, equipa]) {
    assert.equal((await call('GET', '/api/financas/reservas', u)).status, 403, u.username);
    assert.equal((await call('GET', '/api/financas/reservas/lista?casa=1', u)).status, 403, u.username);
    assert.equal((await call('POST', '/api/financas/reservas/ver', u, { refs: [] })).status, 403, u.username);
    assert.equal((await call('PUT', '/api/financas/reservas/nomes', u, { names: [{ name: 'X', ignored: true }] })).status, 403, u.username);
    assert.equal((await call('POST', '/api/financas/reservas', u, { files: FILES, items })).status, 403, u.username);
  }
  const d = await page('mes=2026-12');
  assert.deepEqual([d.ym, d.names, d.platforms, d.by_house, d.unassigned, d.months, d.imports], ['2026-12', [], [], [], [], [], []]);
  assert.equal(d.houses.length, 3);
});

test('guardar: o que se recusa', async () => {
  const one = { ref: '90000099', name: 'Casa do Vale', checkin: '2026-12-01', rent: 100 };
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: [] }), /Não há reservas para guardar/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: Array.from({ length: 501 }, (_, i) => ({ ...one, ref: String(i + 1) })) }), /no máximo 500/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: [{ ...one, ref: 'ref com espaços' }] }), /reserva 1 não tem uma referência válida/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: [{ ...one, checkin: '' }] }), /não tem a data de entrada/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: [{ ...one, name: '' }] }), /não tem o alojamento/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: [{ ...one, rent: 'muito' }] }), /Valor inválido em aluguer \(reserva 90000099\)/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { files: FILES, items: [one, one] }), /A mesma reserva veio duas vezes/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { items: [one] }), /Pedido inválido/); // o primeiro pedido leva os ficheiros
  assert.match(await error('POST', '/api/financas/reservas', fin, { import_id: 'abc', items: [one] }), /Carregamento inválido/);
  assert.match(await error('POST', '/api/financas/reservas', fin, { import_id: crypto.randomUUID(), items: [one] }), /Carregamento inválido/);
  assert.equal((await db.first('SELECT COUNT(*) AS n FROM fin_bookings')).n, 0);
});

let importId;

test('guardar aos bocados: o mesmo carregamento, as novas e as canceladas; nunca os nomes dos clientes', async () => {
  const first = await call('POST', '/api/financas/reservas', fin, { files: FILES, items: items.slice(0, 2).map(x => ({ ...x, client: 'Cliente Teste' })) });
  assert.equal(first.status, 200);
  importId = first.data.import_id;
  assert.deepEqual([first.data.added, first.data.changed, first.data.cancelled], [2, 0, 1]);
  const next = await call('POST', '/api/financas/reservas', fin, { import_id: importId, items: items.slice(2) });
  assert.deepEqual([next.data.import_id, next.data.added, next.data.changed, next.data.cancelled], [importId, 3, 0, 2]);
  const d = await page('ano=2026');
  assert.equal(d.imports.length, 1);
  assert.deepEqual([d.imports[0].files, d.imports[0].added, d.imports[0].cancelled, d.imports[0].first_day, d.imports[0].last_day, d.imports[0].user_name],
    [FILES, 5, 3, '2026-06-10', '2027-01-03', 'vasco']);
  const rows = await db.all('SELECT * FROM fin_bookings ORDER BY ref');
  assert.equal(rows.length, 5);
  assert.doesNotMatch(JSON.stringify(rows), /Cliente Teste|Hóspede Teste|País Teste/);
  const vale1 = rows.find(r => r.ref === '90000001');
  assert.deepEqual([vale1.gross, vale1.commission, vale1.platform, vale1.cancelled, vale1.updated_by], [1080, 150, 'Booking.com', null, fin.id]);
});

test('ver antes de guardar: quantas já estão na app, quantas passam a canceladas e quantas já tinham a limpeza', async () => {
  assert.equal((await call('POST', '/api/financas/reservas/ver', fin, { refs: 'x' })).status, 400);
  const v = await call('POST', '/api/financas/reservas/ver', fin, { refs: ['90000001', '90000002', '99999999', 'não vale'], cancelled_refs: ['90000001', '90000002'], paid_refs: ['90000002'] });
  assert.deepEqual(v.data, { existing: 2, to_cancel: 1, known: 0 });
});

test('carregar outra vez: a limpeza que já se sabia fica, uma cancelada continua cancelada e a plataforma não se perde', async () => {
  const send = list => call('POST', '/api/financas/reservas', fin, { files: FILES.slice(0, 1), items: list });
  const b = { ref: '90000004', name: 'Casa do Vale by HD Properties', checkin: '2027-01-10', checkout: '2027-01-12', platform: 'Booking.com', rent: 1000, rent_vat: 1000, commission: 100 };
  await send([{ ...b, pending: 1100 }]);
  const gross = async ref => (await db.first('SELECT gross FROM fin_bookings WHERE ref = ?', ref)).gross;
  assert.equal(await gross('90000004'), 1100);
  assert.equal((await call('POST', '/api/financas/reservas/ver', fin, { refs: ['90000004'], paid_refs: ['90000004'] })).data.known, 1);
  const again = await send([{ ...b, pending: 0 }]); // já paga: o ficheiro deixa de trazer a limpeza
  assert.deepEqual([again.data.added, again.data.changed], [0, 1]);
  assert.equal(await gross('90000004'), 1100);
  await send([{ ...b, rent: 1200, rent_vat: 1200, pending: 0 }]); // o aluguer mudou: conta o novo
  assert.equal(await gross('90000004'), 1200);
  // O ficheiro das reservas outra vez (com a 90000002, que foi cancelada) e um cancelamento sem plataforma.
  await send(items.filter(x => x.ref === '90000002').map(({ cancelled, booked, amount, paid, penalty, refunded, kept, ...x }) => x));
  const rio = await db.first('SELECT cancelled, kept, platform, gross FROM fin_bookings WHERE ref = ?', '90000002');
  assert.deepEqual(rio, { cancelled: '2026-12-10', kept: 1234.56, platform: 'Airbnb.com', gross: 2000 });
  await send([{ ref: b.ref, name: b.name, checkin: b.checkin, platform: '', cancelled: '2027-01-05', kept: 0 }]); // como no ficheiro dos cancelamentos
  assert.deepEqual(await db.first('SELECT cancelled, platform, gross FROM fin_bookings WHERE ref = ?', '90000004'), { cancelled: '2027-01-05', platform: 'Booking.com', gross: 1200 });
  // Cada carregamento fica na lista (os últimos 5, o mais recente primeiro).
  const d = await page('ano=2027');
  assert.equal(d.imports.length, 5);
  assert.notEqual(d.imports[0].id, importId);
});

test('alojamentos: a casa escolhida fica lembrada, "não é uma casa da HD" não conta e uma casa apagada dá erro', async () => {
  assert.match(await error('PUT', '/api/financas/reservas/nomes', fin, { names: [] }), /Pedido inválido/);
  assert.match(await error('PUT', '/api/financas/reservas/nomes', fin, { names: [{ name: '', house_id: vale }] }), /Alojamento sem nome/);
  assert.match(await error('PUT', '/api/financas/reservas/nomes', fin, { names: [{ name: 'Casa do Rio - Vista Mar', house_id: 9999 }] }), /já não existe/);
  assert.match(await error('PUT', '/api/financas/reservas/nomes', fin, { names: [{ name: 'Casa do Rio - Vista Mar', house_id: rio, how: 'adivinhada' }] }), /Valor inválido em correspondência/);
  // Ainda sem casa: os alojamentos aparecem por escolher e as reservas não contam nas casas.
  let d = await page('mes=2026-12');
  assert.deepEqual(d.names.map(n => [n.name, n.house_id, n.how, n.bookings]),
    [['Casa da Ponte', null, null, 2], ['Casa do Rio - Vista Mar', null, null, 1], ['Casa do Vale by HD Properties', null, null, 3]]);
  assert.deepEqual(d.by_house, []);
  assert.deepEqual(d.unassigned.map(u => [u.name, u.n, u.cancelled, u.gross]).sort(), [['Casa da Ponte', 0, 1, 0], ['Casa do Rio - Vista Mar', 0, 1, 1234.56], ['Casa do Vale by HD Properties', 1, 0, 1080]]);
  const ok = await call('PUT', '/api/financas/reservas/nomes', fin, { names: [
    { name: 'Casa do Vale by HD Properties', house_id: vale, how: 'igual' }, { name: 'Casa do Rio - Vista Mar', house_id: rio },
    { name: 'Casa da Ponte', ignored: true, house_id: ponte },
  ] });
  assert.equal(ok.status, 200);
  d = await page('mes=2026-12');
  assert.deepEqual(d.names.map(n => [n.name, n.house_id, n.ignored, n.how]),
    [['Casa da Ponte', null, 1, 'ignorar'], ['Casa do Rio - Vista Mar', rio, 0, 'escolha'], ['Casa do Vale by HD Properties', vale, 0, 'igual']]);
  assert.deepEqual(d.unassigned, []);
  assert.deepEqual(d.by_house.map(h => [h.house_id, h.n, h.cancelled, h.gross, h.fees, h.nights]).sort(), [[vale, 1, 0, 1080, 150, 4], [rio, 0, 1, 1234.56, 0, null]].sort());
  // As plataformas: sem as do alojamento que não é uma casa da HD (a Holidu.com só tinha a reserva da Casa da Ponte).
  assert.deepEqual(d.platforms.map(p => [p.platform, p.n, p.cancelled, p.gross, p.fees]).sort(), [['Airbnb.com', 0, 1, 1234.56, 0], ['Booking.com', 1, 0, 1080, 150]].sort());
  // Agora sim, a Casa da Ponte.
  await call('PUT', '/api/financas/reservas/nomes', fin, { names: [{ name: 'Casa da Ponte', house_id: ponte }] });
  assert.equal((await page('mes=2026-12')).names.find(n => n.name === 'Casa da Ponte').how, 'escolha');
});

test('meses: as contas das casas só usam a Avantio nos meses com o ficheiro das reservas carregado', async () => {
  const d = await page('ano=2026');
  assert.deepEqual(d.months.map(m => [m.ym, m.n, m.cancelled, m.covered]), [['2026-06', 0, 1, false], ['2026-12', 1, 2, true], ['2027-01', 1, 1, true]]);
  const r = await call('POST', '/api/financas/contratos', fin, { name: 'Bloco Teste', rent: 1000, from_ym: '2026-01', house_ids: [vale, rio] });
  assert.equal(r.status, 200);
  assert.equal((await call('POST', '/api/financas/comissao', fin, { house_id: ponte, percent: 25, from_ym: '2026-01' })).status, 200);
  // Junho: só o cancelamento (ficaram 300 €), sem o ficheiro das reservas: não conta.
  const june = (await call('GET', '/api/financas/rendas?mes=2026-06', fin)).data;
  assert.deepEqual(june.bookings, []);
  assert.equal(rentRows(june, '2026-06')[0].revenue, null);
  // Dezembro: a reserva da Casa do Vale e o que ficou do cancelamento da Casa do Rio; a faturação escrita não conta.
  assert.equal((await call('PUT', `/api/financas/rendas/${r.data.id}/2026-12`, fin, { revenue: 9999, electricity: 50 })).status, 200);
  const dec = (await call('GET', '/api/financas/rendas?mes=2026-12', fin)).data;
  const [row] = rentRows(dec, '2026-12');
  assert.deepEqual([row.revenue, row.platform, row.costs, row.left], [2183.55, 150, 1200, 983.55]);
  assert.deepEqual([row.bookings.n, row.bookings.cancelled], [1, 1]);
  // Janeiro, à comissão: a Casa da Ponte (reserva direta, sem comissão), com a percentagem só desse mês.
  assert.equal((await call('PUT', `/api/financas/comissao/${ponte}/2027-01`, fin, { percent: 30 })).status, 200);
  const jan = (await call('GET', '/api/financas/comissao?mes=2027-01', fin)).data;
  const c = commissionRows(jan, '2027-01').find(x => x.id === ponte);
  assert.deepEqual([c.revenue, c.platform, c.percent, c.hd], [471.7, 0, 30, 141.51]);
  // Onde conta cada casa, para a página.
  assert.deepEqual((await page('mes=2027-01')).rented.map(x => [x.house_id, x.name]).sort(), [[vale, 'Bloco Teste'], [rio, 'Bloco Teste']].sort());
  assert.deepEqual((await page('mes=2027-01')).commission.map(x => x.house_id), [ponte]);
});

test('lista: as reservas de uma casa, de um alojamento ou de uma plataforma, no mês ou no ano', async () => {
  const list = async q => (await call('GET', `/api/financas/reservas/lista?${q}`, fin)).data.rows.map(x => x.ref);
  assert.deepEqual(await list(`casa=${vale}&mes=2026-12`), ['90000001']);
  assert.deepEqual(await list(`casa=${vale}&ano=2026`), ['90000010', '90000001']);
  assert.deepEqual(await list(`nome=${encodeURIComponent('Casa da Ponte')}&ano=2026`), ['90000011']);
  assert.deepEqual(await list('plataforma=&mes=2027-01'), ['90000003']);
  assert.deepEqual(await list('plataforma=Airbnb.com&mes=2026-12'), ['90000002']);
  assert.equal((await call('GET', '/api/financas/reservas/lista?mes=2026-12', fin)).status, 400);
  const row = (await call('GET', `/api/financas/reservas/lista?casa=${rio}&mes=2026-12`, fin)).data.rows[0];
  assert.deepEqual([row.ref, row.cancelled, row.kept, row.gross], ['90000002', '2026-12-10', 1234.56, 2000]);
});

test('cancelamentos sem prova: o «Balanço» sem pagamento nem penalização não conta (mas vê-se quanto é)', async () => {
  // Um cancelamento feito meses antes da entrada, com o «Balanço» igual ao valor todo e nada pago nem penalização.
  const odd = { ref: '90000020', name: 'Casa do Rio - Vista Mar', checkin: '2026-12-22', checkout: '2026-12-24', platform: 'Holidu.com',
    booked: '2026-07-01', cancelled: '2026-08-01', amount: 900, paid: 0, penalty: 0, refunded: 0, kept: 900 };
  assert.deepEqual([bookingTotals([odd]).gross, keptWithoutProof(odd)], [0, 900]);
  const r = await call('POST', '/api/financas/reservas', fin, { items: [odd], files: [{ name: 'cancelamentos.xls', kind: 'cancelamentos', rows: 1, skipped: 0 }] });
  assert.equal(r.status, 200);
  const d = await page('mes=2026-12');
  const h = d.by_house.find(x => x.house_id === rio);
  assert.deepEqual([h.cancelled, h.gross, h.kept, h.balance], [2, 1234.56, 1234.56, 2134.56]);
  const p = d.platforms.find(x => x.platform === 'Holidu.com');
  assert.deepEqual([p.cancelled, p.gross, p.kept, p.balance], [2, 0, 0, 900]); // com o da Casa da Ponte, em que nada ficou
  // A lista mostra o que conta (nada) e o «Balanço» da Avantio.
  const rows = (await call('GET', `/api/financas/reservas/lista?casa=${rio}&mes=2026-12`, fin)).data.rows;
  assert.deepEqual(rows.map(x => [x.ref, x.kept, x.balance]), [['90000002', 1234.56, 1234.56], ['90000020', 0, 900]]);
  // As contas das casas não mudam.
  const [row] = rentRows((await call('GET', '/api/financas/rendas?mes=2026-12', fin)).data, '2026-12');
  assert.deepEqual([row.revenue, row.bookings.cancelled], [2183.55, 2]);
});

test('carregar outra vez o mesmo ficheiro: as reservas iguais não se reescrevem (a base de dados tem uma quota diária)', async () => {
  const send = list => call('POST', '/api/financas/reservas', fin, { files: FILES.slice(0, 1), items: list });
  const b = { ref: '90000030', name: 'Casa da Serra', checkin: '2027-02-01', checkout: '2027-02-03', platform: 'Booking.com', rent: 500, rent_vat: 500, commission: 75, pending: 560 };
  const first = await send([b]);
  assert.deepEqual([first.data.added, first.data.changed, first.data.same], [1, 0, 0]);
  const again = await send([b, { ...b, ref: '90000031' }]);
  assert.deepEqual([again.data.added, again.data.changed, again.data.same], [1, 0, 1]);
  assert.equal((await db.first('SELECT import_id FROM fin_bookings WHERE ref = ?', b.ref)).import_id, first.data.import_id); // não se reescreveu
  assert.deepEqual(await db.first('SELECT added, changed FROM fin_booking_imports WHERE id = ?', again.data.import_id), { added: 1, changed: 0 });
  // Um valor diferente: essa reescreve-se.
  const changed = await send([{ ...b, commission: 80 }, { ...b, ref: '90000031' }]);
  assert.deepEqual([changed.data.added, changed.data.changed, changed.data.same], [0, 1, 1]);
  assert.deepEqual(await db.first('SELECT commission, import_id FROM fin_bookings WHERE ref = ?', b.ref), { commission: 80, import_id: changed.data.import_id });
  // Já paga (o ficheiro deixa de trazer a limpeza): muda o «Pendente», mas o valor com a limpeza fica; da vez seguinte,
  // igual, já não se reescreve.
  const paid = { ...b, commission: 80, pending: 0 };
  assert.deepEqual([(await send([paid])).data.changed, (await db.first('SELECT gross FROM fin_bookings WHERE ref = ?', b.ref)).gross], [1, 560]);
  assert.deepEqual([(await send([paid])).data.same, (await db.first('SELECT gross FROM fin_bookings WHERE ref = ?', b.ref)).gross], [1, 560]);
});
