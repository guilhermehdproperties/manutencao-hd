// Prazos, operações do histórico, "marcar como feito" e pré-visualização do email.
import { R, api, html, raw, icon, plate, field, numAttrs, fmtInputNum, fmtInputMoney, readForm, openModal, closeModal, modalHead, showFormError, busy, confirmDialog, toast, fmtDate, km, vname, taskName } from './core.js';
import { uploadFiles } from './forms-vehicle.js';

const typeOptions = Object.entries(R.TYPES);

// Valores sugeridos quando se escolhe o tipo de um prazo novo.
function suggestion(type, v, today) {
  const y = R.addDays(today, -1);
  switch (type) {
    case 'seguro': return { repeat_months: 12 };
    case 'ipo': return { due_date: v.first_registration && R.nextIpo(v.first_registration, v.category, y) };
    case 'iuc': return { due_date: v.first_registration && !R.iucExempt(v.fuel) ? R.nextIuc(v.first_registration, y) : '', repeat_months: 12 };
    case 'revisao': return { repeat_months: 12, repeat_km: 20000 };
    case 'pneus': return { repeat_km: 40000 };
    default: return {};
  }
}

export function openDeadlineForm({ deadline, vehicle: v, today }, after) {
  const isNew = !deadline;
  const d = deadline || { type: 'seguro', ...suggestion('seguro', v, today) };
  openModal(html`${modalHead(isNew ? 'Novo prazo' : 'Editar prazo', html`${plate(v.plate)}<span>${vname(v)}</span>`)}
    <form class="modal-b" id="dlForm" novalidate>
      <div class="form-grid">
        ${field('Tipo', 'type', { value: d.type, options: typeOptions })}
        <div class="field" id="titleField"${d.type === 'outro' ? '' : raw(' hidden')}><label for="f-title">Nome do prazo</label><input id="f-title" name="title" value="${d.title || ''}" placeholder="Ex.: Tacógrafo, extintor…"></div>
        ${field('Data limite', 'due_date', { type: 'date', value: d.due_date })}
        ${field('Limite de quilómetros', 'due_km', { value: fmtInputNum(d.due_km), attrs: numAttrs, hint: 'Opcional. O que chegar primeiro.' })}
        ${field('Repetir a cada (meses)', 'repeat_months', { value: d.repeat_months, attrs: numAttrs, hint: 'Vazio = não se repete por tempo.' })}
        ${field('Repetir a cada (km)', 'repeat_km', { value: fmtInputNum(d.repeat_km), attrs: numAttrs })}
        ${field('Notas', 'notes', { type: 'textarea', value: d.notes, full: true })}
      </div>
      <div class="notice info" id="dlInfo" hidden>${icon('calendar', 'ico sm')}<span></span></div>
      <p class="form-error" hidden></p>
    </form>
    <div class="modal-f">
      ${isNew ? '' : html`<button class="btn btn-danger left" type="button" id="dlDelete">${icon('trash', 'ico sm')}Apagar</button>`}
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="dlSave">${icon('check', 'ico sm')}Guardar</button>
    </div>`, { submit: () => document.getElementById('dlSave').click() });

  const form = document.getElementById('dlForm');
  const info = () => {
    const t = form.type.value, box = document.getElementById('dlInfo');
    document.getElementById('titleField').hidden = t !== 'outro';
    const text = { ipo: 'Depois de marcar como feita, a próxima IPO é calculada pela idade e categoria do veículo.', iuc: 'O IUC paga-se até ao fim do mês da matrícula, todos os anos.', seguro: 'Ao renovar, o prazo seguinte fica para a mesma data do ano seguinte.' }[t];
    box.hidden = !text;
    if (text) box.querySelector('span').textContent = text;
  };
  info();
  form.type.addEventListener('change', () => {
    if (isNew) {
      const s = suggestion(form.type.value, v, today);
      form.due_date.value = s.due_date || '';
      form.repeat_months.value = s.repeat_months ?? '';
      form.repeat_km.value = s.repeat_km ? fmtInputNum(s.repeat_km) : '';
    }
    info();
  });

  document.getElementById('dlSave').addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const body = readForm(form, ['due_km', 'repeat_months', 'repeat_km']);
      if (isNew) await api('/deadlines', { method: 'POST', body: { ...body, vehicle_id: v.id } });
      else await api(`/deadlines/${d.id}`, { method: 'PUT', body });
      closeModal(); toast(isNew ? 'Prazo adicionado. Os lembretes ficam agendados.' : 'Prazo guardado.'); after();
    } catch (err) { showFormError(err.message); }
  }));
  document.getElementById('dlDelete')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: 'Apagar prazo', text: `Vai apagar "${taskName(d)}" do ${v.plate}. Deixam de ser enviados lembretes para este prazo.` })) return;
    try { await api(`/deadlines/${d.id}`, { method: 'DELETE' }); toast('Prazo apagado.'); after(); } catch (err) { toast(err.message, true); }
  });
}

