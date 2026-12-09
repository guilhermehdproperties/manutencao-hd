// Seguros: janelas da apólice (nova ou editar) e da renovação, e envio de documentos.
import { html, icon, api, toast, openModal, closeModal, modalHead, field, readForm, showFormError, busy, eur, fmtDate } from '../core.js';
import { sortHouses } from '../houses.js';
import { addDays } from '../dates.js';
import { addYears } from '../rules.js';
import { ACCEPT } from './views.js';
import * as R from './regras.js';

const MAX_FILE = 20 * 1024 * 1024;
// Valores com cêntimos aparecem sempre com duas casas (320,50 e não 320,5).
const moneyInput = n => (n == null ? '' : Number.isInteger(n) ? String(n) : Number(n).toFixed(2).replace('.', ','));
const MONEY = ['premium', 'capital_rc', 'capital_building', 'capital_contents'];

// Tipos que alguns sistemas não indicam (por exemplo .docx no Windows).
const TYPE_BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif',
  txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

// Envia os documentos um a um, tal como estão.
export async function uploadDocs(policyId, files, kind, onProgress) {
  let n = 0;
  for (const original of files) {
    onProgress?.(++n, files.length);
    if (original.size > MAX_FILE) throw new Error(`"${original.name}" tem mais de 20 MB.`);
    const file = original.type ? original
      : new File([original], original.name, { type: TYPE_BY_EXT[original.name.split('.').pop().toLowerCase()] || 'application/octet-stream' });
    await api(`/seguros/${policyId}/ficheiros?${new URLSearchParams({ kind, name: file.name })}`, { method: 'POST', raw: file });
  }
}

const sendingLabel = btn => (n, total) => { btn.textContent = total > 1 ? `A enviar o documento ${n} de ${total}…` : 'A enviar o documento…'; };
const fileField = (label, hint) => html`<div class="field full"><label for="f-files">${label}</label>
  <input id="f-files" type="file" multiple accept="${ACCEPT}"><span class="hint">${hint}</span></div>`;
const heading = text => html`<h4 class="ins-fh">${text}</h4>`;
const options = (map, empty) => [...(empty ? [['', empty]] : []), ...Object.entries(map)];
const yearAfter = start => addDays(addYears(start, 1), -1);

/* ---------- apólice: nova ou editar ---------- */

