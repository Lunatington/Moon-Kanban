import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

// ~16 MB of memory per hash; takes roughly 100 ms on a Raspberry Pi 4.
const PARAMS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(actual, expected);
}

// A fixed hash to compare against when the username is unknown, so a wrong
// username takes as long as a wrong password.
let dummyHash;
export async function burnTime(password) {
  dummyHash ??= await hashPassword('moon-kanban-dummy-password');
  await verifyPassword(password, dummyHash);
}

export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export function validateCredentials(username, password) {
  if (typeof username !== 'string' || !/^[\p{L}\p{N}._@-]{2,40}$/u.test(username.trim())) {
    return 'Username must be 2–40 characters (letters, numbers, . _ - @).';
  }
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 200) return 'Password is too long.';
  return null;
}

/**
 * Simple in-memory brute-force protection for the login form.
 * After 5 failures an IP is locked out for 1 minute, doubling with each
 * further failure (max 30 minutes). A successful login clears the record.
 */
export class LoginLimiter {
  constructor({ freeAttempts = 5, baseLockMs = 60_000, maxLockMs = 30 * 60_000, now = Date.now } = {}) {
    Object.assign(this, { freeAttempts, baseLockMs, maxLockMs, now });
    this.records = new Map();
  }

  /** Milliseconds until this key may try again (0 = allowed). */
  retryAfter(key) {
    const rec = this.records.get(key);
    if (!rec) return 0;
    return Math.max(0, rec.lockedUntil - this.now());
  }

  fail(key) {
    const rec = this.records.get(key) ?? { fails: 0, lockedUntil: 0 };
    rec.fails += 1;
    rec.lastFail = this.now();
    if (rec.fails >= this.freeAttempts) {
      const lock = Math.min(this.maxLockMs, this.baseLockMs * 2 ** (rec.fails - this.freeAttempts));
      rec.lockedUntil = this.now() + lock;
    }
    this.records.set(key, rec);
    this.prune();
  }

  succeed(key) {
    this.records.delete(key);
  }

  prune() {
    if (this.records.size < 1000) return;
    const cutoff = this.now() - 24 * 3600_000;
    for (const [k, rec] of this.records) if (rec.lastFail < cutoff && rec.lockedUntil < this.now()) this.records.delete(k);
  }
}
