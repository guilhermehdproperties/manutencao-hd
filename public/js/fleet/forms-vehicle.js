// Formulário do veículo, quilómetros e envio de fotografias e documentos.
import { R, api, html, icon, field, numAttrs, fmtInputNum, fmtInputMoney, readForm, openModal, closeModal, modalHead, showFormError, busy, confirmDialog, toast, fmtDate, vname } from './core.js';

const NUMBERS = ['km', 'engine_cc', 'power_hp', 'seats', 'gross_weight_kg', 'purchase_price'];
const opts = obj => Object.entries(obj);

export function openVehicleForm(v, today, after) {
  const isNew = !v;
  v = v || { category: 'ligeiro_passageiros', status: 'ativo', fuel: 'Gasóleo', via_verde: 'Não' };
  openModal(html`${modalHead(isNew ? 'Novo veículo' : 'Editar ficha', isNew ? 'Os campos com * são obrigatórios.' : html`${v.plate} · ${vname(v)}`)}
    <form class="modal-b" id="vehicleForm" novalidate>
      <div class="form-section"><h4>Identificação</h4>
        <div class="form-grid three">
          ${field('Matrícula *', 'plate', { value: v.plate, placeholder: 'AA-00-AA', attrs: 'autocapitalize="characters" autocomplete="off" required' })}
          ${field('Marca *', 'make', { value: v.make, placeholder: 'Renault', attrs: 'required' })}
          ${field('Modelo *', 'model', { value: v.model, placeholder: 'Kangoo Van', attrs: 'required' })}
          ${field('Versão', 'version', { value: v.version, placeholder: '1.5 Blue dCi 95' })}
          ${field('Categoria', 'category', { value: v.category, options: opts(R.CATEGORIES) })}
          ${field('Combustível', 'fuel', { value: v.fuel, options: [['', '—'], ...R.FUELS.map(f => [f, f])] })}
          ${field('Data da 1.ª matrícula', 'first_registration', { type: 'date', value: v.first_registration, hint: 'Serve para calcular a IPO e o IUC.' })}
          ${field('N.º de quadro (VIN)', 'vin', { value: v.vin, attrs: 'autocapitalize="characters" autocomplete="off"' })}
          ${field('Cor', 'color', { value: v.color })}
        </div></div>
      <div class="form-section"><h4>Utilização</h4>
        <div class="form-grid three">
          ${field('Quilómetros atuais', 'km', { value: fmtInputNum(v.km), attrs: numAttrs })}
          ${field('Afetação (equipa ou função)', 'team', { value: v.team, placeholder: 'Equipa de limpeza' })}
          ${field('Local / base', 'base', { value: v.base, placeholder: 'Albufeira' })}
          ${field('Estado', 'status', { value: v.status, options: opts(R.STATUSES) })}
          ${field('Via Verde', 'via_verde', { value: v.via_verde, options: [['Não', 'Não'], ['Sim', 'Sim']] })}
          ${field('Cartão de frota', 'fuel_card', { value: v.fuel_card, placeholder: 'Ex.: Galp Frota' })}
        </div></div>
      <div class="form-section"><h4>Dados técnicos</h4>
        <div class="form-grid three">
          ${field('Cilindrada (cm³)', 'engine_cc', { value: v.engine_cc, attrs: numAttrs })}
          ${field('Potência (cv)', 'power_hp', { value: v.power_hp, attrs: numAttrs })}
          ${field('Caixa', 'gearbox', { value: v.gearbox, options: [['', '—'], ['Manual', 'Manual'], ['Automática', 'Automática']] })}
          ${field('Lugares', 'seats', { value: v.seats, attrs: numAttrs })}
          ${field('Peso bruto (kg)', 'gross_weight_kg', { value: v.gross_weight_kg, attrs: numAttrs })}
        </div></div>
      <div class="form-section"><h4>Seguro e compra</h4>
        <div class="form-grid three">
          ${field('Seguradora', 'insurer', { value: v.insurer })}
          ${field('N.º da apólice', 'policy_number', { value: v.policy_number })}
          ${field('Data de compra', 'purchase_date', { type: 'date', value: v.purchase_date, hint: isNew ? 'Fica registada no histórico.' : '' })}
          ${field('Valor de compra (€)', 'purchase_price', { value: fmtInputMoney(v.purchase_price), attrs: numAttrs })}
          ${field('Fornecedor / stand', 'seller', { value: v.seller })}
        </div>
        ${field('Notas', 'notes', { type: 'textarea', value: v.notes, full: true })}
      </div>
      ${isNew ? html`<div class="form-section"><h4>Prazos e lembretes</h4>
        <label class="check"><input type="checkbox" name="auto_ipo" checked><span>Criar a próxima inspeção (IPO)<small id="ipoHint">Indique a data da 1.ª matrícula.</small></span></label>
        <label class="check"><input type="checkbox" name="auto_iuc" checked><span>Criar o próximo pagamento do IUC<small id="iucHint">Indique a data da 1.ª matrícula.</small></span></label>
        <div class="form-grid">
          ${field('Próxima renovação do seguro', 'seguro_date', { type: 'date' })}
          ${field('Próxima revisão (data)', 'revisao_date', { type: 'date' })}
          ${field('Próxima revisão (km)', 'revisao_km', { attrs: numAttrs, placeholder: 'Ex.: 80 000' })}
          ${field('Revisão a cada (km)', 'revisao_every_km', { attrs: numAttrs, placeholder: 'Ex.: 20 000' })}
        </div></div>` : ''}
      <p class="form-error" hidden></p>
    </form>
    <div class="modal-f">
      ${isNew ? '' : html`<button class="btn btn-danger left" type="button" id="vehicleDelete">${icon('trash', 'ico sm')}Apagar veículo</button>`}
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="vehicleSave">${icon('check', 'ico sm')}${isNew ? 'Adicionar veículo' : 'Guardar'}</button>
    </div>`, { wide: true, submit: () => document.getElementById('vehicleSave').click() });

  const form = document.getElementById('vehicleForm');
  if (isNew) {
    const hints = () => {
      const f = readForm(form);
      const yesterday = R.addDays(today, -1);
      const ipo = f.first_registration && R.nextIpo(f.first_registration, f.category, yesterday);
      document.getElementById('ipoHint').textContent = !R.hasIpoRule(f.category) ? 'Para esta categoria, adicione a data da IPO à mão.'
        : ipo ? `Próxima IPO até ${fmtDate(ipo)}. Confirme no último certificado de inspeção.` : 'Indique a data da 1.ª matrícula.';
      document.getElementById('iucHint').textContent = R.iucExempt(f.fuel) ? 'Veículos elétricos estão isentos de IUC.'
        : f.first_registration ? `Próximo pagamento até ${fmtDate(R.nextIuc(f.first_registration, yesterday))} (mês da matrícula).` : 'Indique a data da 1.ª matrícula.';
    };
    form.addEventListener('input', hints);
    form.addEventListener('change', hints);
  }

  document.getElementById('vehicleSave').addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const f = readForm(form, [...NUMBERS, 'revisao_km', 'revisao_every_km']);
      const body = Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith('auto_') && !k.startsWith('seguro_') && !k.startsWith('revisao_')));
      if (isNew) {
        body.auto = { ipo: f.auto_ipo === 'on', iuc: f.auto_iuc === 'on', seguro_date: f.seguro_date, revisao_date: f.revisao_date, revisao_km: f.revisao_km, revisao_every_km: f.revisao_every_km };
        const r = await api('/vehicles', { method: 'POST', body });
        closeModal(); toast('Veículo adicionado.');
        after({ goto: `frota/veiculo-${r.id}` });
      } else {
        await api(`/vehicles/${v.id}`, { method: 'PUT', body });
        closeModal(); toast('Ficha guardada.');
        after();
      }
    } catch (err) { showFormError(err.message); }
  }));

  document.getElementById('vehicleDelete')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Apagar veículo', text: `Vai apagar o ${v.plate} com todos os prazos, o histórico, as fotografias e os documentos. Isto não pode ser desfeito. Se o veículo foi vendido, pode antes mudar o estado para "Vendido".`, action: 'Apagar veículo' });
    if (!ok) return;
    try { await api(`/vehicles/${v.id}`, { method: 'DELETE' }); toast('Veículo apagado.'); after({ goto: 'frota/veiculos' }); }
    catch (err) { toast(err.message, true); }
  });
}

