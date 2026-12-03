// ADMIN_PASSWORD must never be accepted when it is the published default,
// and development must still get a usable (random) account.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { KNOWN_DEFAULT_PASSWORD, makeClient, startServer, useTempDatabase } from './helpers.js';

useTempDatabase();
process.env.NODE_ENV = 'production';
process.env.ADMIN_EMAIL = 'owner@test.local';
process.env.ADMIN_PASSWORD = KNOWN_DEFAULT_PASSWORD;
process.env.RATE_LIMIT_DISABLED = '1';

const server = await startServer();
const request = makeClient(server.baseUrl);

after(async () => {
  await server.close();
  await server.db.closeDb();
});

test('refuses to create an account from the published default password', async () => {
  assert.equal(await server.db.countAdmins(), 0);
  const { status } = await request('POST', '/api/auth/login', {
    body: { email: 'owner@test.local', password: KNOWN_DEFAULT_PASSWORD },
  });
  assert.equal(status, 401);
});

test('the storefront still answers without an administrator', async () => {
  const { status, data } = await request('GET', '/api/products');
  assert.equal(status, 200);
  assert.equal(data.length, 6);
});
