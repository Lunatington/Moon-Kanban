import { config } from './config.js';
import { HttpError } from './store.js';
import {
  hashPassword, verifyPassword, burnTime, newToken, hashToken, validateCredentials, LoginLimiter,
} from './auth.js';
import {
  sendJson, sendError, readJson, parseCookies, serializeCookie, createStaticHandler, SECURITY_HEADERS,
} from './http.js';

const COOKIE = 'moon_session';

export function createApp(store, { publicDir = config.publicDir, sessionDays = config.sessionDays, limiter = new LoginLimiter() } = {}) {
  const sessionMs = sessionDays * 24 * 3600_000;
  const serveStatic = createStaticHandler(publicDir, { cache: !config.dev });
  const routes = [];

  const route = (method, pattern, handler, { auth = true } = {}) => {
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$');
    routes.push({ method, re, handler, auth });
  };

  const isSecure = (req) => {
    if (config.cookieSecure === 'true') return true;
    if (config.cookieSecure === 'false') return false;
    return !!req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  };

  const clientIp = (req) => {
    if (config.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || 'unknown';
  };

  function startSession(ctx, user) {
    const token = newToken();
    store.createSession(hashToken(token), user.id, sessionMs);
    ctx.cookies.push(serializeCookie(COOKIE, token, { maxAge: sessionMs / 1000, secure: isSecure(ctx.req) }));
  }

  function authenticate(ctx) {
    const token = parseCookies(ctx.req.headers.cookie)[COOKIE];
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = store.getSession(tokenHash);
    if (!session) return null;
    const user = store.getUserById(session.user_id);
    if (!user) return null;
    // Sliding expiry: renew once half the session lifetime has passed.
    if (session.expires_at - Date.now() < sessionMs / 2) {
      store.touchSession(tokenHash, Date.now() + sessionMs);
      ctx.cookies.push(serializeCookie(COOKIE, token, { maxAge: sessionMs / 1000, secure: isSecure(ctx.req) }));
    }
    return { user, tokenHash };
  }

  const board = () => ({ board: store.getBoard() });
  const publicUser = (u) => ({ username: u.username });

  // ---------- auth ----------
  route('GET', '/api/health', () => ({ ok: true }), { auth: false });

  route('GET', '/api/auth/status', (ctx) => {
    const auth = authenticate(ctx);
    return { needsSetup: !store.hasUser(), user: auth ? publicUser(auth.user) : null };
  }, { auth: false });

  route('POST', '/api/auth/setup', async (ctx) => {
    const { username, password } = await ctx.body();
    const problem = validateCredentials(username, password);
    if (problem) throw new HttpError(400, problem);
    if (store.hasUser()) throw new HttpError(409, 'An account already exists. Please log in.');
    const user = store.createUser(username.trim(), await hashPassword(password));
    startSession(ctx, user);
    return { user: publicUser(user) };
  }, { auth: false });

  route('POST', '/api/auth/login', async (ctx) => {
    const ip = clientIp(ctx.req);
    const wait = limiter.retryAfter(ip);
    if (wait > 0) {
      ctx.headers['Retry-After'] = Math.ceil(wait / 1000);
      throw new HttpError(429, `Too many failed attempts. Try again in ${Math.ceil(wait / 1000)} seconds.`);
    }
    const { username, password } = await ctx.body();
    if (typeof username !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Username and password are required.');
    const user = store.getUserByName(username.trim());
    const ok = user ? await verifyPassword(password, user.password_hash) : (await burnTime(password), false);
    if (!ok) {
      limiter.fail(ip);
      throw new HttpError(401, 'Wrong username or password.');
    }
    limiter.succeed(ip);
    startSession(ctx, user);
    return { user: publicUser(user) };
  }, { auth: false });

  route('POST', '/api/auth/logout', (ctx) => {
    const auth = authenticate(ctx);
    if (auth) store.deleteSession(auth.tokenHash);
    ctx.cookies.push(serializeCookie(COOKIE, '', { maxAge: 0, secure: isSecure(ctx.req) }));
    return { ok: true };
  }, { auth: false });

  route('POST', '/api/account/password', async (ctx) => {
    const { current, next } = await ctx.body();
    if (!(await verifyPassword(String(current ?? ''), ctx.user.password_hash))) throw new HttpError(400, 'Your current password is not correct.');
    const problem = validateCredentials(ctx.user.username, next);
    if (problem) throw new HttpError(400, problem);
    store.setPasswordHash(ctx.user.id, await hashPassword(next));
    store.deleteSessionsForUser(ctx.user.id, ctx.tokenHash); // log out other devices
    return { ok: true };
  });

  route('POST', '/api/account/username', async (ctx) => {
    const { username } = await ctx.body();
    const problem = validateCredentials(username, 'placeholder-ok');
    if (problem) throw new HttpError(400, problem);
    store.setUsername(ctx.user.id, username.trim());
    return { user: { username: username.trim() } };
  });

  // ---------- board ----------
  route('GET', '/api/board', () => {
    store.archiveDue();
    return board();
  });

  route('PUT', '/api/settings', async (ctx) => {
    store.updateSettings(await ctx.body());
    return board();
  });

  route('POST', '/api/buckets', async (ctx) => {
    const b = store.createBucket(await ctx.body());
    return { bucket: b, ...board() };
  });
  route('PATCH', '/api/buckets/:id', async (ctx) => {
    store.updateBucket(ctx.params.id, await ctx.body());
    return board();
  });
  route('DELETE', '/api/buckets/:id', (ctx) => {
    store.deleteBucket(ctx.params.id);
    return board();
  });
  route('PUT', '/api/bucket-order', async (ctx) => {
    store.reorderBuckets((await ctx.body()).ids);
    return board();
  });

  route('POST', '/api/tasks', async (ctx) => {
    const t = store.createTask(await ctx.body());
    return { task: t, ...board() };
  });
  route('PATCH', '/api/tasks/:id', async (ctx) => {
    store.updateTask(ctx.params.id, await ctx.body());
    return board();
  });
  route('POST', '/api/tasks/:id/move', async (ctx) => {
    store.moveTask(ctx.params.id, await ctx.body());
    return board();
  });
  route('DELETE', '/api/tasks/:id', (ctx) => {
    store.deleteTask(ctx.params.id);
    return board();
  });

  route('PATCH', '/api/tags/:id', async (ctx) => {
    store.updateTag(ctx.params.id, await ctx.body());
    return board();
  });
  route('DELETE', '/api/tags/:id', (ctx) => {
    store.deleteTag(ctx.params.id);
    return board();
  });

  // ---------- archive ----------
  route('GET', '/api/archive', (ctx) => {
    store.archiveDue();
    return store.listArchive({ search: ctx.query.get('q') || '', tag: ctx.query.get('tag') || null, limit: ctx.query.get('limit') });
  });
  route('POST', '/api/archive/:id/restore', async (ctx) => {
    store.restoreTask(ctx.params.id, await ctx.body());
    return board();
  });
  route('DELETE', '/api/archive', () => ({ removed: store.clearArchive(), ...board() }));

  // ---------- backup ----------
  route('GET', '/api/export', (ctx) => {
    const stamp = new Date().toISOString().slice(0, 10);
    ctx.headers['Content-Disposition'] = `attachment; filename="moon-kanban-backup-${stamp}.json"`;
    return store.exportData();
  });
  route('POST', '/api/import', async (ctx) => {
    const result = store.importData(await ctx.body(20 * 1024 * 1024));
    return { imported: result, ...board() };
  });

  // ---------- request handler ----------
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;

    if (!pathname.startsWith('/api/')) {
      if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, pathname)) return;
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ctx = {
      req, res, query: url.searchParams, params: {}, cookies: [], headers: {},
      body: (limit) => readJson(req, limit),
    };

    try {
      let match = null;
      let methodMismatch = false;
      for (const r of routes) {
        const m = r.re.exec(pathname);
        if (!m) continue;
        if (r.method !== req.method) {
          methodMismatch = true;
          continue;
        }
        match = r;
        ctx.params = { ...m.groups };
        break;
      }
      if (!match) throw new HttpError(methodMismatch ? 405 : 404, methodMismatch ? 'Method not allowed.' : 'Not found.');

      if (match.auth) {
        const auth = authenticate(ctx);
        if (!auth) throw new HttpError(401, 'Please log in.');
        ctx.user = auth.user;
        ctx.tokenHash = auth.tokenHash;
      }

      const result = await match.handler(ctx);
      if (ctx.cookies.length) ctx.headers['Set-Cookie'] = ctx.cookies;
      sendJson(res, 200, result, ctx.headers);
    } catch (err) {
      if (ctx.cookies.length && !res.headersSent) res.setHeader('Set-Cookie', ctx.cookies);
      if (err instanceof HttpError && ctx.headers['Retry-After']) res.setHeader('Retry-After', ctx.headers['Retry-After']);
      if (!res.headersSent) sendError(res, err);
    }
  };
}
