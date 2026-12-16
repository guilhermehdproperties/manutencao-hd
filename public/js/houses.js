// Casas: ordem alfabética portuguesa, zonas e filtros da página Alojamentos (usado no browser e nos testes).
import { norm } from './core.js';

// "Atlântico Sul 2" antes de "Atlântico Sul 10"; acentos e maiúsculas não mudam a ordem.
const collator = new Intl.Collator('pt', { numeric: true, sensitivity: 'base' });
export const compareText = (a, b) => collator.compare(String(a ?? ''), String(b ?? ''));
export const byName = (a, b) => compareText(a.name, b.name);
export const sortHouses = list => [...list].sort(byName);

// Zona escrita de forma limpa: sem espaços a mais.
export const cleanZone = z => String(z ?? '').trim().replace(/\s+/g, ' ');

// Valor do filtro para as casas sem zona.
export const NO_ZONE = '__sem_zona__';

// Zonas das casas, por ordem alfabética, com o número de casas de cada uma.
export function zonesOf(houses) {
  const counts = new Map();
  for (const h of houses) {
    const z = cleanZone(h.zone);
    if (!z) continue;
    // A mesma zona escrita de outra forma ("vilamoura", "Vilamoura ") conta como uma só.
    const key = norm(z);
    const cur = counts.get(key) || { zone: z, n: 0 };
    cur.n++;
    counts.set(key, cur);
  }
  return [...counts.values()].sort((a, b) => compareText(a.zone, b.zone));
}

export const emptyHouseFilter = () => ({ q: '', zone: '', tasks: false, quotes: false, archived: false });

// Filtros da página Alojamentos (pesquisa pelo nome, morada, zona ou número de registo). As arquivadas só aparecem quando
// se pedem (e então só elas).
export function filterHouses(houses, f) {
  const q = norm(f.q).trim();
  const zone = f.zone && f.zone !== NO_ZONE ? norm(cleanZone(f.zone)) : null;
  return sortHouses(houses.filter(h => (f.archived ? !h.active : h.active)
    && (!f.zone || (f.zone === NO_ZONE ? !cleanZone(h.zone) : norm(cleanZone(h.zone)) === zone))
    && (!f.tasks || h.open_tasks > 0)
    && (!f.quotes || h.open_quotes > 0)
    && (!q || norm(`${h.name} ${h.address || ''} ${h.zone || ''} ${h.al_number || ''}`).includes(q))));
}

export const filterActive = f => Boolean(norm(f.q).trim() || f.zone || f.tasks || f.quotes);
