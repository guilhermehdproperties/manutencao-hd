// Finanças: leituras usadas pelas páginas (api.js e reservas.js) e pelos lembretes das rendas (avisos.js).
import { bad } from '../http.js';
import { todayLisbon } from '../../public/js/dates.js';
import { isYm, isYear } from '../../public/js/financas/regras.js';

export const allHouses = db => db.all('SELECT id, name, active FROM houses ORDER BY active DESC, name COLLATE NOCASE');

// Meses de época guardados em JSON ({"6": 7500.5}); um valor estragado conta como sem época.
export function parseSeason(text) {
  if (!text) return null;
  try {
    const o = JSON.parse(text);
    const out = {};
    for (let m = 1; m <= 12; m++) if (typeof o?.[m] === 'number' && Number.isFinite(o[m])) out[m] = o[m];
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

// As rendas de um contrato (ou de todos), pela ordem do primeiro mês em que contam.
export async function contractRents(db, contractId = null) {
  const rows = await db.all(`SELECT contract_id, from_ym, rent, season FROM fin_contract_rents${contractId ? ' WHERE contract_id = ?' : ''} ORDER BY from_ym`,
    ...(contractId ? [contractId] : []));
  return rows.map(r => ({ ...r, season: parseSeason(r.season) }));
}

// Contratos de renda, cada um com as suas casas (house_ids) e as suas rendas (rents).
export async function contractsWithHouses(db) {
  const [contracts, links, rents] = await Promise.all([
    db.all('SELECT * FROM fin_contracts ORDER BY name COLLATE NOCASE'),
    db.all('SELECT contract_id, house_id FROM fin_contract_houses'),
    contractRents(db),
  ]);
  return contracts.map(c => ({
    ...c,
    house_ids: links.filter(l => l.contract_id === c.id).map(l => l.house_id),
    rents: rents.filter(r => r.contract_id === c.id).map(({ contract_id, ...r }) => r),
  }));
}

// Ano pedido no endereço (?ano=AAAA); sem ele, o ano atual.
export function yearParam(url) {
  const year = url.searchParams.get('ano') || todayLisbon().slice(0, 4);
  if (!isYear(year)) throw bad('Ano inválido.');
  return year;
}

// Período pedido no endereço: um mês (?mes=AAAA-MM; sem ele, o mês atual) ou o ano todo (?ano=AAAA), do primeiro ao
// último mês. A resposta leva o mês (ym) ou o ano (year).
export function periodParam(url) {
  if (url.searchParams.has('ano')) {
    const year = yearParam(url);
    return { from: `${year}-01`, to: `${year}-12`, out: { year } };
  }
  const ym = url.searchParams.get('mes') || todayLisbon().slice(0, 7);
  if (!isYm(ym)) throw bad('Mês inválido.');
  return { from: ym, to: ym, out: { ym } };
}
