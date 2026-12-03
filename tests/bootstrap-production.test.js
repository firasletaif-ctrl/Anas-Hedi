// Production start-up without ADMIN_EMAIL / ADMIN_PASSWORD: an account that
// still uses the password published in the Git history must be disabled, a
// custom plaintext password must keep working (hashed), and no account may be
// invented out of thin air.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { KNOWN_DEFAULT_PASSWORD, useTempDatabase } from './helpers.js';

useTempDatabase();
process.env.NODE_ENV = 'production';
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD;

const sqlite = (await import('../server/db.js')).default;
sqlite
  .prepare('INSERT INTO admins (id, email, password) VALUES (?, ?, ?)')
  .run('admin-legacy', 'legacy@zonestore.com', KNOWN_DEFAULT_PASSWORD);
sqlite
  .prepare('INSERT INTO admins (id, email, password) VALUES (?, ?, ?)')
  .run('admin-custom', 'custom@zonestore.com', 'MyOwnPass123');

const db = await import('../server/db-adapter.js');
await db.initDb();

after(async () => {
  await db.closeDb();
});

test('the published default password no longer works', async () => {
  assert.equal(await db.loginAdmin('legacy@zonestore.com', KNOWN_DEFAULT_PASSWORD), null);
  const stored = sqlite.prepare('SELECT password FROM admins WHERE id = ?').get('admin-legacy');
  assert.match(stored.password, /^scrypt\$/);
});

test('a custom plaintext password is migrated to a hash and still works', async () => {
  assert.deepEqual(await db.loginAdmin('custom@zonestore.com', 'MyOwnPass123'), {
    id: 'admin-custom',
    email: 'custom@zonestore.com',
  });
  assert.equal(await db.loginAdmin('custom@zonestore.com', 'wrong'), null);
  const stored = sqlite.prepare('SELECT password FROM admins WHERE id = ?').get('admin-custom');
  assert.match(stored.password, /^scrypt\$/);
  assert.ok(!stored.password.includes('MyOwnPass123'));
});

test('no administrator is invented in production', async () => {
  assert.equal(await db.countAdmins(), 2);
});
