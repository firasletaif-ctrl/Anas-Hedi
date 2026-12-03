import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { ADMIN_EMAIL, ADMIN_PASSWORD, makeClient, startServer, useTempDatabase } from './helpers.js';

useTempDatabase();
process.env.ADMIN_EMAIL = ADMIN_EMAIL;
process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
process.env.RATE_LIMIT_LOGIN_MAX = '3';
process.env.RATE_LIMIT_ORDER_MAX = '2';
// RATE_LIMIT_DISABLED is deliberately left unset here.

let request;
let close;
let db;

before(async () => {
  const server = await startServer();
  request = makeClient(server.baseUrl);
  close = server.close;
  db = server.db;
});

after(async () => {
  await close();
  await db.closeDb();
});

const customer = {
  customerName: 'Test',
  customerEmail: 'test@example.com',
  customerPhone: '22 123 456',
  customerAddress: 'Tunis',
};

test('failed logins are rate limited', async () => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { status } = await request('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: 'wrong-password' },
    });
    assert.equal(status, 401);
  }

  const blocked = await request('POST', '/api/auth/login', {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  assert.equal(blocked.status, 429);
  assert.match(blocked.data.error, /Trop de requêtes/);
  assert.equal(blocked.headers.get('ratelimit-limit'), '3');
});

test('order creation is rate limited', async () => {
  const body = { ...customer, items: [{ productId: 'prod-1', quantity: 1 }] };
  assert.equal((await request('POST', '/api/orders', { body })).status, 201);
  assert.equal((await request('POST', '/api/orders', { body })).status, 201);

  const blocked = await request('POST', '/api/orders', { body });
  assert.equal(blocked.status, 429);
});
