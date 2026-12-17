// Frota: carregar as faturas dos cartões de combustível (os PDF da Radius, soltos ou dentro do ZIP onde vêm).
// O PDF lê-se aqui, no browser, com o pdf.js (../vendor/pdfjs) e as regras de ./radius.js; para o servidor seguem só os
// abastecimentos e os carregamentos. Antes de guardar mostra-se o que vai entrar (o servidor diz o que já lá está).
import { html, icon, api, eur, plate, fmtDate, modalHead, openModal, closeModal, busy, toast } from './core.js';
import { parseRadius, fuelOf } from './radius.js';
import { filesInZip, ZipError } from './zip.js';

const CHUNK = 40; // faturas por pedido (o servidor aceita até 80)
const MAX_MB = 30;
const isPdf = f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
const isZip = f => /\.zip$/i.test(f.name) || /zip/.test(f.type);
const nf = new Intl.NumberFormat('pt-PT');
const plural = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;
const cents = n => Math.round(n * 100);

let lib = null;
async function pdfLib() {
  if (!lib) {
    lib = await import('../vendor/pdfjs/pdf.min.js');
    lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  }
  return lib;
}

// O texto de cada página, como o leitor das faturas o quer: [{ str, x, y, w }].
async function pagesOf(pdf, worker, data) {
  const doc = await pdf.getDocument({ data, worker, isEvalSupported: false, disableFontFace: true, verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      pages.push(tc.items.filter(it => typeof it.str === 'string').map(it => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width })));
    }
    return pages;
  } finally { await doc.destroy(); }
}

// Cada ficheiro (e cada PDF dentro de um ZIP) dá uma linha: nova, já carregada, sem combustível, repetida ou com problema.
async function readFiles(files, progress, alive) {
  const out = [], pdfs = [];
  for (const f of files) {
    if (f.size > MAX_MB * 1024 * 1024) out.push({ name: f.name, status: 'bad', text: `Tem mais de ${MAX_MB} MB.` });
    else if (isZip(f)) {
      try {
        const inner = await filesInZip(new Uint8Array(await f.arrayBuffer()), n => /\.pdf$/i.test(n));
        if (!inner.length) out.push({ name: f.name, status: 'bad', text: 'O ZIP não tem nenhum PDF.' });
        pdfs.push(...inner);
      } catch (err) { out.push({ name: f.name, status: 'bad', text: err instanceof ZipError ? err.message : 'Não foi possível abrir o ZIP.' }); }
    } else if (isPdf(f)) pdfs.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
    else out.push({ name: f.name, status: 'bad', text: 'Não é um PDF nem um ZIP.' });
  }
  if (pdfs.length) {
    const pdf = await pdfLib();
    const worker = new pdf.PDFWorker();
    try {
      for (const [i, f] of pdfs.entries()) {
        if (!alive()) return null;
        progress(i + 1, pdfs.length);
        try {
          const inv = parseRadius(await pagesOf(pdf, worker, f.data));
          if (!inv.number && !inv.cards.length) out.push({ name: f.name, status: 'bad', text: 'Não parece uma fatura da Radius.' });
          else if (inv.problems.length) out.push({ name: f.name, status: 'bad', text: `Os valores da fatura não batem certo (${inv.problems.slice(0, 2).join('; ')}). Não se traz.` });
          else {
            const fuel = { ...fuelOf(inv), file_name: f.name };
            out.push({ name: f.name, status: fuel.moves.length ? 'ok' : 'empty', inv: fuel });
          }
        } catch (err) {
          out.push({ name: f.name, status: 'bad', text: err?.name === 'PasswordException' ? 'O PDF está protegido por palavra-passe.' : 'Não foi possível ler este PDF.' });
        }
      }
    } finally { worker.destroy(); }
  }
  // A mesma fatura duas vezes (por exemplo, o PDF solto e o ZIP onde também está): conta só uma.
  const seen = new Set();
  for (const r of out.filter(x => x.inv)) {
    if (seen.has(r.inv.number)) r.status = 'dup'; else seen.add(r.inv.number);
  }
  return out;
}

