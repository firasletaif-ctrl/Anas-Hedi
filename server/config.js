// Loads .env (if present) before any environment variable is read.
// Real environment variables always win, so Render / CI / tests are unaffected.
import 'dotenv/config';

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Brand / contact data shared by the API, the receipts and the UI. */
export const site = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'shared', 'site.json'), 'utf8')
);

const int = (value, fallback) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? Math.trunc(n) : fallback;
};

const flag = (value) => value === '1' || value === 'true';

export const config = {
  port: int(process.env.PORT, 3001),
  isProduction: process.env.NODE_ENV === 'production',

  // Admin bootstrap. There is deliberately no default: the old hardcoded
  // credentials were published in this repository and must never be accepted.
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  sessionHours: Math.min(24 * 30, Math.max(1, int(process.env.ADMIN_SESSION_HOURS, 12))),

  // Storage. Empty DATABASE_URL => local SQLite file.
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  sqlitePath: (process.env.SQLITE_PATH || '').trim(),
  // Managed PostgreSQL (Render, Neon, Supabase…) needs TLS with a self-signed
  // certificate. Set DATABASE_SSL=false for a plain local PostgreSQL.
  databaseSsl: process.env.DATABASE_SSL !== 'false',

  // Comma-separated list of extra origins allowed to call the API.
  // Empty => same-origin only (the normal setup: the API serves the front end).
  corsOrigins: (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),

  siteUrl: (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || '')
    .trim()
    .replace(/\/+$/, ''),

  // Number of reverse proxies in front of the app (Render = 1).
  trustProxyHops: Math.max(0, int(process.env.TRUST_PROXY_HOPS, 1)),

  rateLimits: {
    disabled: flag(process.env.RATE_LIMIT_DISABLED),
    apiMax: int(process.env.RATE_LIMIT_API_MAX, 300),
    loginMax: int(process.env.RATE_LIMIT_LOGIN_MAX, 10),
    orderMax: int(process.env.RATE_LIMIT_ORDER_MAX, 20),
    trackMax: int(process.env.RATE_LIMIT_TRACK_MAX, 60),
    promoMax: int(process.env.RATE_LIMIT_PROMO_MAX, 20),
    backupMax: int(process.env.RATE_LIMIT_BACKUP_MAX, 10),
  },

  // Order notifications. Everything is optional: without credentials the
  // order is still recorded, it is simply not announced.
  notifications: {
    resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
    resendFrom: (process.env.RESEND_FROM || '').trim() || `${site.brand} <onboarding@resend.dev>`,
    smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
    smtpPort: int(process.env.SMTP_PORT, 587),
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    kapsoApiKey: (process.env.KAPSO_API_KEY || '').trim(),
    whatsappToken: (process.env.WHATSAPP_TOKEN || '').trim(),
    whatsappPhoneNumberId: (
      process.env.KAPSO_PHONE_NUMBER_ID ||
      process.env.WHATSAPP_PHONE_NUMBER_ID ||
      ''
    ).trim(),
  },
};
