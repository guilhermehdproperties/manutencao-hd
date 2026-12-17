// Frota (para quem tem esta área): páginas #frota, #frota/veiculos, #frota/veiculo-3, #frota/prazos, #frota/historico,
// #frota/combustivel e #frota/avisos (antes #frota/definicoes), os dados de cada uma e as ações dos botões (prefixo "f-").
// O formulário e o email de teste da página Avisos são os das outras áreas (../views-avisos.js).
import { api, html, icon, toast, confirmDialog, fileUrl } from './core.js';
import { renderPainel, renderVeiculos, rankDeadlines, setTileFilter, setVehicleFilter } from './dashboard.js';
import { renderVeiculo, setPhoto, setHistFilter } from './vehicle.js';
import { renderPrazos, renderHistorico, renderAvisosFrota, setTypeFilter, histFilters, importSummary } from './other.js';
import { openVehicleForm, openKmForm, uploadFiles, pickFiles } from './forms-vehicle.js';
import { openDeadlineForm, openDoneForm, openHistoryForm, openMailPreview } from './forms-ops.js';
import { renderCombustivel, fuelUi, openCardForm } from './fuel.js';

export const FLEET_TITLES = { frota: 'Painel da frota', 'frota-veiculos': 'Veículos', 'frota-prazos': 'Prazos da frota', 'frota-historico': 'Histórico da frota',
  'frota-combustivel': 'Combustível da frota', 'frota-avisos': 'Avisos da frota' };

export function parseFleetRoute(h) {
  if (h === 'frota') return { name: 'frota' };
  const v = h.match(/^frota\/veiculo-(\d+)$/);
  if (v) return { name: 'frota-veiculo', id: Number(v[1]) };
  // As definições passaram a chamar-se Avisos (como nas outras áreas).
  if (h === 'frota/definicoes') { history.replaceState(null, '', '#frota/avisos'); return { name: 'frota-avisos' }; }
  const p = h.match(/^frota\/(veiculos|prazos|historico|combustivel|avisos)$/);
  return p ? { name: `frota-${p[1]}` } : null;
}

const fleet = { overview: null, vehicle: null, history: null, settings: null, imp: null, fuel: null };
let route = { name: 'frota' };
let show = async () => {};

export const fleetTitle = r => r.name === 'frota-veiculo' && fleet.vehicle ? fleet.vehicle.vehicle.plate : FLEET_TITLES[r.name];

const historyQuery = () => new URLSearchParams(Object.fromEntries(Object.entries(histFilters).filter(([, v]) => v)));
const imported = () => Boolean(fleet.overview?.emails.settings.imported);

export async function loadFleet(r) {
  route = r;
  const jobs = [api('/overview').then(o => { fleet.overview = o; })];
  if (r.name === 'frota-veiculo') jobs.push(api(`/vehicles/${r.id}`).then(v => { fleet.vehicle = v; }));
  if (r.name === 'frota-historico') jobs.push(api(`/history?${historyQuery()}`).then(x => { fleet.history = x.history; }));
  if (r.name === 'frota-combustivel') jobs.push(api(`/fuel${fuelUi.year ? `?year=${fuelUi.year}` : ''}`).then(x => { fleet.fuel = x; fuelUi.year = x.year; }));
  if (r.name === 'frota-avisos') jobs.push(api('/settings').then(s => { fleet.settings = s; }));
  await Promise.all(jobs);
  // Enquanto os dados não forem trazidos da antiga aplicação, o painel mostra quantos há lá e o botão para os trazer.
  fleet.imp = imported() ? null : await api('/import');
}

// Aviso no topo do painel até os dados da antiga aplicação serem trazidos.
function importCard() {
  const imp = fleet.imp;
  if (!imp || imp.done) return '';
  if (!imp.available) return html`<div class="notice warn" style="margin-bottom:20px">${icon('alert', 'ico sm')}<span>A ligação à antiga aplicação da frota não está configurada, por isso ainda não é possível trazer os dados.</span></div>`;
  return html`<section class="card import-card">
    <div class="card-b">
      <div><h2>Os dados da frota ainda estão na antiga aplicação</h2>
        <p>Lá estão ${importSummary(imp.old)}. Ao trazê-los, ficam aqui com tudo o que têm (fotografias, documentos e emails já enviados) e a antiga aplicação passa a ser só uma cópia de segurança: deixa de enviar lembretes e manda para aqui quem a abrir. Os lembretes passam a sair daqui, sem repetir os que já foram enviados.</p></div>
      <div>${imp.ready
        ? html`<button class="btn btn-primary" type="button" data-action="f-import">${icon('download', 'ico sm')}Trazer os dados da frota</button>`
        : html`<button class="btn btn-primary" type="button" disabled>${icon('download', 'ico sm')}Trazer os dados da frota</button>
          <p class="hint">A antiga aplicação ainda não está preparada para a mudança. O botão fica disponível quando estiver.</p>`}</div>
    </div>
  </section>`;
}

