// Seguros AL (só com acesso total): páginas #seguros, #seguros/apolices, #seguros/apolice-3, #seguros/custos
// e #seguros/definicoes, os dados de cada uma e as ações dos botões (todas com o prefixo "i-").
import { api, toast, confirmDialog, eur } from '../core.js';
import { model, renderPanel, houseRows, houseCount, emptyPanelFilter, renderPolicies, policyList, renderPolicy, costsData, renderCosts, costsCsv, renderSettings, periodText } from './views.js';
import { openPolicyForm, openRenewForm, uploadDocs } from './forms.js';

export const INSURANCE_TITLES = {
  seguros: 'Seguros das casas', 'seguros-apolices': 'Apólices', 'seguros-custos': 'Custos dos seguros', 'seguros-definicoes': 'Definições dos seguros',
};

export function parseInsuranceRoute(h) {
  if (h === 'seguros') return { name: 'seguros' };
  const p = h.match(/^seguros\/apolice-(\d+)$/);
  if (p) return { name: 'seguros-apolice', id: Number(p[1]) };
  const m = h.match(/^seguros\/(apolices|custos|definicoes)$/);
  return m ? { name: `seguros-${m[1]}` } : null;
}

const ins = { data: null, model: null, policy: null, settings: null };
const panelFilter = emptyPanelFilter();
const listFilter = { q: '', status: 'ativas' };
let costYear = null;
let show = async () => {};

export const insuranceTitle = r => (r.name === 'seguros-apolice' && ins.policy?.house ? `Seguro · ${ins.policy.house.name}` : INSURANCE_TITLES[r.name] || 'Seguros');

async function loadData() {
  ins.data = await api('/seguros');
  ins.model = model(ins.data);
}

export async function loadInsurance(r) {
  const jobs = [loadData()];
  if (r.name === 'seguros-apolice') jobs.push(api(`/seguros/${r.id}`).then(d => { ins.policy = d; }));
  if (r.name === 'seguros-definicoes') jobs.push(api('/seguros/definicoes').then(d => { ins.settings = d; }));
  await Promise.all(jobs);
}

export function drawInsurance(r) {
  return {
    seguros: () => renderPanel(ins.data, ins.model, panelFilter),
    'seguros-apolices': () => renderPolicies(ins.model, listFilter),
    'seguros-apolice': () => renderPolicy(ins.policy, ins.model),
    'seguros-custos': () => renderCosts(costsData(ins.data, ins.model, costYear)),
    'seguros-definicoes': () => renderSettings(ins.settings),
  }[r.name]();
}

// Depois de guardar: ir para outra página ou voltar a carregar a atual.
const after = (opts = {}) => {
  if (opts.goto && location.hash !== '#' + opts.goto) location.hash = opts.goto;
  else show({ keepScroll: true });
};
const redraw = () => show({ keepScroll: true, noLoad: true });

// O botão "Nova apólice" do topo também aparece na página Conta (dentro da área), antes de os dados estarem carregados.
async function ready() {
  if (!ins.data) await loadData();
  return ins.data;
}

const policyById = pid => ins.data?.policies.find(p => p.id === pid) || (ins.policy?.policy.id === pid ? ins.policy.policy : null);
const houseName = hid => ins.data?.houses.find(h => h.id === hid)?.name || '';
const current = () => ins.policy.policy;

async function setStatus(status) {
  try {
    await api(`/seguros/${current().id}/estado`, { method: 'PUT', body: { status } });
    toast(status === 'ativa' ? 'Apólice ativa outra vez.' : 'Apólice terminada.');
    show({ keepScroll: true });
  } catch (err) { toast(err.message, true); }
}

function redrawHouses() {
  const box = document.getElementById('insHouses'), count = document.getElementById('insHouseCount');
  if (box) box.innerHTML = String(houseRows(ins.model, panelFilter));
  if (count) count.innerHTML = String(houseCount(ins.model, panelFilter));
}