// Pergunta ao servidor que faturas já lá estão e que cartões são novos (e o carro de cada um, pela matrícula do cartão).
async function check(rows) {
  const send = rows.filter(r => r.status === 'ok').map(r => r.inv);
  const cards = new Map();
  const old = new Set();
  for (let i = 0; i < send.length; i += CHUNK) {
    const res = await api('/fuel/invoices', { method: 'POST', body: { invoices: send.slice(i, i + CHUNK), dry_run: true } });
    res.invoices.filter(x => x.exists).forEach(x => old.add(x.number));
    res.cards_new.forEach(c => cards.set(c.code, c));
  }
  rows.forEach(r => { if (r.status === 'ok' && old.has(r.inv.number)) r.status = 'old'; });
  return [...cards.values()];
}

async function save(rows) {
  const send = rows.filter(r => r.status === 'ok').map(r => r.inv);
  let added = 0, moves = 0;
  for (let i = 0; i < send.length; i += CHUNK) {
    try {
      const res = await api('/fuel/invoices', { method: 'POST', body: { invoices: send.slice(i, i + CHUNK) } });
      added += res.added; moves += res.moves;
    } catch (err) {
      if (!added) throw err;
      throw new Error(`${err.message} Já ficaram carregadas ${plural(added, 'fatura', 'faturas')}; volte a escolher os ficheiros para carregar as restantes (as carregadas não se repetem).`);
    }
  }
  return { added, moves };
}

/* ---------- janela ---------- */

const ORDER = ['bad', 'ok', 'old', 'empty', 'dup'];
const DETAIL = {
  old: 'já estava carregada',
  empty: 'sem combustível nem carregamentos (por exemplo, a dos serviços de localização)',
  dup: 'escolhida duas vezes (conta uma vez)',
};

const pickView = () => html`<label class="fuel-pick" id="fuelPick">
    <span class="r-ico ic-soon" style="width:44px;height:44px;border-radius:12px;display:grid;place-items:center">${icon('upload')}</span>
    <b>Escolher as faturas</b>
    <small>Os PDF das faturas da Radius, ou o ZIP onde vêm. Pode escolher muitos de uma vez: as faturas já carregadas não se repetem.</small>
    <input type="file" id="fuelFiles" class="sr-only" multiple accept=".pdf,.zip,application/pdf,application/zip">
  </label>
  <p class="hint" style="margin-top:12px">Os ficheiros são lidos aqui, no seu computador ou telemóvel. Antes de guardar, mostra-se o que vai entrar.</p>`;

const readingView = (n, total) => html`<div class="fuel-sum" aria-live="polite">
    <span><b>${total ? `A ler a fatura ${nf.format(n)} de ${nf.format(total)}…` : 'A abrir os ficheiros…'}</b></span>
    <progress max="${total || 1}" value="${total ? n : 0}" style="width:100%"></progress>
  </div>`;

function fileRow(r) {
  const i = r.inv;
  if (r.status === 'bad') return html`<li class="bad"><span>${r.name}</span><b>—</b><small>${r.text}</small></li>`;
  return html`<li class="${r.status === 'ok' ? '' : 'old'}"><span>Fatura ${i.number}</span><b>${r.status === 'empty' ? '—' : eur(i.fuel_total)}</b>
    <small>${fmtDate(i.date)} · ${r.status === 'ok' ? plural(i.moves.length, 'movimento', 'movimentos') : DETAIL[r.status]}</small></li>`;
}

