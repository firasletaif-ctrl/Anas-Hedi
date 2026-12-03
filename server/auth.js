import crypto from 'node:crypto';
import { promisify } from 'node:util';

import { config } from './config.js';

const scrypt = promisify(crypto.scrypt);

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 64;
const SESSION_SWEEP_MS = 60 * 60 * 1000;

/**
 * The admin password that used to be hardcoded in this repository. It has
 * been public since the first commit, so it is treated as burned: it can
 * never be set again, and any account still using it is disabled at boot.
 */
export const KNOWN_DEFAULT_PASSWORD = 'ZoneStore2026!';

export function randomPassword() {
  return crypto.randomBytes(18).toString('base64url');
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, KEY_LENGTH, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${Buffer.from(derived).toString('hex')}`;
}

export function isHashed(value) {
  return typeof value === 'string' && value.startsWith('scrypt$');
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || !isHashed(stored)) return false;
  const [scheme, n, r, p, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length === 0) return false;
  const derived = Buffer.from(
    await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    })
  );
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

// ---------------------------------------------------------------------------
// Admin sessions: random bearer tokens kept in memory, with an expiry and a
// link to the admin account so access can be revoked.
// ---------------------------------------------------------------------------

/** @type {Map<string, { token: string, adminId: string, email: string, expiresAt: number }>} */
const sessions = new Map();

export function createSession(admin) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + config.sessionHours * 60 * 60 * 1000;
  sessions.set(token, { token, adminId: admin.id, email: admin.email, expiresAt });
  return token;
}

export function getSession(token) {
  if (typeof token !== 'string' || token.length < 32) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

export function revokeSession(token) {
  sessions.delete(token);
}

/** Revokes every session of an admin, optionally keeping one (the caller's). */
export function revokeAdminSessions(adminId, exceptToken) {
  for (const [token, session] of sessions) {
    if (session.adminId === adminId && token !== exceptToken) sessions.delete(token);
  }
}

export function sweepExpiredSessions() {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
}

export function startSessionSweep() {
  const timer = setInterval(sweepExpiredSessions, SESSION_SWEEP_MS);
  timer.unref();
  return timer;
}

export function bearerToken(req) {
  const auth = req.headers.authorization || '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

export function requireAdmin(req, res, next) {
  const session = getSession(bearerToken(req));
  if (!session) {
    return res.status(401).json({ error: 'Session expirée ou accès non autorisé' });
  }
  req.admin = session;
  next();
}
