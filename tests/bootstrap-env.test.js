// Production start-up with ADMIN_EMAIL / ADMIN_PASSWORD: the environment
// account must work and the legacy account using the published default must
// be disabled.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { ADMIN_EMAIL, ADMIN_PASSWORD, KNOWN_DEFAULT_PASSWORD, useTempDatabase } from './helpers.js';

useTempDatabase();
process.env.NODE_ENV = 'production';
process.env.ADMIN_EMAIL = ADMIN_EMAIL;
process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;

const sqlite = (await import('../server/db.js')).default;
sqlite
  .prepare('INSERT INTO admins (id, email, password) VALUES (?, ?, ?)')
  .run('admin-legacy', 'admin@zonestore.com', KNOWN_DEFAULT_PASSWORD);

const db = await import('../server/db-adapter.js');
await db.initDb();

after(async () => {
  await db.closeDb();
});

test('the environment credentials work', async () => {
  const admin = await db.loginAdmin(ADMIN_EMAIL, ADMIN_PASSWORD);
  assert.equal(admin.email, ADMIN_EMAIL);
  assert.match(admin.id, /^admin-/);
});

test('the legacy account using the published default is disabled', async () => {
  assert.equal(await db.loginAdmin('admin@zonestore.com', KNOWN_DEFAULT_PASSWORD), null);
});

test('the environment password wins after a rotation', async () => {
  // Simulates a redeploy with a new ADMIN_PASSWORD.
  const rotated = 'Rotated-Str0ng-Pass!';
  const hash = await import('../server/auth.js').then((auth) => auth.hashPassword(rotated));
  await db.setAdminPassword(
    sqlite.prepare('SELECT id FROM admins WHERE email = ?').get(ADMIN_EMAIL).id,
    hash
  );
  assert.equal(await db.loginAdmin(ADMIN_EMAIL, ADMIN_PASSWORD), null);
  assert.ok(await db.loginAdmin(ADMIN_EMAIL, rotated));
});
