// Ponto de entrada na Cloudflare: pedidos da aplicação, avisos das tarefas do dia, lembretes da frota, avisos dos seguros,
// avisos das consultas de medicina do trabalho (Recursos Humanos) e lembrete do pagamento das rendas (Finanças).
import { json, body, bad, withSecurity, HttpError } from './http.js';
import { openDb } from './db.js';
import { api } from './api.js';
import { currentUser, sessionCookie, clearCookie, sessionSecret, keyMatches, hashKey, KEY_RE, findInvite, tooMany, clearAttempts } from './auth.js';
import { morningReminders, monthlyReportNotice, pedidoReminders } from './notify.js';
import { reportSummary } from './api-report.js';
import { id } from './validate.js';
import { canOpen } from './roles.js';
import { runReminders as fleetReminders } from './fleet/emails.js';
import { insuranceReminders } from './seguros/avisos.js';
import { hrReminders } from './rh/avisos.js';
import { financeReminders } from './financas/avisos.js';

const INLINE = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;

// Documentos dos orçamentos (files), fotografias e documentos da frota (vehicle_files) e documentos dos seguros (insurance_files),
// cada um para quem tem acesso à sua área (a entrada já o verificou).
async function serveFile(db, env, fileId, url, table = 'files') {
  const f = await db.getRow(table, fileId);
  const data = f && await env.FILES.get(f.stored, { type: 'stream' });
  if (!data) return new Response('Ficheiro não encontrado.', { status: 404 });
  const inline = INLINE.test(f.mime) && !url.searchParams.has('download');
  return withSecurity(new Response(data, { headers: {
    'Content-Type': f.mime || 'application/octet-stream',
    'Cache-Control': 'private, max-age=86400',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
  } }));
}

const ip = req => req.headers.get('CF-Connecting-IP') || 'local';
const tooManyMsg = () => json({ error: 'Demasiadas tentativas. Espere 15 minutos e tente outra vez.' }, 429);

// Pedidos que não precisam de sessão: entrar, sair e aceitar um convite.
const PUBLIC = {
  async 'POST /api/login'({ req, db, secret, secure }) {
    const b = await body(req);
    const username = String(b.username || '').trim().toLowerCase().slice(0, 40);
    const [byIp, byUser] = await Promise.all([tooMany(db, `ip:${ip(req)}`, 30), tooMany(db, `user:${username}`, 10)]);
    if (byIp || byUser) return tooManyMsg();
    const user = username && await db.first('SELECT * FROM users WHERE username = ? AND active = 1', username);
    if (!user || !user.pass || !await keyMatches(b.key, user.pass)) return json({ error: 'Nome de utilizador ou palavra-passe errados.' }, 401);
    await clearAttempts(db, `user:${username}`);
    await db.run(`UPDATE users SET last_login = datetime('now') WHERE id = ?`, user.id);
    return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(secret, user, secure) });
  },

  'POST /api/logout': () => json({ ok: true }, 200, { 'Set-Cookie': clearCookie() }),

  async 'POST /api/invite/info'({ req, db }) {
    if (await tooMany(db, `invite:${ip(req)}`, 30)) return tooManyMsg();
    const inv = await findInvite(db, (await body(req)).token);
    if (!inv) return json({ error: 'Este link já não é válido. Peça um link novo a quem gere as contas.' }, 404);
    return json({ name: inv.name, username: inv.username, reset: Boolean(inv.pass) });
  },

  async 'POST /api/invite/accept'({ req, db, secret, secure }) {
    if (await tooMany(db, `invite:${ip(req)}`, 30)) return tooManyMsg();
    const b = await body(req);
    const inv = await findInvite(db, b.token);
    if (!inv) return json({ error: 'Este link já não é válido. Peça um link novo a quem gere as contas.' }, 404);
    if (!KEY_RE.test(b.key || '')) throw bad('Pedido inválido.');
    await db.batch([
      db.stmt(`UPDATE users SET pass = ?, session_version = session_version + 1, last_login = datetime('now') WHERE id = ?`, [await hashKey(b.key), inv.id]),
      db.stmt(`UPDATE invites SET used_at = datetime('now') WHERE id = ?`, [inv.invite_id]),
    ]);
    const user = await db.getRow('users', inv.id);
    return json({ ok: true, username: user.username }, 200, { 'Set-Cookie': await sessionCookie(secret, user, secure) });
  },
};

