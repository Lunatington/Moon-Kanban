import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const config = {
  root,
  port: num(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  publicDir: path.join(root, 'public'),
  sessionDays: num(process.env.SESSION_DAYS, 30),
  // 'auto' sets the Secure cookie flag only when the request came in over HTTPS
  // (directly or via a reverse proxy that sends X-Forwarded-Proto).
  cookieSecure: (process.env.COOKIE_SECURE || 'auto').toLowerCase(),
  trustProxy: ['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY || '').toLowerCase()),
  dev: process.env.MOON_DEV === '1',
};

export const dbFile = () => path.join(config.dataDir, 'moon-kanban.db');
