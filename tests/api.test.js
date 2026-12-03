import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  KNOWN_DEFAULT_PASSWORD,
  loginAsAdmin,
  makeClient,
  postZip,
  startServer,
  useTempDatabase,
  zipWithBackup,
} from './helpers.js';

useTempDatabase();
process.env.ADMIN_EMAIL = ADMIN_EMAIL;
process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
process.env.RATE_LIMIT_DISABLED = '1';

let request;
let db;
let sqlite;
let close;
let token;

const validCustomer = {
  customerName: 'Amine Benali',
  customerEmail: 'amine@example.com',
  customerPhone: '22 123 456',
  customerAddress: '14 Avenue Habib Bourguiba, Tunis',
};

const orderInput = (items, extra = {}) => ({ ...validCustomer, items, ...extra });

before(async () => {
  const server = await startServer();
  db = server.db;
  close = server.close;
  request = makeClient(server.baseUrl);
  sqlite = (await import('../server/db.js')).default;
  token = await loginAsAdmin(request);
});

after(async () => {
  await close();
  await db.closeDb();
});

describe('health & headers', () => {
  test('reports the database backend', async () => {
    const { status, data } = await request('GET', '/api/health');
    assert.equal(status, 200);
    assert.deepEqual(data, { status: 'ok', database: 'sqlite' });
  });

  test('sends security headers and no CORS header by default', async () => {
    const { headers } = await request('GET', '/api/products');
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.match(headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(headers.get('access-control-allow-origin'), null);
    assert.equal(headers.get('x-powered-by'), null);
  });

  test('unknown API routes answer with JSON 404', async () => {
    const { status, data } = await request('GET', '/api/nope');
    assert.equal(status, 404);
    assert.equal(data.error, 'Route introuvable');
  });
});

describe('authentication', () => {
  test('rejects a wrong password and accepts the right one (case-insensitive email)', async () => {
    const wrong = await request('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: 'nope' },
    });
    assert.equal(wrong.status, 401);

    const ok = await request('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL.toUpperCase(), password: ADMIN_PASSWORD },
    });
    assert.equal(ok.status, 200);
    assert.match(ok.data.token, /^[a-f0-9]{64}$/);
    assert.equal(ok.data.email, ADMIN_EMAIL);
  });

  test('never accepts the published default password', async () => {
    const { status } = await request('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: KNOWN_DEFAULT_PASSWORD },
    });
    assert.equal(status, 401);
  });

  test('admin routes require a valid token', async () => {
    for (const headers of [{}, { token: 'not-a-token' }]) {
      const { status } = await request('GET', '/api/orders', headers);
      assert.equal(status, 401);
    }
  });

  test('logout invalidates the token', async () => {
    const { data } = await request('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    assert.equal((await request('GET', '/api/orders', { token: data.token })).status, 200);
    assert.equal((await request('POST', '/api/auth/logout', { token: data.token })).status, 200);
    assert.equal((await request('GET', '/api/orders', { token: data.token })).status, 401);
  });
});

