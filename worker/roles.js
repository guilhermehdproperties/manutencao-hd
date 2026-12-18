// Acessos de cada pessoa, por área, e cores das pessoas (sem vermelho nem verde, que são as cores do estado das tarefas).
import { forbidden } from './http.js';

export const COLORS = ['azul', 'laranja', 'roxo', 'turquesa', 'rosa', 'castanho', 'amarelo', 'cinzento'];

// Manutenção: o tipo de conta (`role`): administração da manutenção, equipa (as suas tarefas e as que são para todos)
// ou sem a manutenção. Os avisos das tarefas e dos orçamentos escolhem as pessoas por este tipo (worker/notify.js).
export const MAINTENANCE = { admin: 'Administração', equipa: 'Equipa', nenhum: 'Sem acesso' };
// As outras áreas, na coluna `areas` (por exemplo "conformidade,frota"): Conformidade e seguros (verificações das casas
// e seguros, com os custos), Frota, Recursos Humanos e Finanças (casas com renda e casas à comissão). À parte, `people_admin`:
// gere as pessoas e os acessos (página Pessoas).
export const AREAS = { conformidade: 'Conformidade e seguros', frota: 'Frota', rh: 'Recursos Humanos', financas: 'Finanças' };

export const areasOf = u => String(u?.areas || '').split(',').filter(a => Object.hasOwn(AREAS, a));
export const hasMaintenance = u => u.role === 'admin' || u.role === 'equipa';
export const hasArea = (u, area) => (area === 'manutencao' ? hasMaintenance(u) : areasOf(u).includes(area));
export const isAdmin = u => u.role === 'admin';
export const managesPeople = u => Boolean(u.people_admin);

const NO_AREA = {
  manutencao: 'Esta conta não tem acesso à manutenção.',
  conformidade: 'Esta conta não tem acesso à conformidade e aos seguros.',
  frota: 'Esta conta não tem acesso à frota.',
  rh: 'Esta conta não tem acesso aos Recursos Humanos.',
  financas: 'Esta conta não tem acesso às Finanças.',
};
export function mustArea(u, area, msg = NO_AREA[area]) { if (!hasArea(u, area)) throw forbidden(msg); }
// Casas (página Alojamentos): veem a lista quem tem a manutenção ou a conformidade; acrescentam, alteram e arquivam
// a administração da manutenção e quem tem a conformidade (a mesma regra em public/js/areas.js).
export const editsHouses = u => isAdmin(u) || hasArea(u, 'conformidade');
export function mustEditHouses(u) {
  if (!editsHouses(u)) throw forbidden('Só a administração da manutenção e quem tem acesso à conformidade podem acrescentar, alterar ou arquivar casas.');
}
export function mustAdmin(u) { if (!isAdmin(u)) throw forbidden(); }
export function mustManagePeople(u) { if (!managesPeople(u)) throw forbidden('Só quem gere as pessoas pode ver e alterar as contas.'); }

// Área de cada endereço do servidor: a entrada (worker/index.js) recusa logo o que a pessoa não tem. A sessão, as
// notificações e a página inicial (só com o resumo das áreas de cada pessoa: worker/inicio.js) são de todos; a lista das
// casas (página Alojamentos) e as verificações das casas são da manutenção e da conformidade (a página Verificar grava por
// aí); o resto (tarefas, orçamentos, página de cada casa na manutenção, fornecedores, relatório e documentos dos
// orçamentos) é da manutenção.
const PATHS = [
  [/^\/api\/(me|me\/password|push\/(subscribe|unsubscribe|test)|inicio)$/, []],
  [/^\/api\/users(\/|$)/, ['pessoas']],
  [/^\/api\/houses(\/\d+)?$/, ['manutencao', 'conformidade']],
  [/^\/(api|ficheiros)\/frota(\/|$)/, ['frota']],
  [/^\/api\/rh(\/|$)/, ['rh']],
  [/^\/api\/financas(\/|$)/, ['financas']],
  [/^\/(api\/(alojamentos|seguros)|ficheiros\/seguros)(\/|$)/, ['conformidade']],
  [/^\/api\/verificacoes$/, ['manutencao', 'conformidade']],
];
export function canOpen(u, path) {
  const need = PATHS.find(([re]) => re.test(path))?.[1] ?? ['manutencao'];
  return !need.length || need.some(a => (a === 'pessoas' ? managesPeople(u) : hasArea(u, a)));
}

export const publicUser = u => ({
  id: u.id, name: u.name, username: u.username, role: u.role, color: u.color, active: Boolean(u.active),
  maintenance: hasMaintenance(u), areas: areasOf(u), people: managesPeople(u),
});
