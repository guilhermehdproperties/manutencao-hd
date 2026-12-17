// Finanças: leituras usadas pelas páginas (api.js) e pelos lembretes das rendas (avisos.js).

export const allHouses = db => db.all('SELECT id, name, active FROM houses ORDER BY active DESC, name COLLATE NOCASE');

// Contratos de renda, cada um com as suas casas (house_ids).
export async function contractsWithHouses(db) {
  const [contracts, links] = await Promise.all([
    db.all('SELECT * FROM fin_contracts ORDER BY name COLLATE NOCASE'),
    db.all('SELECT contract_id, house_id FROM fin_contract_houses'),
  ]);
  return contracts.map(c => ({ ...c, house_ids: links.filter(l => l.contract_id === c.id).map(l => l.house_id) }));
}