export function openKmForm(v, today, after) {
  openModal(html`${modalHead('Atualizar quilómetros', html`${v.plate} · ${vname(v)}`)}
    <form class="modal-b" id="kmForm" novalidate><div class="form-grid">
      ${field('Quilómetros', 'km', { value: fmtInputNum(v.km), attrs: numAttrs })}
      ${field('Data da leitura', 'date', { type: 'date', value: today })}
    </div><p class="form-error" hidden></p></form>
    <div class="modal-f"><button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="kmSave">${icon('check', 'ico sm')}Guardar</button></div>`,
  { submit: () => document.getElementById('kmSave').click() });
  document.getElementById('kmSave').addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const f = readForm(document.getElementById('kmForm'), ['km']);
      await api(`/vehicles/${v.id}/km`, { method: 'POST', body: f });
      closeModal(); toast('Quilómetros atualizados.'); after();
    } catch (err) { showFormError(err.message); }
  }));
}

/* ---------- envio de ficheiros ---------- */

// Reduz fotografias grandes para no máximo 1920 px (poupa espaço e dados móveis).
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 500_000) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

// Tipos que alguns sistemas não indicam (por exemplo .docx no Windows).
const TYPE_BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain' };

// Envia um ficheiro de cada vez, tal como está.
export async function uploadFiles(vehicleId, files, kind, historyId = null) {
  const ids = [];
  for (const original of files) {
    if (original.size > 20 * 1024 * 1024) throw new Error(`"${original.name}" tem mais de 20 MB.`);
    let file = kind === 'foto' ? await shrink(original) : original;
    if (!file.type) file = new File([file], file.name, { type: TYPE_BY_EXT[file.name.split('.').pop().toLowerCase()] || 'application/octet-stream' });
    const qs = new URLSearchParams({ kind, name: file.name });
    if (historyId) qs.set('history_id', historyId);
    ids.push((await api(`/vehicles/${vehicleId}/files?${qs}`, { method: 'POST', raw: file })).id);
  }
  return ids;
}

// Abre o seletor de ficheiros do sistema (no telemóvel permite tirar a fotografia na hora).
export function pickFiles(kind) {
  return new Promise(resolve => {
    const input = document.getElementById('filePicker');
    input.value = '';
    input.accept = kind === 'foto' ? 'image/*' : 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt';
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}
