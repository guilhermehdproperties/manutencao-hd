// Finanças: leituras usadas pelas páginas (api.js) e pelos lembretes das rendas (avisos.js).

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