/* ---------- marcar como feito ---------- */

const CALENDAR = ['seguro', 'ipo', 'iuc'];

export function openDoneForm({ deadline: d, vehicle: v, today }, after) {
  const supplier = { seguro: v.insurer, ipo: '', iuc: 'Portal das Finanças' }[d.type] || '';
  openModal(html`${modalHead('Marcar como feito', html`${plate(v.plate)}<span>${vname(v)} · ${taskName(d)}</span>`)}
    <form class="modal-b" id="doneForm" novalidate>
      <div class="form-grid">
        ${field('Data', 'date', { type: 'date', value: today })}
        ${field('Quilómetros', 'km', { value: fmtInputNum(v.km), attrs: numAttrs })}
        ${field('Custo (€)', 'cost', { attrs: numAttrs, placeholder: '0,00' })}
        ${field('Fornecedor ou entidade', 'supplier', { value: supplier })}
        ${field('Notas', 'notes', { type: 'textarea', full: true, placeholder: 'Opcional' })}
        ${field('Fatura ou comprovativo', 'files', { type: 'file', full: true, attrs: 'multiple accept="image/*,application/pdf"', hint: 'PDF ou fotografia, até 20 MB.' })}
      </div>
      <div class="next-box">
        <label class="check" style="font-weight:600"><input type="checkbox" name="create_next" id="createNext" checked>${icon('repeat', 'ico sm')}Criar o próximo prazo</label>
        <div class="form-grid" id="nextFields">
          ${field('Próxima data', 'next_due_date', { type: 'date' })}
          ${field('Próximo limite de km', 'next_due_km', { attrs: numAttrs })}
        </div>
        <div class="nb-d" id="nextHint">A calcular…</div>
      </div>
      <p class="form-error" hidden></p>
    </form>
    <div class="modal-f"><button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="doneSave">${icon('check', 'ico sm')}Guardar</button></div>`,
  { submit: () => document.getElementById('doneSave').click() });

  const form = document.getElementById('doneForm');
  let touched = false;
  const loadNext = async () => {
    if (touched) return;
    const f = readForm(form, ['km']);
    try {
      const { next } = await api(`/deadlines/${d.id}/next?date=${encodeURIComponent(f.date || today)}&km=${f.km ?? ''}`);
      form.next_due_date.value = next?.due_date || '';
      form.next_due_km.value = next?.due_km ? fmtInputNum(next.due_km) : '';
      document.getElementById('nextHint').textContent = next
        ? 'Calculado automaticamente. Pode alterar antes de guardar. Os lembretes por email ficam agendados.'
        : 'Este prazo não se repete. Pode indicar uma nova data se quiser continuar a recebê-lo.';
      if (!next && d.type === 'renting') document.getElementById('createNext').checked = false;
    } catch { document.getElementById('nextHint').textContent = ''; }
  };
  loadNext();
  if (!CALENDAR.includes(d.type)) { form.date.addEventListener('change', loadNext); form.km.addEventListener('change', loadNext); }
  form.next_due_date.addEventListener('input', () => { touched = true; });
  form.next_due_km.addEventListener('input', () => { touched = true; });
  document.getElementById('createNext').addEventListener('change', e => { document.getElementById('nextFields').hidden = !e.target.checked; });

  document.getElementById('doneSave').addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const f = readForm(form, ['km', 'cost', 'next_due_km']);
      const create = document.getElementById('createNext').checked;
      const body = { date: f.date, km: f.km, cost: f.cost, supplier: f.supplier, notes: f.notes, create_next: create };
      if (create) { body.next_due_date = f.next_due_date || null; body.next_due_km = f.next_due_km; }
      const r = await api(`/deadlines/${d.id}/done`, { method: 'POST', body });
      await uploadFiles(v.id, [...form.files.files], 'documento', r.history_id);
      closeModal();
      toast(r.next_id ? `Registado. Próximo prazo: ${[f.next_due_date && fmtDate(f.next_due_date), f.next_due_km && km(f.next_due_km)].filter(Boolean).join(' ou ')}.` : 'Registado no histórico.');
      after();
    } catch (err) { showFormError(err.message); }
  }));
}

