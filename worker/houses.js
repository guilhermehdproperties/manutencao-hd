// Casas: uma só lista, a mesma na manutenção, na conformidade e nos seguros. Acrescentam-se, alteram-se e arquivam-se
// na página Alojamentos (rotas em worker/api.js); regras comuns aqui.
import { HttpError } from './http.js';
import { str, required, oneOf } from './validate.js';
import { cleanAlNumber, PLATES } from '../public/js/alojamentos/regras.js';

const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Zona da casa: se já existir escrita de outra forma ("vilamoura"), fica igual à que existe ("Vilamoura").
export async function zoneInput(db, v) {
  const zone = str(v, 60)?.replace(/\s+/g, ' ');
  if (!zone) return null;
  const known = await db.all('SELECT DISTINCT zone FROM houses WHERE zone IS NOT NULL');
  return known.find(r => fold(r.zone.trim()) === fold(zone))?.zone.trim() ?? zone;
}

export const NOTES_MAX = 2000;

/**
 * Dados de uma casa: nome, zona, morada, número de registo AL, tamanho da placa AL (pequena, grande ou vazio: por indicar)
 * e notas (uma só caixa de notas, a mesma em todas as áreas).
 * Ao alterar (`current`), o que não vier fica como estava (por exemplo, páginas antigas ainda abertas, sem o número).
 */
export async function houseInput(db, b, current = null) {
  if (!b || typeof b !== 'object') b = {};
  const has = k => !current || k in b;
  const row = {};
  if (has('name')) row.name = required(b.name, 'o nome da casa', 80);
  if (has('zone')) row.zone = await zoneInput(db, b.zone);
  if (has('address')) row.address = str(b.address, 200);
  if (has('al_number')) row.al_number = cleanAlNumber(b.al_number);
  if (has('al_plate')) row.al_plate = oneOf(b.al_plate, PLATES, null, 'tamanho da placa AL');
  if (has('notes')) row.notes = str(b.notes, NOTES_MAX);
  return row;
}

// O nome de cada casa é único (sem contar maiúsculas).
export async function uniqueHouse(fn) {
  try { return await fn(); } catch (e) {
    if (/UNIQUE/i.test(e.message)) throw new HttpError(409, 'Já existe uma casa com este nome.');
    throw e;
  }
}
