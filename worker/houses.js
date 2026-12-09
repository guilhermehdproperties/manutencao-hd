// Casas: uma só lista, a mesma na manutenção e nos alojamentos. Regras comuns para as criar e alterar
// (worker/api.js e worker/alojamentos/api.js).
import { HttpError } from './http.js';
import { str, required } from './validate.js';

const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Zona da casa: se já existir escrita de outra forma ("vilamoura"), fica igual à que existe ("Vilamoura").
export async function zoneInput(db, v) {
  const zone = str(v, 60)?.replace(/\s+/g, ' ');
  if (!zone) return null;
  const known = await db.all('SELECT DISTINCT zone FROM houses WHERE zone IS NOT NULL');
  return known.find(r => fold(r.zone.trim()) === fold(zone))?.zone.trim() ?? zone;
}

export const houseName = v => required(v, 'o nome da casa', 80);
export const houseAddress = v => str(v, 200);

// Sem o campo "zone" (versões antigas da aplicação ainda abertas), a zona que a casa já tem não se perde.
export const houseInput = async (db, b, current = null) => ({
  name: houseName(b.name), address: houseAddress(b.address), notes: str(b.notes, 1000),
  zone: 'zone' in b ? await zoneInput(db, b.zone) : current?.zone ?? null,
});

// O nome de cada casa é único (sem contar maiúsculas).
export async function uniqueHouse(fn) {
  try { return await fn(); } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'Já existe uma casa com este nome.');
    throw e;
  }
}
