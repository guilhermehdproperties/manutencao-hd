// Avisos por email (Frota, Conformidade e seguros, Recursos Humanos): as mesmas definições nas três áreas — para quem,
// quantos dias antes de cada data e a partir de que hora. Partilhado entre o browser e o servidor, sem base de dados.

export const MAX_DAYS = 90; // cada aviso: de 0 (no próprio dia) a 90 dias antes
export const MAX_COUNT = 10; // no máximo 10 avisos antes de cada data

// "15, 3" (ou "15 e 3", ou [15, 3]) → [15, 3]: números inteiros de 0 a 90, sem repetidos, do maior para o menor.
// null se não houver nenhum ou se algum não servir.
export function parseDays(v) {
  const parts = String(v ?? '').replace(/(^|[\s,;])e(?=[\s,;]|$)/gi, '$1,').split(/[,;\s]+/).filter(Boolean);
  const days = parts.map(Number);
  if (!days.length || days.some(n => !Number.isInteger(n) || n < 0 || n > MAX_DAYS) || parts.some(p => !/^\d+$/.test(p))) return null;
  return [...new Set(days)].sort((a, b) => b - a);
}

// Hora de envio guardada ou escrita: um número inteiro de 0 a 23 (ou null).
export function parseHour(v) {
  if (v == null || String(v).trim() === '' || !/^\d{1,2}$/.test(String(v).trim())) return null;
  const n = Number(v);
  return n >= 0 && n <= 23 ? n : null;
}

const list = ns => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} e ${ns[ns.length - 1]}` : String(ns[0]));

// [15, 3] → "15 e 3 dias antes"; [1] → "1 dia antes"; [2, 1, 0] → "2 e 1 dias antes e no próprio dia"; [0] → "no próprio dia".
// Lê-se seguido de "do fim de cada apólice", "da data de cada consulta"…
export function daysText(days) {
  const before = days.filter(n => n > 0);
  const parts = [];
  if (before.length) parts.push(`${list(before)} ${before.length === 1 && before[0] === 1 ? 'dia' : 'dias'} antes`);
  if (days.includes(0)) parts.push('no próprio dia');
  return parts.join(' e ');
}

// 8 → "a partir das 8h"; 1 → "a partir da 1h"; 0 → "a partir da meia-noite".
export const fromHourText = h => (h === 0 ? 'a partir da meia-noite' : h === 1 ? 'a partir da 1h' : `a partir das ${h}h`);
export const hourLabel = h => `${String(h).padStart(2, '0')}:00`;

// Endereços escritos de outra forma ("a@x.pt;b@x.pt" e "a@x.pt, b@x.pt") são os mesmos.
export const sameRecipients = (a, b) => {
  const key = v => String(v ?? '').toLowerCase().split(/[,;\s]+/).filter(Boolean).sort().join(',');
  return key(a) === key(b);
};

// Registo de um email de teste nas tabelas dos avisos dos seguros e dos RH (no lugar da data do aviso).
export const TEST_MARK = 'teste';