/* ---------- histórico ---------- */

export function openHistoryForm({ entry, vehicle, vehicles, today }, after) {
  const isNew = !entry;
  const h = entry || { date: today, category: 'reparacao' };
  const choose = !vehicle;
  openModal(html`${modalHead(isNew ? 'Registar operação' : 'Editar registo', vehicle ? html`${plate(vehicle.plate)}<span>${vname(vehicle)}</span>` : 'Compras, reparações, abastecimentos e outras despesas.')}
    <form class="modal-b" id="histForm" novalidate>
      <div class="form-grid">
        ${choose ? field('Veículo', 'vehicle_id', { full: true, options: vehicles.map(x => [x.id, `${x.plate} · ${vname(x)}`]) }) : ''}
        ${field('Data', 'date', { type: 'date', value: h.date })}
        ${field('Categoria', 'category', { value: h.category, options: Object.entries(R.HISTORY_CATEGORIES) })}
        ${field('Descrição', 'description', { value: h.description, full: true, placeholder: 'Ex.: substituição das pastilhas de travão' })}
        ${field('Custo (€)', 'cost', { value: fmtInputMoney(h.cost), attrs: numAttrs, placeholder: '0,00' })}
        ${field('Quilómetros', 'km', { value: fmtInputNum(h.km), attrs: numAttrs })}
        ${field('Fornecedor ou oficina', 'supplier', { value: h.supplier, full: true })}
        ${field('Notas', 'notes', { type: 'textarea', value: h.notes, full: true })}
        ${field(isNew ? 'Fatura ou documento' : 'Juntar mais anexos', 'files', { type: 'file', full: true, attrs: 'multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"', hint: 'PDF, fotografia ou documento do Office, até 20 MB.' })}
      </div>
      <p class="form-error" hidden></p>
    </form>
    <div class="modal-f">
      ${isNew ? '' : html`<button class="btn btn-danger left" type="button" id="histDelete">${icon('trash', 'ico sm')}Apagar</button>`}
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="histSave">${icon('check', 'ico sm')}Guardar</button>
    </div>`, { submit: () => document.getElementById('histSave').click() });

  const form = document.getElementById('histForm');
  document.getElementById('histSave').addEventListener('click', e => busy(e.currentTarget, async () => {
    try {
      const f = readForm(form, ['cost', 'km']);
      const vehicleId = choose ? Number(f.vehicle_id) : vehicle.id;
      let hid = h.id;
      if (isNew) hid = (await api('/history', { method: 'POST', body: { ...f, vehicle_id: vehicleId } })).id;
      else await api(`/history/${h.id}`, { method: 'PUT', body: f });
      await uploadFiles(isNew ? vehicleId : h.vehicle_id, [...form.files.files], 'documento', hid);
      closeModal(); toast(isNew ? 'Operação registada.' : 'Registo guardado.'); after();
    } catch (err) { showFormError(err.message); }
  }));
  document.getElementById('histDelete')?.addEventListener('click', async () => {
    if (!await confirmDialog({ title: 'Apagar registo', text: `Vai apagar "${h.description}" e os anexos deste registo.` })) return;
    try { await api(`/history/${h.id}`, { method: 'DELETE' }); toast('Registo apagado.'); after(); } catch (err) { toast(err.message, true); }
  });
}

/* ---------- email ---------- */

export async function openMailPreview(deadlineId) {
  let p;
  try { p = await api(`/deadlines/${deadlineId}/email-preview`); } catch (err) { return toast(err.message, true); }
  openModal(html`${modalHead('Email de lembrete', p.send_on && !p.note ? `Enviado a ${fmtDate(p.send_on)}, à hora definida em Definições.` : '')}
    ${p.note ? html`<div style="padding:12px 22px 0"><div class="notice info">${icon('mail', 'ico sm')}<span>${p.note}</span></div></div>` : ''}
    <dl class="mail-meta"><dt>De</dt><dd>${p.from}</dd><dt>Para</dt><dd>${p.to}</dd><dt>Assunto</dt><dd>${p.subject}</dd></dl>
    <iframe class="mail-frame" id="mailFrame" title="Pré-visualização do email" sandbox="allow-same-origin"></iframe>`, { wide: true });
  const frame = document.getElementById('mailFrame');
  frame.addEventListener('load', () => { frame.style.height = frame.contentDocument.documentElement.scrollHeight + 'px'; });
  frame.srcdoc = p.html;
}
