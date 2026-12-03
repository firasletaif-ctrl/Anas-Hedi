// Development start-up without any environment variable: a single admin
// account is created with a random password (printed in the console), never
// with a known default.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { KNOWN_DEFAULT_PASSWORD, useTempDatabase } from './helpers.js';

useTempDatabase();
process.env.NODE_ENV = 'development';
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD;

const db = await import('../server/db-adapter.js');
await db.initDb();

after(async () => {
  await db.closeDb();
});

test('creates exactly one administrator with a hashed, non-default password', async () => {
  assert.equal(await db.countAdmins(), 1);
  const [admin] = await db.getAdmins();
  assert.equal(admin.email, 'admin@zonestore.com');
  assert.equal(admin.password, undefined);
  assert.equal(await db.loginAdmin(admin.email, KNOWN_DEFAULT_PASSWORD), null);
  assert.equal(await db.loginAdmin(admin.email, ''), null);
});