function previewView(rows, cards) {
  const ok = rows.filter(r => r.status === 'ok');
  const n = s => rows.filter(r => r.status === s).length;
  const moves = ok.reduce((a, r) => a + r.inv.moves.length, 0);
  const total = ok.reduce((a, r) => a + cents(r.inv.fuel_total), 0) / 100;
  const dates = ok.map(r => r.inv.date).sort();
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.inv?.date || '').localeCompare(b.inv?.date || ''));
  return html`<div class="fuel-sum">
      ${ok.length ? html`<span><b>${plural(ok.length, 'fatura nova', 'faturas novas')}</b> · ${plural(moves, 'movimento', 'movimentos')} · <b>${eur(total)}</b></span>
        <span>${dates[0] === dates.at(-1) ? `Fatura de ${fmtDate(dates[0])}.` : `Faturas de ${fmtDate(dates[0])} a ${fmtDate(dates.at(-1))}.`}</span>`
      : html`<span><b>Não há faturas novas para carregar.</b></span>`}
      ${n('old') ? html`<span>${plural(n('old'), 'fatura já estava carregada', 'faturas já estavam carregadas')}: não se repetem.</span>` : ''}
      ${n('empty') ? html`<span>${plural(n('empty'), 'fatura não tem', 'faturas não têm')} combustível nem carregamentos: não se trazem.</span>` : ''}
      ${n('bad') ? html`<span class="fin-danger">${plural(n('bad'), 'ficheiro não se pode ler', 'ficheiros não se podem ler')}: veja a lista.</span>` : ''}
    </div>
    ${cards.length ? html`<h4 class="fin-label" style="margin:16px 0 8px">Cartões novos</h4>
      <ul class="fuel-files">${cards.map(c => html`<li><span>${c.name}</span>${c.vehicle ? plate(c.vehicle.plate) : html`<span class="tag">sem carro</span>`}
        <small>${c.code}${c.vehicle ? ` · carro encontrado pela matrícula do cartão (${c.vehicle.make} ${c.vehicle.model})` : ' · o carro escolhe-se depois, em Cartões'}</small></li>`)}</ul>` : ''}
    <h4 class="fin-label" style="margin:16px 0 8px">Ficheiros</h4>
    <ul class="fuel-files">${sorted.map(fileRow)}</ul>`;
}

export function openFuelImport(after) {
  openModal(html`${modalHead('Carregar faturas do combustível', 'Os PDF da Radius, soltos ou num ZIP')}
    <div class="modal-b" id="fuelImp">${pickView()}</div>
    <div class="modal-f" id="fuelImpF"><button class="btn btn-ghost" type="button" data-close>Cancelar</button></div>`, { wide: true }).classList.add('fuel-modal');
  const box = document.getElementById('fuelImp');
  const foot = document.getElementById('fuelImpF');
  const alive = () => box.isConnected;

  const pick = () => {
    box.innerHTML = String(pickView());
    foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" data-close>Cancelar</button>`);
    const zone = document.getElementById('fuelPick');
    const input = document.getElementById('fuelFiles');
    input.addEventListener('change', () => { if (input.files.length) start([...input.files]); });
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) start([...e.dataTransfer.files]); });
  };

  const start = async files => {
    box.innerHTML = String(readingView(0, 0));
    foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" data-close>Cancelar</button>`);
    let rows, cards;
    try {
      rows = await readFiles(files, (n, total) => { if (alive()) box.innerHTML = String(readingView(n, total)); }, alive);
      if (!rows || !alive()) return;
      cards = await check(rows);
    } catch (err) {
      if (!alive()) return;
      box.innerHTML = String(html`<p class="form-error">${err.message || 'Não foi possível ler os ficheiros.'}</p>`);
      foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" data-close>Fechar</button>
        <button class="btn btn-primary" type="button" id="fuelAgain">${icon('upload', 'ico sm')}Escolher outros ficheiros</button>`);
      document.getElementById('fuelAgain').addEventListener('click', pick);
      return;
    }
    if (!alive()) return;
    const ok = rows.filter(r => r.status === 'ok');
    box.innerHTML = String(previewView(rows, cards));
    foot.innerHTML = String(html`<button class="btn btn-ghost" type="button" id="fuelAgain">Escolher outros</button>
      <button class="btn btn-ghost" type="button" data-close>${ok.length ? 'Cancelar' : 'Fechar'}</button>
      ${ok.length ? html`<button class="btn btn-primary" type="button" id="fuelSave">${icon('check', 'ico sm')}Carregar ${plural(ok.length, 'fatura', 'faturas')}</button>` : ''}`);
    document.getElementById('fuelAgain').addEventListener('click', pick);
    document.getElementById('fuelSave')?.addEventListener('click', e => busy(e.currentTarget, async () => {
      try {
        const res = await save(rows);
        closeModal();
        toast(res.added ? `${plural(res.added, 'fatura carregada', 'faturas carregadas')}: ${plural(res.moves, 'movimento', 'movimentos')}.` : 'Estas faturas já estavam carregadas.');
        after();
      } catch (err) { toast(err.message, true); }
    }, 'A carregar…'));
  };

  pick();
}