export function drawFleet(r) {
  const o = fleet.overview;
  const waiting = Boolean(fleet.imp?.available && !fleet.imp.done);
  const out = {
    frota: () => html`${importCard()}${renderPainel(o, waiting)}`,
    'frota-veiculos': () => renderVeiculos(o, waiting),
    'frota-veiculo': () => renderVeiculo(fleet.vehicle, o.emails.settings),
    'frota-prazos': () => renderPrazos(o),
    'frota-historico': () => renderHistorico(o, fleet.history),
    'frota-combustivel': () => renderCombustivel(fleet.fuel, o),
    'frota-avisos': () => renderAvisosFrota(fleet.settings),
  }[r.name]();
  return out;
}

// Número no sino do topo: prazos vencidos ou desta semana.
export function updateBell() {
  const bell = document.getElementById('bellCount');
  if (!bell || !fleet.overview) return;
  const o = fleet.overview;
  const n = rankDeadlines(o.deadlines, o.vehicles, o.today).filter(x => x.s.key === 'crit' || x.s.key === 'warn').length;
  bell.textContent = n; bell.hidden = !n;
}

// Depois de guardar num formulário: ir para outra página ou recarregar a atual.
const after = (opts = {}) => {
  if (opts.goto && location.hash !== '#' + opts.goto) location.hash = opts.goto;
  else show();
};

const today = () => fleet.overview.today;
const vehicleById = vid => fleet.overview.vehicles.find(v => v.id === vid) || (fleet.vehicle?.vehicle.id === vid ? fleet.vehicle.vehicle : null);
const deadlineById = did => (fleet.vehicle?.deadlines || []).find(d => d.id === did) || fleet.overview.deadlines.find(d => d.id === did);
const historyById = hid => (fleet.vehicle?.history || []).find(h => h.id === hid) || (fleet.history || []).find(h => h.id === hid);
const redraw = () => show({ keepScroll: true, noLoad: true });

// Antes de trazer os dados, não se criam veículos aqui (a importação só se faz para uma frota vazia).
const mustImportFirst = () => {
  if (fleet.imp?.available && !fleet.imp.done && !imported()) { toast('Traga primeiro os dados da antiga aplicação (botão no painel da frota).', true); return true; }
  return false;
};