export function openPolicyForm({ houses, policies = [], policy = null, house = null }, after) {
  const p = policy;
  const list = sortHouses(houses.filter(h => h.active || h.id === p?.house_id));
  const m = openModal(html`${modalHead(p ? 'Editar apólice' : 'Nova apólice', p ? '' : 'Só a casa e o período são obrigatórios. O resto pode ser preenchido mais tarde.')}
    <form class="modal-b" id="policyForm" novalidate>
      <div class="form-error" hidden></div>
      <div class="form-grid">
        ${field('Casa', 'house_id', { value: p?.house_id ?? house ?? '', options: [['', '— Escolha a casa —'], ...list.map(h => [h.id, h.name])], full: true })}
        ${field('Seguro', 'type', { value: p?.type || R.MANDATORY, full: true, options: [['multirriscos', 'Multirriscos com responsabilidade civil (obrigatório no AL)'], ['outro', 'Outro seguro']] })}
        <div class="field full" id="typeOtherBox"${p?.type === 'outro' ? '' : ' hidden'}><label for="f-type_other">Que seguro é</label>
          <input id="f-type_other" name="type_other" value="${p?.type_other || ''}" maxlength="80" autocomplete="off" placeholder="Ex.: Acidentes pessoais, Responsabilidade civil extra"></div>

        ${heading('Seguradora')}
        ${field('Seguradora', 'insurer', { value: p?.insurer, attrs: 'maxlength="80" autocomplete="off" list="insurerList"', placeholder: 'Ex.: Fidelidade', hint: 'Pode ficar por indicar.' })}
        <datalist id="insurerList">${R.insurersOf(policies).map(i => html`<option value="${i.name}"></option>`)}</datalist>
        ${field('Nº da apólice', 'policy_number', { value: p?.policy_number, attrs: 'maxlength="60" autocomplete="off"' })}

        ${heading('Período')}
        ${field('Início', 'start_date', { type: 'date', value: p?.start_date })}
        ${field('Fim', 'end_date', { type: 'date', value: p?.end_date, hint: p ? '' : 'Ao escolher o início, fica um ano depois (pode alterar).' })}
        <label class="check"><input type="checkbox" name="auto_renew" value="1"${p && !p.auto_renew ? '' : ' checked'}> Renova-se automaticamente todos os anos</label>

        ${heading('Prémio e pagamento')}
        ${field('Prémio anual (€)', 'premium', { value: moneyInput(p?.premium), attrs: 'inputmode="decimal" autocomplete="off"', placeholder: 'Ex.: 320,50' })}
        ${field('Quem paga', 'payer', { value: p?.payer || 'hd', options: options(R.PAYERS) })}
        ${field('Pagamento', 'pay_freq', { value: p?.pay_freq || '', options: options(R.FREQS, '—') })}
        ${field('Forma de pagamento', 'pay_method', { value: p?.pay_method || '', options: options(R.METHODS, '—') })}

        ${heading('Capitais seguros (€)')}
        <div class="ins-three full">
          ${field('Responsabilidade civil', 'capital_rc', { value: moneyInput(p?.capital_rc), attrs: 'inputmode="decimal" autocomplete="off"' })}
          ${field('Edifício', 'capital_building', { value: moneyInput(p?.capital_building), attrs: 'inputmode="decimal" autocomplete="off"' })}
          ${field('Recheio', 'capital_contents', { value: moneyInput(p?.capital_contents), attrs: 'inputmode="decimal" autocomplete="off"' })}
        </div>

        ${heading('Contactos')}
        ${field('Mediador', 'broker_name', { value: p?.broker_name, attrs: 'maxlength="80" autocomplete="off"', placeholder: 'Nome do mediador ou da agência' })}
        ${field('Telefone do mediador', 'broker_phone', { type: 'tel', value: p?.broker_phone, attrs: 'maxlength="40" autocomplete="off"' })}
        ${field('Email do mediador', 'broker_email', { type: 'email', value: p?.broker_email, attrs: 'maxlength="120" autocomplete="off" autocapitalize="none"' })}
        ${field('Assistência (telefone)', 'assistance_phone', { type: 'tel', value: p?.assistance_phone, attrs: 'maxlength="40" autocomplete="off"', placeholder: 'Linha de assistência 24 horas' })}

        ${field('Notas', 'notes', { type: 'textarea', value: p?.notes, full: true, placeholder: 'Coberturas especiais, franquias, condições…' })}
        ${p ? '' : fileField('Documentos da apólice (opcional)', 'A apólice ou as condições, em PDF ou fotografia, até 20 MB cada. Também os pode juntar depois.')}
      </div>
    </form>
    <div class="modal-f">
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="pSave">${icon('check', 'ico sm')}${p ? 'Guardar' : 'Registar apólice'}</button>
    </div>`, { submit: () => save(), wide: true });

  const form = m.querySelector('#policyForm');
  const btn = m.querySelector('#pSave');
  const type = m.querySelector('#f-type'), otherBox = m.querySelector('#typeOtherBox');
  type.addEventListener('change', () => { otherBox.hidden = type.value !== 'outro'; if (!otherBox.hidden) otherBox.querySelector('input').focus(); });

  // O fim acompanha o início (um ano depois) enquanto não for escrito à mão.
  const start = m.querySelector('#f-start_date'), end = m.querySelector('#f-end_date');
  let autoEnd = !p?.end_date;
  end.addEventListener('input', () => { autoEnd = false; });
  start.addEventListener('change', () => { if (autoEnd && start.value) end.value = yearAfter(start.value); });

  async function save() {
    try {
      const d = readForm(form, MONEY);
      if (!d.house_id) throw new Error('Escolha a casa.');
      if (d.type === 'outro' && !d.type_other) throw new Error('Escreva que seguro é.');
      if (!d.start_date || !d.end_date) throw new Error('Indique o início e o fim do período.');
      if (d.end_date < d.start_date) throw new Error('O fim tem de ser depois do início.');
      const body = { ...d, house_id: Number(d.house_id), auto_renew: d.auto_renew === '1', type_other: d.type === 'outro' ? d.type_other : null };
      const files = [...(m.querySelector('#f-files')?.files || [])];
      await busy(btn, async () => {
        const pid = p ? p.id : (await api('/seguros', { method: 'POST', body })).id;
        if (p) await api(`/seguros/${p.id}`, { method: 'PUT', body });
        let failed = null;
        if (files.length) {
          try { await uploadDocs(pid, files, 'apolice', sendingLabel(btn)); } catch (e) { failed = e.message; }
        }
        closeModal();
        if (failed) toast(`A apólice ficou registada, mas um documento não foi enviado: ${failed}`, true);
        else toast(p ? 'Apólice guardada.' : 'Apólice registada.');
        after({ goto: p ? null : `alojamentos/apolice-${pid}` });
      });
    } catch (e) { showFormError(e.message); }
  }
  btn.addEventListener('click', save);
}