describe('products', () => {
  let createdId;

  test('public list only contains active products', async () => {
    const { status, data } = await request('GET', '/api/products');
    assert.equal(status, 200);
    assert.equal(data.length, 6);
    assert.ok(data.every((product) => product.active === 1));
  });

  test('creates a product and hides it when inactive', async () => {
    const created = await request('POST', '/api/products', {
      token,
      body: {
        name: 'Chargeur MagSafe',
        category: 'accessoires',
        price: 45.5,
        discountPercent: 10,
        stock: 3,
        active: 0,
        description: 'Chargeur sans fil',
        image: 'https://example.com/a.jpg',
        badge: 'Nouveau',
      },
    });
    assert.equal(created.status, 201);
    assert.match(created.data.id, /^prod-/);
    assert.match(created.data.sku, /^ZS-[A-F0-9]{6}$/);
    createdId = created.data.id;

    const publicList = await request('GET', '/api/products');
    assert.ok(!publicList.data.some((product) => product.id === createdId));

    const adminList = await request('GET', '/api/products?all=1', { token });
    assert.ok(adminList.data.some((product) => product.id === createdId));
    assert.equal((await request('GET', '/api/products?all=1')).data.length, 6);
  });

  test('rejects invalid numbers and categories', async () => {
    const base = { name: 'X', category: 'airpods', price: 10, stock: 1 };
    for (const body of [
      { ...base, price: 'abc' },
      { ...base, price: -1 },
      { ...base, price: null },
      { ...base, stock: 1.5 },
      { ...base, stock: 'many' },
      { ...base, category: 'vetements' },
      { ...base, discountPercent: 150 },
      { ...base, name: '' },
      { ...base, image: 'javascript:alert(1)' },
      { ...base, image: '["https://ok.test/a.jpg", "javascript:alert(1)"]' },
    ]) {
      const { status } = await request('POST', '/api/products', { token, body });
      assert.equal(status, 400, `expected 400 for ${JSON.stringify(body)}`);
    }
  });

  test('updates only the provided fields and refuses NaN', async () => {
    const updated = await request('PUT', `/api/products/${createdId}`, {
      token,
      body: { price: 49.9, active: 1 },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.price, 49.9);
    assert.equal(updated.data.active, 1);
    assert.equal(updated.data.name, 'Chargeur MagSafe');
    assert.equal(updated.data.stock, 3);

    assert.equal((await request('PUT', `/api/products/${createdId}`, { token, body: { price: 'abc' } })).status, 400);
    assert.equal((await request('PUT', `/api/products/${createdId}`, { token, body: {} })).status, 400);
    assert.equal((await request('PUT', '/api/products/unknown', { token, body: { price: 1 } })).status, 404);

    const stored = await request('GET', '/api/products');
    const product = stored.data.find((item) => item.id === createdId);
    assert.equal(product.price, 49.9);
  });

  test('deletes a product once', async () => {
    assert.equal((await request('DELETE', `/api/products/${createdId}`, { token })).status, 200);
    assert.equal((await request('DELETE', `/api/products/${createdId}`, { token })).status, 404);
  });
});

describe('promo codes', () => {
  test('validates a code regardless of case', async () => {
    const ok = await request('POST', '/api/promos/validate', { body: { code: 'zone10' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data, { code: 'ZONE10', discountPercent: 10 });
    assert.equal((await request('POST', '/api/promos/validate', { body: { code: 'NOPE' } })).status, 404);
    assert.equal((await request('POST', '/api/promos/validate', { body: {} })).status, 400);
  });

  test('creates, deactivates and deletes a code', async () => {
    assert.equal(
      (await request('POST', '/api/promos', { token, body: { code: 'ZONE20', discountPercent: 20 } })).status,
      201
    );
    assert.equal(
      (await request('POST', '/api/promos', { token, body: { code: 'ZONE20', discountPercent: 20 } })).status,
      400
    );
    assert.equal(
      (await request('POST', '/api/promos', { token, body: { code: 'BAD CODE', discountPercent: 20 } })).status,
      400
    );
    assert.equal(
      (await request('POST', '/api/promos', { token, body: { code: 'ZERO', discountPercent: 0 } })).status,
      400
    );

    const { data: promos } = await request('GET', '/api/promos', { token });
    const promo = promos.find((item) => item.code === 'ZONE20');
    assert.ok(promo);

    const toggled = await request('PATCH', `/api/promos/${promo.id}`, { token, body: { active: false } });
    assert.equal(toggled.status, 200);
    assert.equal(toggled.data.active, 0);
    assert.equal((await request('POST', '/api/promos/validate', { body: { code: 'ZONE20' } })).status, 404);

    assert.equal((await request('PATCH', `/api/promos/${promo.id}`, { token, body: { active: 'yes' } })).status, 400);
    assert.equal((await request('DELETE', `/api/promos/${promo.id}`, { token })).status, 200);
    assert.equal((await request('DELETE', `/api/promos/${promo.id}`, { token })).status, 404);
  });
});

describe('orders', () => {
  let orderId;

  test('computes prices, discounts and stock on the server', async () => {
    // prod-5: 159 DT with 15% off => 135.15 DT; prod-1: 249 DT
    const { status, data } = await request('POST', '/api/orders', {
      body: orderInput(
        [
          { productId: 'prod-5', quantity: 2, price: 0.01, name: 'Faux nom' },
          { productId: 'prod-1', quantity: 1 },
        ],
        { promoCode: 'zone10' }
      ),
    });
    assert.equal(status, 201);
    orderId = data.id;

    assert.match(data.id, /^ORD-[2-9A-HJ-NP-Z]{10}$/);
    assert.equal(data.promoCode, 'ZONE10');
    // 2 x 135.15 + 249 = 519.30 ; -10% = 467.37
    assert.equal(data.discountAmount, 51.93);
    assert.equal(data.total, 467.37);
    assert.equal(data.status, 'En attente');
    assert.deepEqual(
      data.items.map((item) => [item.productId, item.name, item.price, item.quantity]),
      [
        ['prod-5', 'Montre Noire — Chiffres Arabes', 135.15, 2],
        ['prod-1', 'AirPods Pro (2e génération) USB-C', 249, 1],
      ]
    );

    const { data: products } = await request('GET', '/api/products');
    assert.equal(products.find((product) => product.id === 'prod-5').stock, 10);
    assert.equal(products.find((product) => product.id === 'prod-1').stock, 14);
  });

  test('order references are unique and unguessable', async () => {
    const ids = new Set();
    for (let i = 0; i < 5; i += 1) {
      const { data } = await request('POST', '/api/orders', {
        body: orderInput([{ productId: 'prod-4', quantity: 1 }]),
      });
      ids.add(data.id);
    }
    assert.equal(ids.size, 5);
  });

  test('rejects invalid or impossible orders', async () => {
    const cases = [
      { ...validCustomer, items: [] },
      { ...validCustomer, items: [{ productId: 'prod-1', quantity: 0 }] },
      { ...validCustomer, items: [{ productId: 'prod-1', quantity: 1.5 }] },
      { ...validCustomer, items: [{ productId: 'prod-1', quantity: 100 }] },
      { ...validCustomer, items: [{ productId: 'prod-1', quantity: 'lots' }] },
      { ...validCustomer, items: [{ productId: 'unknown', quantity: 1 }] },
      { ...validCustomer, items: Array.from({ length: 51 }, () => ({ productId: 'prod-1', quantity: 1 })) },
      { ...validCustomer, customerEmail: 'not-an-email', items: [{ productId: 'prod-1', quantity: 1 }] },
      { ...validCustomer, customerPhone: 'abc', items: [{ productId: 'prod-1', quantity: 1 }] },
      { ...validCustomer, customerPhone: '', items: [{ productId: 'prod-1', quantity: 1 }] },
      { ...validCustomer, customerName: '', items: [{ productId: 'prod-1', quantity: 1 }] },
      { ...validCustomer, customerAddress: '', items: [{ productId: 'prod-1', quantity: 1 }] },
      // prod-3 only has 5 units left
      { ...validCustomer, items: [{ productId: 'prod-3', quantity: 6 }] },
      // An unknown code is refused rather than silently ignored.
      { ...validCustomer, promoCode: 'NOPE', items: [{ productId: 'prod-3', quantity: 1 }] },
    ];
    for (const body of cases) {
      const { status } = await request('POST', '/api/orders', { body });
      assert.equal(status, 400, `expected 400 for ${JSON.stringify(body)}`);
    }

    const { data: products } = await request('GET', '/api/products');
    assert.equal(products.find((product) => product.id === 'prod-3').stock, 5);
  });

  test('public tracking exposes no email or phone', async () => {
    const found = await request('GET', `/api/orders/track/${orderId.toLowerCase()}`);
    assert.equal(found.status, 200);
    assert.equal(found.data.id, orderId);
    assert.equal(found.data.customerName, 'Amine Benali');
    assert.equal(found.data.customerAddress, validCustomer.customerAddress);
    assert.equal(found.data.customerEmail, undefined);
    assert.equal(found.data.customerPhone, undefined);
    assert.equal(found.data.items.length, 2);

    assert.equal((await request('GET', '/api/orders/track/ORD-000000')).status, 404);
    assert.equal((await request('GET', '/api/orders/track/../../etc/passwd')).status, 404);
    assert.equal((await request('GET', '/api/orders/track/ORD-123')).status, 404);
  });

  test('serves the receipt as a PDF', async () => {
    const { status, data, headers } = await request('GET', `/api/orders/${orderId}/receipt.pdf`, { raw: true });
    assert.equal(status, 200);
    assert.equal(headers.get('content-type'), 'application/pdf');
    assert.equal(data.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.equal((await request('GET', '/api/orders/ORD-000000/receipt.pdf')).status, 404);
  });

  test('admin list contains the full order and supports pagination', async () => {
    const all = await request('GET', '/api/orders', { token });
    assert.equal(all.status, 200);
    const order = all.data.find((item) => item.id === orderId);
    assert.equal(order.customerEmail, 'amine@example.com');
    assert.equal(order.customerPhone, '22 123 456');
    assert.equal(order.items.length, 2);

    const page = await request('GET', '/api/orders?limit=2&offset=0', { token });
    assert.equal(page.data.length, 2);
    assert.equal((await request('GET', '/api/orders?limit=0', { token })).status, 400);
    assert.equal((await request('GET', '/api/orders?limit=abc', { token })).status, 400);
  });

  test('validates the status transition', async () => {
    const updated = await request('PATCH', `/api/orders/${orderId}`, { token, body: { status: 'Expédiée' } });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.status, 'Expédiée');
    assert.equal(updated.data.items.length, 2);

    assert.equal((await request('PATCH', `/api/orders/${orderId}`, { token, body: { status: 'Hack' } })).status, 400);
    assert.equal((await request('PATCH', '/api/orders/ORD-000000', { token, body: { status: 'Livrée' } })).status, 404);
  });
});

describe('trash', () => {
  let orderId;

  before(async () => {
    const { data } = await request('POST', '/api/orders', {
      body: orderInput([{ productId: 'prod-6', quantity: 1 }]),
    });
    orderId = data.id;
  });

  test('soft delete, restore, permanent delete', async () => {
    assert.equal((await request('DELETE', `/api/orders/${orderId}`, { token })).status, 200);
    let admin = await request('GET', '/api/orders', { token });
    assert.ok(admin.data.find((order) => order.id === orderId).deletedAt);

    assert.equal((await request('POST', `/api/orders/${orderId}/restore`, { token })).status, 200);
    admin = await request('GET', '/api/orders', { token });
    assert.equal(admin.data.find((order) => order.id === orderId).deletedAt, null);

    assert.equal((await request('DELETE', `/api/orders/${orderId}/permanent`, { token })).status, 200);
    assert.equal((await request('DELETE', `/api/orders/${orderId}/permanent`, { token })).status, 404);
    assert.equal((await request('POST', `/api/orders/${orderId}/restore`, { token })).status, 404);
  });

  test('purges trashed orders older than 30 days', async () => {
    const { data: order } = await request('POST', '/api/orders', {
      body: orderInput([{ productId: 'prod-6', quantity: 1 }]),
    });
    await request('DELETE', `/api/orders/${order.id}`, { token });
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    sqlite.prepare('UPDATE orders SET deletedAt = ? WHERE id = ?').run(old, order.id);

    assert.equal(await db.purgeExpiredTrash(), 1);
    assert.equal((await request('GET', `/api/orders/track/${order.id}`)).status, 404);
  });
});

describe('backup', () => {
  test('exports a ZIP and restores it without losing data', async () => {
    const before = await request('GET', '/api/orders', { token });

    const exported = await request('GET', '/api/backup/export', { token, raw: true });
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get('content-type'), 'application/zip');
    assert.equal(exported.data.subarray(0, 2).toString('latin1'), 'PK');

    // Change the data, then restore.
    const { data: product } = await request('POST', '/api/products', {
      token,
      body: { name: 'À supprimer', category: 'airpods', price: 1, stock: 1 },
    });
    await request('DELETE', `/api/orders/${before.data[0].id}`, { token });

    const restored = await postZip(request, '/api/backup/import', token, exported.data);
    assert.equal(restored.status, 200);
    assert.equal(restored.data.restored.orders, before.data.length);

    const after = await request('GET', '/api/orders', { token });
    assert.deepEqual(after.data, before.data);
    const { data: products } = await request('GET', '/api/products?all=1', { token });
    assert.ok(!products.some((item) => item.id === product.id));
  });

  test('restores an old backup (phone inside the address) and the trash state', async () => {
    const payload = {
      products: [
        {
          id: 'prod-old',
          name: 'Ancien produit',
          category: 'montres',
          price: 100,
          discountPercent: 0,
          stock: 2,
          active: 1,
          image: '',
          badge: '',
          sku: 'OLD-1',
          description: '',
        },
      ],
      orders: [
        {
          id: 'ORD-1001',
          customerName: 'Ancien client',
          customerEmail: 'old@example.com',
          customerAddress: '10 Rue de Marseille, Tunis (Tél: 55 123 456)',
          promoCode: '',
          discountAmount: 0,
          total: 100,
          status: 'Livrée',
          createdAt: '2026-11-21T17:18:20.569Z',
          deletedAt: '2026-11-22T10:00:00.000Z',
        },
      ],
      order_items: [
        { orderId: 'ORD-1001', productId: 'prod-old', name: 'Ancien produit', price: 100, quantity: 1 },
      ],
      promo_codes: [{ id: 'promo-old', code: 'OLD5', discountPercent: 5, active: 0 }],
    };

    const restored = await postZip(request, '/api/backup/import', token, await zipWithBackup(payload));
    assert.equal(restored.status, 200);

    const { data: order } = await request('GET', '/api/orders', { token });
    assert.equal(order.length, 1);
    assert.equal(order[0].customerPhone, '55 123 456');
    assert.equal(order[0].customerAddress, '10 Rue de Marseille, Tunis');
    assert.equal(order[0].deletedAt, '2026-11-22T10:00:00.000Z');
    assert.equal(order[0].items.length, 1);
  });

  test('refuses an invalid file and leaves the data untouched', async () => {
    const before = await request('GET', '/api/orders', { token });

    const notAZip = await postZip(request, '/api/backup/import', token, Buffer.from('hello'));
    assert.equal(notAZip.status, 400);

    const emptyZip = await postZip(request, '/api/backup/import', token, await zipWithBackup({ hello: 'world' }));
    assert.equal(emptyZip.status, 400);

    const broken = await postZip(
      request,
      '/api/backup/import',
      token,
      await zipWithBackup({ products: [{ id: 'x', name: 'y', category: 'airpods', price: 'free', stock: 1 }] })
    );
    assert.equal(broken.status, 400);

    const missing = await request('POST', '/api/backup/import', { token });
    assert.equal(missing.status, 400);

    const after = await request('GET', '/api/orders', { token });
    assert.deepEqual(after.data, before.data);
  });
});

describe('admin accounts', () => {
  let secondToken;
  let secondId;

  test('lists accounts without secrets and enforces a password policy', async () => {
    const { data } = await request('GET', '/api/admins', { token });
    assert.equal(data.length, 1);
    assert.equal(data[0].email, ADMIN_EMAIL);
    assert.equal(data[0].password, undefined);

    assert.equal(
      (await request('POST', '/api/admins', { token, body: { email: 'a@b.co', password: 'short' } })).status,
      400
    );
    assert.equal(
      (
        await request('POST', '/api/admins', {
          token,
          body: { email: 'a@b.co', password: KNOWN_DEFAULT_PASSWORD },
        })
      ).status,
      400
    );
    assert.equal(
      (await request('POST', '/api/admins', { token, body: { email: 'nope', password: 'LongEnough1!' } })).status,
      400
    );
  });

  test('creates an account that can log in', async () => {
    const created = await request('POST', '/api/admins', {
      token,
      body: { email: 'second@test.local', password: 'Another-Str0ng-Pass!' },
    });
    assert.equal(created.status, 201);
    secondId = created.data.id;

    const login = await request('POST', '/api/auth/login', {
      body: { email: 'second@test.local', password: 'Another-Str0ng-Pass!' },
    });
    assert.equal(login.status, 200);
    secondToken = login.data.token;
    assert.equal((await request('GET', '/api/admins', { token: secondToken })).status, 200);
  });

  test('passwords are stored hashed', async () => {
    const stored = sqlite.prepare('SELECT password FROM admins WHERE email = ?').get(ADMIN_EMAIL);
    assert.match(stored.password, /^scrypt\$16384\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    assert.ok(!stored.password.includes(ADMIN_PASSWORD));
  });

  test('changes the password and signs out other sessions', async () => {
    const other = await request('POST', '/api/auth/login', {
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });

    assert.equal(
      (
        await request('POST', '/api/admins/me/password', {
          token,
          body: { currentPassword: 'wrong', newPassword: 'Brand-New-Passw0rd!' },
        })
      ).status,
      401
    );
    assert.equal(
      (
        await request('POST', '/api/admins/me/password', {
          token,
          body: { currentPassword: ADMIN_PASSWORD, newPassword: 'short' },
        })
      ).status,
      400
    );

    const changed = await request('POST', '/api/admins/me/password', {
      token,
      body: { currentPassword: ADMIN_PASSWORD, newPassword: 'Brand-New-Passw0rd!' },
    });
    assert.equal(changed.status, 200);

    // The current session survives, the other one does not.
    assert.equal((await request('GET', '/api/admins', { token })).status, 200);
    assert.equal((await request('GET', '/api/admins', { token: other.data.token })).status, 401);
    assert.equal(
      (
        await request('POST', '/api/auth/login', {
          body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
        })
      ).status,
      401
    );
    assert.equal(
      (
        await request('POST', '/api/auth/login', {
          body: { email: ADMIN_EMAIL, password: 'Brand-New-Passw0rd!' },
        })
      ).status,
      200
    );
  });

  test('cannot delete your own account or the last one', async () => {
    const me = (await request('GET', '/api/admins', { token })).data.find(
      (admin) => admin.email === ADMIN_EMAIL
    );
    assert.equal((await request('DELETE', `/api/admins/${me.id}`, { token })).status, 400);

    assert.equal((await request('DELETE', `/api/admins/${secondId}`, { token })).status, 200);
    assert.equal((await request('GET', '/api/admins', { token: secondToken })).status, 401);
    assert.equal((await request('DELETE', `/api/admins/${me.id}`, { token })).status, 400);
    assert.equal((await request('DELETE', '/api/admins/unknown', { token })).status, 404);
  });
});