export const fleetActions = {
  'f-new-vehicle': () => { if (!mustImportFirst()) openVehicleForm(null, today(), after); },
  'f-edit-vehicle': () => openVehicleForm(fleet.vehicle.vehicle, today(), after),
  'f-update-km': () => openKmForm(fleet.vehicle.vehicle, today(), after),
  'f-tile': el => { setTileFilter(el.dataset.key); redraw(); },
  'f-vehicle-status': el => { setVehicleFilter(undefined, el.dataset.key); redraw(); },
  'f-type-filter': el => { setTypeFilter(el.dataset.key); redraw(); },
  'f-hist-filter': el => { setHistFilter(el.dataset.key); redraw(); },
  'f-photo': el => { setPhoto(Number(el.dataset.index)); redraw(); },
  'f-done': el => { const d = deadlineById(Number(el.dataset.id)); openDoneForm({ deadline: d, vehicle: vehicleById(d.vehicle_id), today: today() }, after); },
  'f-edit-deadline': el => { const d = deadlineById(Number(el.dataset.id)); openDeadlineForm({ deadline: d, vehicle: vehicleById(d.vehicle_id), today: today() }, after); },
  'f-new-deadline': () => openDeadlineForm({ vehicle: fleet.vehicle.vehicle, today: today() }, after),
  'f-mail-preview': el => openMailPreview(Number(el.dataset.id)),
  'f-new-history': () => {
    if (route.name !== 'frota-veiculo' && !fleet.overview.vehicles.length) return toast('Adicione primeiro um veículo.', true);
    openHistoryForm({ vehicle: route.name === 'frota-veiculo' ? fleet.vehicle.vehicle : null, vehicles: fleet.overview.vehicles, today: today() }, after);
  },
  'f-edit-history': el => { const h = historyById(Number(el.dataset.id)); openHistoryForm({ entry: h, vehicle: vehicleById(h.vehicle_id), vehicles: fleet.overview.vehicles, today: today() }, after); },
  'f-fuel-import': async () => {
    if (mustImportFirst()) return;
    const { openFuelImport } = await import('./fuel-import.js');
    openFuelImport(() => after({ goto: 'frota/combustivel' }));
  },
  'f-fuel-card': el => {
    const card = (fleet.fuel?.cards || []).find(c => c.id === Number(el.dataset.id)) || (fleet.vehicle?.fuel?.cards || []).find(c => c.id === Number(el.dataset.id));
    if (card) openCardForm(card, fleet.overview.vehicles, after);
  },
  'f-fuel-more': () => { fuelUi.shown += 100; redraw(); },
  'f-fuel-invoices': () => { fuelUi.allInvoices = true; redraw(); },
  'f-fuel-of': el => {
    fuelUi.who = `v${el.dataset.id}`; fuelUi.year = today().slice(0, 4); fuelUi.shown = 40;
    location.hash = '#frota/combustivel';
  },
  'f-fuel-invoice-delete': async el => {
    if (!await confirmDialog({ title: `Apagar a fatura ${el.dataset.number}`, text: 'Os movimentos desta fatura deixam de contar. Pode voltar a carregá-la depois, se for preciso.' })) return;
    try { await api(`/fuel/invoices/${el.dataset.id}`, { method: 'DELETE' }); toast('Fatura apagada.'); show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  },
  'f-add-photos': () => addFiles('foto'),
  'f-add-docs': () => addFiles('documento'),
  'f-cover': async el => {
    try { await api(`/vehicles/${fleet.vehicle.vehicle.id}/cover`, { method: 'PUT', body: { file_id: Number(el.dataset.id) } }); toast('Fotografia de capa alterada.'); show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  },
  'f-delete-file': async el => {
    if (!await confirmDialog({ title: 'Apagar ficheiro', text: 'O ficheiro é apagado definitivamente.' })) return;
    try { await api(`/files/${el.dataset.id}`, { method: 'DELETE' }); setPhoto(0); toast('Ficheiro apagado.'); show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  },
  'f-run-reminders': async el => {
    el.disabled = true;
    try {
      const r = await api('/reminders/run', { method: 'POST' });
      toast(r.skipped ? `Nada enviado: ${r.skipped}.` : r.sent || r.failed ? `${r.sent} ${r.sent === 1 ? 'email enviado' : 'emails enviados'}${r.failed ? `, ${r.failed} falharam` : ''}.` : 'Não há lembretes por enviar hoje.', Boolean(r.failed));
    } catch (err) { toast(err.message, true); }
    finally { el.disabled = false; show({ keepScroll: true }); }
  },
  'f-import': async el => {
    const imp = fleet.imp;
    if (!await confirmDialog({
      title: 'Trazer os dados da frota',
      text: `Vão ser trazidos ${importSummary(imp.old)}. A antiga aplicação deixa de enviar lembretes e passa a mandar para aqui quem a abrir; os dados dela ficam lá como cópia de segurança.`,
      action: 'Trazer os dados',
      danger: false,
      ico: 'download',
    })) return;
    el.disabled = true;
    toast('A trazer os dados da frota…');
    try {
      const r = await api('/import', { method: 'POST' });
      toast(r.ok ? `Dados trazidos: ${importSummary(r.counts)}.` : 'Os dados foram trazidos, mas as contas não batem certo. Avise quem gere a aplicação.', !r.ok);
      show({ keepScroll: true });
    } catch (err) { toast(err.message, true); el.disabled = false; }
  },
  'f-backup': async el => {
    el.disabled = true;
    toast('A preparar a cópia…');
    try {
      const { zipSync, strToU8 } = await import('./vendor/fflate.js');
      const data = await api('/export');
      const entries = { 'dados.json': strToU8(JSON.stringify(data, null, 2)) };
      for (const f of data.files) {
        const r = await fetch(fileUrl(f.id, true));
        if (r.ok) entries[`ficheiros/${f.id}-${f.name.replace(/[\\/]/g, '_')}`] = new Uint8Array(await r.arrayBuffer());
      }
      const href = URL.createObjectURL(new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' }));
      const a = Object.assign(document.createElement('a'), { href, download: `frota-copia-${today()}.zip` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
      toast(`Cópia descarregada: ${data.vehicles.length} veículos e ${data.files.length} ficheiros.`);
    } catch (err) { toast(err.message, true); }
    finally { el.disabled = false; }
  },
};

async function addFiles(kind) {
  const files = await pickFiles(kind);
  if (!files.length) return;
  toast(files.length === 1 ? 'A enviar o ficheiro…' : `A enviar ${files.length} ficheiros…`);
  try {
    await uploadFiles(fleet.vehicle.vehicle.id, files, kind);
    toast(kind === 'foto' ? 'Fotografias guardadas.' : 'Documentos guardados.');
    show({ keepScroll: true });
  } catch (err) { toast(err.message, true); }
}

/* ---------- campos das páginas da frota (chamados pelos eventos da aplicação) ---------- */

export function fleetInput(e) {
  if (e.target.id !== 'vehicleSearch') return false;
  const pos = e.target.selectionStart;
  setVehicleFilter(e.target.value);
  redraw().then(() => {
    const s = document.getElementById('vehicleSearch');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  return true;
}

export function fleetChange(e) {
  if (e.target.id === 'fuel-year') { fuelUi.year = e.target.value; fuelUi.shown = 40; fuelUi.allInvoices = false; show({ keepScroll: true }); return true; }
  if (e.target.id === 'fuel-who') { fuelUi.who = e.target.value; fuelUi.shown = 40; redraw(); return true; }
  const key = { 'hf-vehicle': 'vehicle_id', 'hf-category': 'category', 'hf-year': 'year' }[e.target.id];
  if (!key) return false;
  histFilters[key] = e.target.value;
  show({ keepScroll: true });
  return true;
}

export function fleetKeydown(e) {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.hist-row')) { e.preventDefault(); fleetActions['f-edit-history'](e.target); return true; }
  return false;
}

// A aplicação dá a função que volta a desenhar a página atual.
export function initFleet(fn) { show = fn; }
