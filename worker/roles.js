// Tipos de conta, acessos e cores das pessoas (sem vermelho nem verde, que são as cores do estado das tarefas).
import { forbidden } from './http.js';

export const ROLES = { admin: 'Administração', equipa: 'Equipa' };
export const COLORS = ['azul', 'laranja', 'roxo', 'turquesa', 'rosa', 'castanho', 'amarelo', 'cinzento'];

// Acessos: equipa (manutenção, as suas tarefas), administração da manutenção, só os alojamentos (`role` 'alojamentos':
// a área Alojamentos, com os seguros, e mais nada) e acesso total (administração da manutenção, mais a frota e os
// alojamentos com os seguros). O acesso total é sempre também administração.
// À parte, a equipa e a administração da manutenção podem ter também os alojamentos (`lodging_access`), sem a frota.
export const ACCESS = { equipa: 'Equipa', admin: 'Administração da manutenção', alojamentos: 'Só os alojamentos', total: 'Acesso total' };
export const accessOf = u => u.role === 'alojamentos' ? 'alojamentos' : u.role !== 'admin' ? 'equipa' : u.full_access ? 'total' : 'admin';

export const isAdmin = u => u.role === 'admin';
export function mustAdmin(u) { if (!isAdmin(u)) throw forbidden(); }
export const hasFull = u => isAdmin(u) && Boolean(u.full_access);
export function mustFull(u, msg = 'Só uma conta com acesso total pode fazer isto.') { if (!hasFull(u)) throw forbidden(msg); }
// Área Alojamentos (conformidade das casas e seguros, com os custos): o acesso total e as contas a quem foi dada à parte.
// (As contas só dos alojamentos têm sempre `lodging_access`.)
export const hasLodging = u => hasFull(u) || Boolean(u.lodging_access);
export function mustLodging(u, msg = 'Só uma conta com acesso aos alojamentos pode fazer isto.') { if (!hasLodging(u)) throw forbidden(msg); }

// Conta só dos alojamentos: fica fora da manutenção (tarefas, orçamentos, casas, pessoas, relatório e avisos) e da frota.
export const onlyLodging = u => u.role === 'alojamentos';
// O que uma conta só dos alojamentos pode pedir: a sua sessão e as notificações, os alojamentos (com as verificações e os
// seguros) e os documentos dos seguros. Tudo o resto é recusado logo à entrada (worker/index.js).
const LODGING_PATHS = /^\/(api\/(me|me\/password|push\/(subscribe|unsubscribe|test)|alojamentos(\/.+)?|seguros(\/.+)?|verificacoes)|ficheiros\/seguros\/\d+)$/;
export const lodgingPath = path => LODGING_PATHS.test(path);

export const publicUser = u => ({ id: u.id, name: u.name, username: u.username, role: u.role, full_access: hasFull(u), lodging: hasLodging(u), maintenance: !onlyLodging(u), color: u.color, active: Boolean(u.active) });
