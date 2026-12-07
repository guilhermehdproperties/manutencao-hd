// Alojamentos: os dados de /api/alojamentos (casas, verificações, apólices…), partilhados pelas páginas dos
// alojamentos e dos seguros, e o estado calculado de cada casa. Depois de marcar, os dados atualizam-se aqui,
// sem voltar a pedir tudo ao servidor.
import { api } from '../core.js';
import { buildHouses } from './regras.js';

export const store = { data: null, rows: [], byId: new Map() };

export function rebuild() {
  store.rows = store.data ? buildHouses(store.data) : [];
  store.byId = new Map(store.rows.map(r => [r.h.id, r]));
}

export async function loadStore() {
  store.data = await api('/alojamentos');
  rebuild();
  return store.data;
}

// Junta as linhas novas de uma lista de verificações (sem estado nem nota, a linha sai).
export function patchChecks(list, rows) {
  if (!list) return;
  for (const r of rows) {
    const i = list.findIndex(c => c.house_id === r.house_id && c.item === r.item);
    const empty = r.status === null && r.note === null;
    if (i >= 0 && empty) list.splice(i, 1);
    else if (i >= 0) list[i] = r;
    else if (!empty) list.push(r);
  }
}