/* ---------- renovação ---------- */

export function openRenewForm(p, houseName, after) {
  const next = R.nextPeriod(p);
  const m = openModal(html`${modalHead('Registar renovação', `${houseName} · ${R.policyName(p)} · ${R.insurerName(p)}`)}
    <form class="modal-b" id="renewForm" novalidate>
      <div class="form-error" hidden></div>
      <p class="muted">O período atual (${fmtDate(p.start_date)} a ${fmtDate(p.end_date)}${p.premium != null ? `, ${eur(p.premium)}` : ''}) passa para o histórico e continua a contar nos custos de ${p.start_date.slice(0, 4)}.</p>
      <div class="form-grid">
        ${field('Início do novo período', 'start_date', { type: 'date', value: next.start_date })}
        ${field('Fim do novo período', 'end_date', { type: 'date', value: next.end_date })}
        ${field('Novo prémio anual (€)', 'premium', { value: moneyInput(p.premium), attrs: 'inputmode="decimal" autocomplete="off"', hint: 'Confirme o valor no aviso ou no recibo da seguradora.' })}
        ${field('Quem paga', 'payer', { value: p.payer, options: options(R.PAYERS) })}
        ${fileField('Recibo (opcional)', 'PDF ou fotografia, até 20 MB.')}
      </div>
    </form>
    <div class="modal-f">
      <button class="btn btn-ghost" type="button" data-close>Cancelar</button>
      <button class="btn btn-primary" type="button" id="rSave">${icon('repeat', 'ico sm')}Registar renovação</button>
    </div>`, { submit: () => save() });

  const form = m.querySelector('#renewForm');
  const btn = m.querySelector('#rSave');
  const start = m.querySelector('#f-start_date'), end = m.querySelector('#f-end_date');
  let autoEnd = true;
  end.addEventListener('input', () => { autoEnd = false; });
  start.addEventListener('change', () => { if (autoEnd && start.value) end.value = yearAfter(start.value); });

  async function save() {
    try {
      const d = readForm(form, ['premium']);
      if (!d.start_date || !d.end_date) throw new Error('Indique o início e o fim do novo período.');
      if (d.end_date < d.start_date) throw new Error('O fim tem de ser depois do início.');
      if (d.start_date <= p.start_date) throw new Error(`O novo período tem de começar depois de ${fmtDate(p.start_date)}.`);
      const files = [...(m.querySelector('#f-files')?.files || [])];
      await busy(btn, async () => {
        await api(`/seguros/${p.id}/renovar`, { method: 'POST', body: d });
        let failed = null;
        if (files.length) {
          try { await uploadDocs(p.id, files, 'recibo', sendingLabel(btn)); } catch (e) { failed = e.message; }
        }
        closeModal();
        if (failed) toast(`A renovação ficou registada, mas o recibo não foi enviado: ${failed}`, true);
        else toast(`Renovação registada: novo período até ${fmtDate(d.end_date)}.`);
        after({ goto: `alojamentos/apolice-${p.id}` });
      });
    } catch (e) { showFormError(e.message); }
  }
  btn.addEventListener('click', save);
}