async function handle(req, env, ctx) {
  const url = new URL(req.url);
  const path = url.pathname;
  if (path === '/health') return json({ ok: true });
  if (!path.startsWith('/api/') && !path.startsWith('/ficheiros/')) return env.ASSETS.fetch(req);

  // Pedidos que alteram dados têm de vir da própria aplicação (um formulário externo não envia este cabeçalho).
  if (req.method !== 'GET' && req.headers.get('X-Manutencao') !== '1') return json({ error: 'Pedido recusado.' }, 403);

  const db = await openDb(env);
  const secret = await sessionSecret(db);
  const base = { req, env, ctx, url, db, secret, secure: url.protocol === 'https:' };
  const pub = PUBLIC[`${req.method} ${path}`];
  if (pub) return pub(base);

  const user = await currentUser(db, req, secret);
  if (!user) {
    if (path.startsWith('/ficheiros/')) return Response.redirect(new URL('/login', url).toString(), 302);
    return json({ error: 'A sessão terminou. Entre outra vez.' }, 401);
  }
  // Cada pessoa só entra nas áreas a que tem acesso (worker/roles.js): o resto é recusado logo aqui, documentos incluídos.
  if (!canOpen(user, path)) {
    if (path.startsWith('/ficheiros/')) return new Response('Sem acesso.', { status: 403 });
    return json({ error: 'Esta conta não tem acesso a esta parte da aplicação.' }, 403);
  }
  const file = path.match(/^\/ficheiros\/(?:(frota|seguros)\/)?(\d+)$/);
  if (file && req.method === 'GET') {
    return serveFile(db, env, id(file[2]), url, { frota: 'vehicle_files', seguros: 'insurance_files' }[file[1]] || 'files');
  }
  const route = api.match(req.method, path);
  if (!route) return json({ error: 'Não encontrado.' }, 404);
  return route.handler({ ...base, user, params: route.params });
}

export default {
  async fetch(req, env, ctx) {
    try {
      return await handle(req, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      // O plano gratuito da Cloudflare só deixa ler e escrever um tanto por dia na base de dados (renova-se à meia-noite UTC).
      if (/free tier daily row (read|write) limit/i.test(String(e?.message))) {
        return json({ error: 'A base de dados chegou ao limite de hoje do plano gratuito da Cloudflare. Volte a tentar amanhã: o limite renova-se todos os dias.' }, 503);
      }
      return json({ error: 'Ocorreu um erro no servidor. Tente outra vez.' }, 500);
    }
  },

  // De hora a hora: a partir das 8h, avisa cada pessoa das tarefas do dia que ainda não estão feitas;
  // no dia 1 de cada mês, avisa a administração de que o relatório do mês anterior está pronto;
  // e lembra os pedidos de orçamento sem resposta há 7 dias.
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const db = await openDb(env);
      // Cada aviso corre à parte: um erro num deles não impede os outros.
      const jobs = [
        ['avisos', () => morningReminders(db, env)],
        ['relatório', () => monthlyReportNotice(db, env, month => reportSummary(db, month))],
        ['pedidos', () => pedidoReminders(db, env)],
        // Avisos por email da frota, dos seguros e dos RH: nos dias e a partir da hora escolhidos na página Avisos de cada
        // área (worker/avisos.js). Os lembretes da frota só saem depois de os dados da antiga aplicação serem trazidos.
        ['frota', () => fleetReminders(db, env)],
        // Seguros AL: antes do fim de cada apólice (por omissão, 15 e 3 dias antes) e, depois, uma vez por semana até a
        // renovação ser registada.
        ['seguros', () => insuranceReminders(db, env)],
        // Medicina do trabalho: antes da data de cada consulta (por omissão, 30 e 7 dias antes) e, depois, uma vez por
        // semana até ser registada.
        ['rh', () => hrReminders(db, env)],
        // Finanças: lembrete do pagamento das rendas (por omissão, 1 dia antes do dia 8 de cada mês).
        ['financas', () => financeReminders(db, env)],
      ];
      for (const [name, job] of jobs) {
        try {
          const r = await job();
          if (r.sent || r.failed) console.log(`[${name}]`, JSON.stringify(r));
        } catch (e) { console.error(`[${name}]`, e); }
      }
    })());
  },
};