export const insuranceActions = {
  'i-new': async el => {
    try { const d = await ready(); openPolicyForm({ houses: d.houses, house: el.dataset.house ? Number(el.dataset.house) : null }, after); }
    catch (err) { toast(err.message, true); }
  },
  'i-edit': () => openPolicyForm({ houses: ins.data.houses, policy: current() }, after),
  'i-renew': el => {
    const p = policyById(Number(el.dataset.id));
    if (p) openRenewForm(p, houseName(p.house_id), after);
  },
  'i-end': async () => {
    if (!await confirmDialog({
      title: 'Terminar apólice',
      text: 'A apólice deixa de dar avisos e de contar como seguro da casa. Fica guardada, com os documentos e o histórico, e pode voltar a ser ativada.',
      action: 'Terminar', ico: 'archive',
    })) return;
    setStatus('terminada');
  },
  'i-reactivate': () => setStatus('ativa'),
  'i-delete': async () => {
    const p = current();
    if (!await confirmDialog({
      title: 'Apagar apólice',
      text: 'A apólice é apagada definitivamente, com os documentos, o histórico das renovações e os avisos. Os prémios deixam de contar nos custos. Para deixar de a usar sem perder nada, use Terminar.',
    })) return;
    try {
      await api(`/seguros/${p.id}`, { method: 'DELETE' });
      toast('Apólice apagada.');
      location.hash = 'seguros/apolices';
    } catch (err) { toast(err.message, true); }
  },
  'i-delete-doc': async el => {
    const f = ins.policy.files.find(x => x.id === Number(el.dataset.id));
    if (!f || !await confirmDialog({ title: 'Apagar documento', text: `O documento "${f.name}" é apagado definitivamente.` })) return;
    try { await api(`/seguros/ficheiros/${f.id}`, { method: 'DELETE' }); toast('Documento apagado.'); show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  },
  'i-delete-renewal': async el => {
    const r = ins.policy.renewals.find(x => x.id === Number(el.dataset.id));
    if (!r || !await confirmDialog({
      title: 'Apagar período do histórico',
      text: `O período de ${periodText(r)}${r.premium != null ? ` (${eur(r.premium)})` : ''} é apagado e deixa de contar nos custos de ${r.start_date.slice(0, 4)}.`,
    })) return;
    try { await api(`/seguros/renovacoes/${r.id}`, { method: 'DELETE' }); toast('Período apagado.'); show({ keepScroll: true }); }
    catch (err) { toast(err.message, true); }
  },
  // Tocar outra vez no mesmo número volta a mostrar todas as casas.
  'i-cover': el => { panelFilter.cover = panelFilter.cover === el.dataset.key ? '' : el.dataset.key; redraw(); },
  'i-status': el => { listFilter.status = el.dataset.key; redraw(); },
  'i-year': el => { costYear = Number(el.dataset.key); redraw(); },
  'i-csv': () => {
    const c = costsData(ins.data, ins.model, costYear);
    const href = URL.createObjectURL(new Blob([costsCsv(c)], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href, download: `seguros-custos-${c.sel}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  },
  'i-test-email': async el => {
    el.disabled = true;
    try { await api('/seguros/definicoes/teste', { method: 'POST' }); toast(`Email de teste enviado para ${ins.settings.settings.recipients}.`); }
    catch (err) { toast(err.message, true); }
    finally { el.disabled = false; }
  },
};

/* ---------- campos das páginas dos seguros (chamados pelos eventos da aplicação) ---------- */

// Pesquisas: só se volta a desenhar a lista, para o teclado não fechar no telemóvel.
export function insuranceInput(e) {
  if (e.target.id === 'insHouseSearch') { panelFilter.q = e.target.value; redrawHouses(); return true; }
  if (e.target.id === 'insPolicySearch') {
    listFilter.q = e.target.value;
    const box = document.getElementById('insPolicies');
    if (box) box.innerHTML = String(policyList(ins.model, listFilter));
    return true;
  }
  return false;
}

export function insuranceChange(e) {
  if (e.target.id === 'insZone') { panelFilter.zone = e.target.value; redrawHouses(); return true; }
  if (e.target.id === 'insDocFile') { addDocs(e.target); return true; }
  return false;
}

async function addDocs(input) {
  const files = [...input.files], label = input.closest('label');
  if (!files.length) return;
  const kind = document.getElementById('insDocKind')?.value || 'outro';
  label.classList.add('busy');
  try {
    await uploadDocs(current().id, files, kind, (n, total) => { label.querySelector('span').textContent = total > 1 ? `A enviar ${n} de ${total}…` : 'A enviar…'; });
    toast(files.length > 1 ? 'Documentos guardados.' : 'Documento guardado.');
  } catch (err) { toast(err.message, true); }
  show({ keepScroll: true });
}

export async function insuranceSubmit(e) {
  if (e.target.id !== 'insSettingsForm') return false;
  e.preventDefault();
  const btn = document.getElementById('insSettingsSave'), box = e.target.querySelector('.form-error');
  btn.disabled = true;
  box.hidden = true;
  try {
    await api('/seguros/definicoes', { method: 'PUT', body: { recipients: e.target.querySelector('[name=recipients]').value } });
    toast('Definições guardadas.');
    show({ keepScroll: true });
  } catch (err) { box.textContent = err.message; box.hidden = false; }
  finally { btn.disabled = false; }
  return true;
}

// A aplicação dá a função que volta a desenhar a página atual.
export function initInsurance(fn) { show = fn; }
