// Data access layer. Every function works on either backend:
//   - PostgreSQL when DATABASE_URL is set (production),
//   - a local SQLite file otherwise (development, tests).
import crypto from 'node:crypto';
import pg from 'pg';

import { config } from './config.js';
import { HttpError } from './http.js';
import { INITIAL_PRODUCTS, INITIAL_PROMO } from './seed-data.js';
import {
  KNOWN_DEFAULT_PASSWORD,
  hashPassword,
  isHashed,
  randomPassword,
  verifyPassword,
} from './auth.js';

const { Pool } = pg;

const usePg = Boolean(config.databaseUrl);

let pool = null;
let sqliteDb = null;

if (usePg) {
  pool = new Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  });
  // Without this listener, an error on an idle client (restart, paused
  // database…) is emitted as an unhandled 'error' event and kills the process.
  pool.on('error', (err) => console.error('PostgreSQL pool error:', err.message));
} else {
  // Imported lazily so a PostgreSQL deployment never creates a local file.
  sqliteDb = (await import('./db.js')).default;
}

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const PRODUCT_COLUMNS_PG =
  'id, name, description, category, price, "discountPercent", stock, active, image, badge, sku';
const PRODUCT_COLUMNS_SQLITE =
  'id, name, description, category, price, discountPercent, stock, active, image, badge, sku';
const ORDER_COLUMNS_PG =
  'id, "customerName", "customerEmail", "customerPhone", "customerAddress", "promoCode", "discountAmount", total, status, "createdAt", "deletedAt"';
const ORDER_COLUMNS_SQLITE =
  'id, customerName, customerEmail, customerPhone, customerAddress, promoCode, discountAmount, total, status, createdAt, deletedAt';

const PG_SCHEMA = `
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT NOT NULL,
    price DOUBLE PRECISION NOT NULL,
    "discountPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    image TEXT DEFAULT '',
    badge TEXT DEFAULT '',
    sku TEXT DEFAULT '',
    created_at TIMESTAMP DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    "customerName" TEXT NOT NULL,
    "customerEmail" TEXT NOT NULL,
    "customerPhone" TEXT DEFAULT '',
    "customerAddress" TEXT NOT NULL,
    "promoCode" TEXT DEFAULT '',
    "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    total DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL DEFAULT 'En attente',
    "createdAt" TEXT NOT NULL,
    "deletedAt" TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id SERIAL PRIMARY KEY,
    "orderId" TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    "productId" TEXT NOT NULL,
    name TEXT NOT NULL,
    price DOUBLE PRECISION NOT NULL,
    quantity INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS promo_codes (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    "discountPercent" DOUBLE PRECISION NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS admins (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
  );
`;

const PG_INDEXES = `
  CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items ("orderId");
  CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders ("createdAt" DESC);
  CREATE INDEX IF NOT EXISTS idx_orders_deleted_at ON orders ("deletedAt");
  CREATE INDEX IF NOT EXISTS idx_products_active ON products (active);
`;

const rows = async (sql, params = []) => (await pool.query(sql, params)).rows;

const productValues = (p) => [
  p.name,
  p.description,
  p.category,
  p.price,
  p.discountPercent,
  p.stock,
  p.active,
  p.image,
  p.badge,
  p.sku,
];

const productParams = (p) => [p.id, ...productValues(p)];

const effectivePrice = (product) =>
  Number((Number(product.price) * (1 - (Number(product.discountPercent) || 0) / 100)).toFixed(2));

const round2 = (value) => Number(value.toFixed(2));

// The phone number used to be appended to the address ("… (Tél: 22 123 456)").
const PHONE_SUFFIX_RE = /^(.*?)\s*\(Tél\s*:\s*([^)]*)\)\s*$/i;
const PHONE_INLINE_RE = /Tél\s*:\s*([0-9+\s-]+)/i;

function splitPhoneFromAddress(address) {
  const value = String(address || '');
  const suffix = PHONE_SUFFIX_RE.exec(value);
  if (suffix) return { address: suffix[1].trim(), phone: suffix[2].trim() };
  const inline = PHONE_INLINE_RE.exec(value);
  return { address: value, phone: inline ? inline[1].trim() : '' };
}

// ---------------------------------------------------------------------------
// Schema, seeds and start-up migrations
// ---------------------------------------------------------------------------

async function initPostgres() {
  await pool.query(PG_SCHEMA);
  // Columns added after the first release (no-op on a fresh database).
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS "deletedAt" TEXT DEFAULT NULL');
  await pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS "customerPhone" TEXT');
  await pool.query(PG_INDEXES);

  const { rows: productCount } = await pool.query('SELECT COUNT(*)::int AS count FROM products');
  if (productCount[0].count === 0) {
    for (const product of INITIAL_PRODUCTS) {
      await pool.query(
        `INSERT INTO products (id, name, description, category, price, "discountPercent", stock, active, image, badge, sku)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        productParams(product)
      );
    }
  }

  const { rows: promoCount } = await pool.query('SELECT COUNT(*)::int AS count FROM promo_codes');
  if (promoCount[0].count === 0) {
    await pool.query(
      'INSERT INTO promo_codes (id, code, "discountPercent", active) VALUES ($1,$2,$3,$4)',
      [INITIAL_PROMO.id, INITIAL_PROMO.code, INITIAL_PROMO.discountPercent, INITIAL_PROMO.active]
    );
  }
}

async function adminRowsWithSecrets() {
  if (usePg) return rows('SELECT id, email, password FROM admins');
  return sqliteDb.prepare('SELECT id, email, password FROM admins').all();
}

async function migrateAdminPasswords() {
  for (const admin of await adminRowsWithSecrets()) {
    if (!isHashed(admin.password)) {
      await setAdminPassword(admin.id, await hashPassword(admin.password));
      console.log(`[security] Mot de passe de ${admin.email} haché (migration).`);
    }
  }
}

/**
 * Makes sure there is a usable admin account, without ever falling back to a
 * published default:
 *   1. ADMIN_EMAIL + ADMIN_PASSWORD create or update that account,
 *   2. any account still using the published default password is disabled,
 *   3. if no account is left, development gets a random one printed in the
 *      console; production waits for the environment variables.
 */
async function bootstrapAdmin() {
  const { adminEmail, adminPassword, isProduction } = config;

  if (adminEmail && adminPassword) {
    if (adminPassword === KNOWN_DEFAULT_PASSWORD) {
      console.error(
        '[security] ADMIN_PASSWORD est le mot de passe publié dans le dépôt Git : valeur refusée. Choisissez-en un autre.'
      );
    } else {
      const existing = await getAdminByEmail(adminEmail);
      if (!existing) {
        await createAdmin({
          id: `admin-${crypto.randomUUID()}`,
          email: adminEmail,
          password: await hashPassword(adminPassword),
        });
        console.log(`[setup] Compte administrateur ${adminEmail} créé depuis ADMIN_PASSWORD.`);
      } else if (!(await verifyPassword(adminPassword, existing.password))) {
        await setAdminPassword(existing.id, await hashPassword(adminPassword));
        console.log(`[setup] Mot de passe de ${adminEmail} mis à jour depuis ADMIN_PASSWORD.`);
      }
    }
  } else if (adminEmail || adminPassword) {
    console.error('[setup] ADMIN_EMAIL et ADMIN_PASSWORD doivent être définis ensemble.');
  }

  for (const admin of await adminRowsWithSecrets()) {
    if (await verifyPassword(KNOWN_DEFAULT_PASSWORD, admin.password)) {
      await setAdminPassword(admin.id, await hashPassword(randomPassword()));
      console.error(
        `[security] Le compte ${admin.email} utilisait le mot de passe publié dans le dépôt Git : il a été désactivé. ` +
          'Définissez ADMIN_PASSWORD (et ADMIN_EMAIL) puis redémarrez pour reprendre la main.'
      );
    }
  }

  if ((await countAdmins()) === 0) {
    if (isProduction) {
      console.error(
        "[setup] Aucun compte administrateur. Définissez ADMIN_EMAIL et ADMIN_PASSWORD dans les variables d'environnement puis redémarrez."
      );
    } else {
      const email = adminEmail || 'admin@zonestore.com';
      const password = randomPassword();
      await createAdmin({
        id: `admin-${crypto.randomUUID()}`,
        email,
        password: await hashPassword(password),
      });
      console.log(`[dev] Compte administrateur créé — email : ${email} — mot de passe : ${password}`);
    }
  }
}

async function backfillCustomerPhones() {
  const pending = usePg
    ? await rows('SELECT id, "customerAddress" FROM orders WHERE "customerPhone" IS NULL')
    : sqliteDb.prepare('SELECT id, customerAddress FROM orders WHERE customerPhone IS NULL').all();

  for (const order of pending) {
    const { address, phone } = splitPhoneFromAddress(order.customerAddress);
    if (usePg) {
      await pool.query(
        'UPDATE orders SET "customerPhone" = $1, "customerAddress" = $2 WHERE id = $3',
        [phone, address, order.id]
      );
    } else {
      sqliteDb
        .prepare('UPDATE orders SET customerPhone = ?, customerAddress = ? WHERE id = ?')
        .run(phone, address, order.id);
    }
  }
  if (pending.length > 0) {
    console.log(`[migration] ${pending.length} commande(s) : téléphone extrait de l'adresse.`);
  }
}

/** Creates the schema, seeds a new database and applies pending migrations. */
export async function initDb() {
  if (usePg) await initPostgres();
  await migrateAdminPasswords();
  await bootstrapAdmin();
  await backfillCustomerPhones();
  return purgeExpiredTrash();
}

export const backend = () => (usePg ? 'postgres' : 'sqlite');

export async function ping() {
  if (usePg) {
    await pool.query('SELECT 1');
    return;
  }
  sqliteDb.prepare('SELECT 1').get();
}

export async function closeDb() {
  if (pool) await pool.end();
  if (sqliteDb) sqliteDb.close();
}

// ---------------------------------------------------------------------------
// Admins
// ---------------------------------------------------------------------------

const DUMMY_HASH = await hashPassword(randomPassword());

export async function getAdminByEmail(email) {
  if (usePg) {
    return (
      (await rows('SELECT id, email, password FROM admins WHERE LOWER(email) = LOWER($1)', [email]))[0] || null
    );
  }
  return sqliteDb.prepare('SELECT id, email, password FROM admins WHERE LOWER(email) = ?').get(email) || null;
}

export async function getAdminById(id) {
  if (usePg) {
    return (await rows('SELECT id, email, password FROM admins WHERE id = $1', [id]))[0] || null;
  }
  return sqliteDb.prepare('SELECT id, email, password FROM admins WHERE id = ?').get(id) || null;
}

export async function getAdmins() {
  if (usePg) {
    return rows('SELECT id, email, created_at FROM admins ORDER BY created_at ASC, id ASC');
  }
  return sqliteDb.prepare('SELECT id, email, created_at FROM admins ORDER BY rowid ASC').all();
}

export async function countAdmins() {
  if (usePg) {
    return (await rows('SELECT COUNT(*)::int AS count FROM admins'))[0].count;
  }
  return sqliteDb.prepare('SELECT COUNT(*) AS count FROM admins').get().count;
}

/** `password` must already be a hash produced by auth.hashPassword(). */
export async function createAdmin({ id, email, password }) {
  if (await getAdminByEmail(email)) {
    throw new HttpError(400, 'Cet email administrateur existe déjà');
  }
  try {
    if (usePg) {
      await pool.query('INSERT INTO admins (id, email, password) VALUES ($1, $2, $3)', [id, email, password]);
    } else {
      sqliteDb.prepare('INSERT INTO admins (id, email, password) VALUES (@id, @email, @password)').run({
        id,
        email,
        password,
      });
    }
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(400, 'Cet email administrateur existe déjà');
    throw err;
  }
  return { id, email };
}

export async function setAdminPassword(id, passwordHash) {
  if (usePg) {
    await pool.query('UPDATE admins SET password = $1 WHERE id = $2', [passwordHash, id]);
    return;
  }
  sqliteDb.prepare('UPDATE admins SET password = ? WHERE id = ?').run(passwordHash, id);
}

export async function deleteAdmin(id) {
  if (!(await getAdminById(id))) return false;
  if ((await countAdmins()) <= 1) {
    throw new HttpError(400, 'Impossible de supprimer le dernier administrateur');
  }
  const changes = usePg
    ? (await pool.query('DELETE FROM admins WHERE id = $1', [id])).rowCount
    : sqliteDb.prepare('DELETE FROM admins WHERE id = ?').run(id).changes;
  return changes > 0;
}

export async function loginAdmin(email, password) {
  const admin = await getAdminByEmail(email);
  if (!admin) {
    await verifyPassword(password, DUMMY_HASH); // keep the timing similar
    return null;
  }
  return (await verifyPassword(password, admin.password)) ? { id: admin.id, email: admin.email } : null;
}

export async function verifyAdminPassword(id, password) {
  const admin = await getAdminById(id);
  return admin ? verifyPassword(password, admin.password) : false;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export async function getProducts(onlyActive) {
  if (usePg) {
    const sql = onlyActive
      ? `SELECT ${PRODUCT_COLUMNS_PG} FROM products WHERE active = 1 ORDER BY created_at DESC, id DESC`
      : `SELECT ${PRODUCT_COLUMNS_PG} FROM products ORDER BY created_at DESC, id DESC`;
    return rows(sql);
  }
  const sql = onlyActive
    ? `SELECT ${PRODUCT_COLUMNS_SQLITE} FROM products WHERE active = 1 ORDER BY rowid DESC`
    : `SELECT ${PRODUCT_COLUMNS_SQLITE} FROM products ORDER BY rowid DESC`;
  return sqliteDb.prepare(sql).all();
}

export async function getProduct(id) {
  if (usePg) {
    return (await rows(`SELECT ${PRODUCT_COLUMNS_PG} FROM products WHERE id = $1`, [id]))[0] || null;
  }
  return sqliteDb.prepare(`SELECT ${PRODUCT_COLUMNS_SQLITE} FROM products WHERE id = ?`).get(id) || null;
}

export async function createProduct(product) {
  if (usePg) {
    await pool.query(
      `INSERT INTO products (id, name, description, category, price, "discountPercent", stock, active, image, badge, sku)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      productParams(product)
    );
    return product;
  }
  sqliteDb
    .prepare(
      `INSERT INTO products (id, name, description, category, price, discountPercent, stock, active, image, badge, sku)
       VALUES (@id, @name, @description, @category, @price, @discountPercent, @stock, @active, @image, @badge, @sku)`
    )
    .run(product);
  return product;
}

/** `fields` must already be validated and whitelisted by the route. */
export async function updateProduct(id, fields) {
  const existing = await getProduct(id);
  if (!existing) return null;
  const updated = { ...existing, ...fields, id };

  if (usePg) {
    await pool.query(
      `UPDATE products SET name=$1, description=$2, category=$3, price=$4, "discountPercent"=$5, stock=$6,
       active=$7, image=$8, badge=$9, sku=$10 WHERE id=$11`,
      [...productValues(updated), id]
    );
    return updated;
  }
  sqliteDb
    .prepare(
      `UPDATE products SET name=@name, description=@description, category=@category, price=@price,
       discountPercent=@discountPercent, stock=@stock, active=@active, image=@image, badge=@badge, sku=@sku
       WHERE id=@id`
    )
    .run(updated);
  return updated;
}

export async function deleteProduct(id) {
  const changes = usePg
    ? (await pool.query('DELETE FROM products WHERE id = $1', [id])).rowCount
    : sqliteDb.prepare('DELETE FROM products WHERE id = ?').run(id).changes;
  return changes > 0;
}

// ---------------------------------------------------------------------------
// Promo codes
// ---------------------------------------------------------------------------

export async function validatePromo(code) {
  if (usePg) {
    return (
      (await rows('SELECT code, "discountPercent" FROM promo_codes WHERE UPPER(code) = UPPER($1) AND active = 1', [code]))[0] ||
      null
    );
  }
  return (
    sqliteDb.prepare('SELECT code, discountPercent FROM promo_codes WHERE UPPER(code) = ? AND active = 1').get(code) ||
    null
  );
}

export async function getPromos() {
  if (usePg) {
    return rows('SELECT id, code, "discountPercent", active FROM promo_codes ORDER BY created_at DESC, id DESC');
  }
  return sqliteDb.prepare('SELECT id, code, discountPercent, active FROM promo_codes ORDER BY rowid DESC').all();
}

export async function createPromo(promo) {
  const existing = usePg
    ? (await rows('SELECT id FROM promo_codes WHERE UPPER(code) = UPPER($1)', [promo.code]))[0]
    : sqliteDb.prepare('SELECT id FROM promo_codes WHERE UPPER(code) = ?').get(promo.code);
  if (existing) throw new HttpError(400, 'Ce code promo existe déjà');

  try {
    if (usePg) {
      await pool.query('INSERT INTO promo_codes (id, code, "discountPercent", active) VALUES ($1,$2,$3,$4)', [
        promo.id,
        promo.code,
        promo.discountPercent,
        promo.active,
      ]);
      return promo;
    }
    sqliteDb
      .prepare('INSERT INTO promo_codes (id, code, discountPercent, active) VALUES (@id, @code, @discountPercent, @active)')
      .run(promo);
    return promo;
  } catch (err) {
    // Two requests created the same code at the same time.
    if (isUniqueViolation(err)) throw new HttpError(400, 'Ce code promo existe déjà');
    throw err;
  }
}

export async function togglePromo(id, active) {
  const changes = usePg
    ? (await pool.query('UPDATE promo_codes SET active = $1 WHERE id = $2', [active, id])).rowCount
    : sqliteDb.prepare('UPDATE promo_codes SET active = ? WHERE id = ?').run(active, id).changes;
  if (changes === 0) return null;
  if (usePg) {
    return (await rows('SELECT id, code, "discountPercent", active FROM promo_codes WHERE id = $1', [id]))[0];
  }
  return sqliteDb.prepare('SELECT id, code, discountPercent, active FROM promo_codes WHERE id = ?').get(id);
}

export async function deletePromo(id) {
  const changes = usePg
    ? (await pool.query('DELETE FROM promo_codes WHERE id = $1', [id])).rowCount
    : sqliteDb.prepare('DELETE FROM promo_codes WHERE id = ?').run(id).changes;
  return changes > 0;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

/** Fetches the line items of several orders with a single query. */
async function attachItems(orders) {
  if (orders.length === 0) return orders;
  const ids = orders.map((order) => order.id);

  const itemRows = usePg
    ? await rows(
        'SELECT "orderId", "productId", name, price, quantity FROM order_items WHERE "orderId" = ANY($1::text[])',
        [ids]
      )
    : sqliteDb
        .prepare(
          `SELECT orderId, productId, name, price, quantity FROM order_items
           WHERE orderId IN (${ids.map(() => '?').join(',')})`
        )
        .all(...ids);

  const byOrder = new Map();
  for (const item of itemRows) {
    if (!byOrder.has(item.orderId)) byOrder.set(item.orderId, []);
    byOrder.get(item.orderId).push({
      productId: item.productId,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    });
  }
  return orders.map((order) => ({ ...order, items: byOrder.get(order.id) || [] }));
}

export async function getOrders({ limit = null, offset = 0 } = {}) {
  if (usePg) {
    const result =
      limit === null
        ? await rows(`SELECT ${ORDER_COLUMNS_PG} FROM orders ORDER BY "createdAt" DESC`)
        : await rows(`SELECT ${ORDER_COLUMNS_PG} FROM orders ORDER BY "createdAt" DESC LIMIT $1 OFFSET $2`, [
            limit,
            offset,
          ]);
    return attachItems(result);
  }
  const result =
    limit === null
      ? sqliteDb.prepare(`SELECT ${ORDER_COLUMNS_SQLITE} FROM orders ORDER BY createdAt DESC`).all()
      : sqliteDb
          .prepare(`SELECT ${ORDER_COLUMNS_SQLITE} FROM orders ORDER BY createdAt DESC LIMIT ? OFFSET ?`)
          .all(limit, offset);
  return attachItems(result);
}

export async function trackOrder(id) {
  const order = usePg
    ? (await rows(`SELECT ${ORDER_COLUMNS_PG} FROM orders WHERE UPPER(id) = UPPER($1)`, [id]))[0]
    : sqliteDb.prepare(`SELECT ${ORDER_COLUMNS_SQLITE} FROM orders WHERE UPPER(id) = ?`).get(id);
  if (!order) return null;
  return (await attachItems([order]))[0];
}

export async function updateOrderStatus(id, status) {
  const changes = usePg
    ? (await pool.query('UPDATE orders SET status = $1 WHERE id = $2', [status, id])).rowCount
    : sqliteDb.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id).changes;
  return changes === 0 ? null : trackOrder(id);
}

export async function softDeleteOrder(id) {
  const now = new Date().toISOString();
  const changes = usePg
    ? (await pool.query('UPDATE orders SET "deletedAt" = $1 WHERE id = $2', [now, id])).rowCount
    : sqliteDb.prepare('UPDATE orders SET deletedAt = ? WHERE id = ?').run(now, id).changes;
  return changes > 0;
}

export async function restoreOrder(id) {
  const changes = usePg
    ? (await pool.query('UPDATE orders SET "deletedAt" = NULL WHERE id = $1', [id])).rowCount
    : sqliteDb.prepare('UPDATE orders SET deletedAt = NULL WHERE id = ?').run(id).changes;
  return changes > 0;
}

export async function hardDeleteOrder(id) {
  const changes = usePg
    ? (await pool.query('DELETE FROM orders WHERE id = $1', [id])).rowCount
    : sqliteDb.prepare('DELETE FROM orders WHERE id = ?').run(id).changes;
  return changes > 0;
}

/** Permanently removes trashed orders older than 30 days. Returns the count. */
export async function purgeExpiredTrash() {
  const cutoff = new Date(Date.now() - TRASH_RETENTION_MS).toISOString();
  return usePg
    ? (await pool.query('DELETE FROM orders WHERE "deletedAt" IS NOT NULL AND "deletedAt" < $1', [cutoff])).rowCount
    : sqliteDb.prepare('DELETE FROM orders WHERE deletedAt IS NOT NULL AND deletedAt < ?').run(cutoff).changes;
}

// Unambiguous alphabet (no 0/O, 1/I): 10 characters = 50 bits, so order
// references are unique and cannot be guessed or enumerated.
const ORDER_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function newOrderId() {
  let suffix = '';
  for (const byte of crypto.randomBytes(10)) suffix += ORDER_ID_ALPHABET[byte & 31];
  return `ORD-${suffix}`;
}

const isUniqueViolation = (err) =>
  err?.code === '23505' || (typeof err?.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT'));

function priceOrder(items, promo) {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const discountAmount = promo ? round2((subtotal * promo.discountPercent) / 100) : 0;
  return {
    promoCode: promo ? promo.code : '',
    discountAmount,
    total: Math.max(0, round2(subtotal - discountAmount)),
  };
}

async function placeOrderPostgres(input) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const orderItems = [];
    for (const item of input.items) {
      // FOR UPDATE locks the row: two concurrent orders for the last unit
      // cannot both pass the stock check.
      const { rows: productRows } = await client.query(
        'SELECT id, name, price, "discountPercent", stock FROM products WHERE id = $1 AND active = 1 FOR UPDATE',
        [item.productId]
      );
      const product = productRows[0];
      if (!product) throw new HttpError(400, `Produit indisponible : ${item.productId}`);
      if (product.stock < item.quantity) {
        throw new HttpError(400, `Stock insuffisant pour ${product.name}`);
      }
      const price = effectivePrice(product);
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [item.quantity, product.id]);
      orderItems.push({ productId: product.id, name: product.name, price, quantity: item.quantity });
    }

    const promo = input.promoCode
      ? (
          await client.query(
            'SELECT code, "discountPercent" FROM promo_codes WHERE UPPER(code) = UPPER($1) AND active = 1',
            [input.promoCode]
          )
        ).rows[0]
      : null;
    // Charging full price for a code the customer believes is valid would be
    // worse than refusing the order.
    if (input.promoCode && !promo) throw new HttpError(400, 'Code promo invalide ou expiré');

    const order = {
      id: newOrderId(),
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerPhone: input.customerPhone,
      customerAddress: input.customerAddress,
      ...priceOrder(orderItems, promo),
      status: 'En attente',
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };

    await client.query(
      `INSERT INTO orders (id, "customerName", "customerEmail", "customerPhone", "customerAddress", "promoCode",
        "discountAmount", total, status, "createdAt", "deletedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        order.id,
        order.customerName,
        order.customerEmail,
        order.customerPhone,
        order.customerAddress,
        order.promoCode,
        order.discountAmount,
        order.total,
        order.status,
        order.createdAt,
        order.deletedAt,
      ]
    );
    for (const item of orderItems) {
      await client.query(
        'INSERT INTO order_items ("orderId", "productId", name, price, quantity) VALUES ($1,$2,$3,$4,$5)',
        [order.id, item.productId, item.name, item.price, item.quantity]
      );
    }

    await client.query('COMMIT');
    return { ...order, items: orderItems };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function placeOrderSqlite(input) {
  const run = sqliteDb.transaction(() => {
    const orderItems = [];
    for (const item of input.items) {
      const product = sqliteDb
        .prepare('SELECT id, name, price, discountPercent, stock FROM products WHERE id = ? AND active = 1')
        .get(item.productId);
      if (!product) throw new HttpError(400, `Produit indisponible : ${item.productId}`);
      if (product.stock < item.quantity) {
        throw new HttpError(400, `Stock insuffisant pour ${product.name}`);
      }
      const price = effectivePrice(product);
      sqliteDb.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(item.quantity, product.id);
      orderItems.push({ productId: product.id, name: product.name, price, quantity: item.quantity });
    }

    const promo = input.promoCode
      ? sqliteDb
          .prepare('SELECT code, discountPercent FROM promo_codes WHERE UPPER(code) = ? AND active = 1')
          .get(input.promoCode)
      : null;
    if (input.promoCode && !promo) throw new HttpError(400, 'Code promo invalide ou expiré');

    const order = {
      id: newOrderId(),
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      customerPhone: input.customerPhone,
      customerAddress: input.customerAddress,
      ...priceOrder(orderItems, promo),
      status: 'En attente',
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };

    sqliteDb
      .prepare(
        `INSERT INTO orders (id, customerName, customerEmail, customerPhone, customerAddress, promoCode,
          discountAmount, total, status, createdAt, deletedAt)
         VALUES (@id, @customerName, @customerEmail, @customerPhone, @customerAddress, @promoCode,
          @discountAmount, @total, @status, @createdAt, @deletedAt)`
      )
      .run(order);
    const insertItem = sqliteDb.prepare(
      'INSERT INTO order_items (orderId, productId, name, price, quantity) VALUES (@orderId, @productId, @name, @price, @quantity)'
    );
    for (const item of orderItems) insertItem.run({ orderId: order.id, ...item });

    return { ...order, items: orderItems };
  });
  // IMMEDIATE takes the write lock up front, so concurrent processes queue up
  // instead of failing with SQLITE_BUSY on a lock upgrade.
  return run.immediate();
}

/**
 * `input` must be validated by validation.validateOrderInput().
 * Prices, discounts and stock are always taken from the database.
 */
export async function placeOrder(input) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return usePg ? await placeOrderPostgres(input) : placeOrderSqlite(input);
    } catch (err) {
      if (!isUniqueViolation(err) || attempt === 2) throw err;
    }
  }
  throw new HttpError(500, 'Impossible de créer la commande');
}

// ---------------------------------------------------------------------------
// Backup / restore
// ---------------------------------------------------------------------------

// Admin accounts are deliberately left out: passwords never leave the
// database, and ADMIN_EMAIL / ADMIN_PASSWORD recreate the account on a new
// database.

export async function exportAll() {
  const products = usePg
    ? await rows(`SELECT ${PRODUCT_COLUMNS_PG} FROM products ORDER BY id`)
    : sqliteDb.prepare(`SELECT ${PRODUCT_COLUMNS_SQLITE} FROM products ORDER BY id`).all();
  const orders = usePg
    ? await rows(`SELECT ${ORDER_COLUMNS_PG} FROM orders ORDER BY "createdAt"`)
    : sqliteDb.prepare(`SELECT ${ORDER_COLUMNS_SQLITE} FROM orders ORDER BY createdAt`).all();
  const orderItems = usePg
    ? await rows('SELECT "orderId", "productId", name, price, quantity FROM order_items ORDER BY id')
    : sqliteDb.prepare('SELECT orderId, productId, name, price, quantity FROM order_items ORDER BY id').all();
  const promoCodes = usePg
    ? await rows('SELECT id, code, "discountPercent", active FROM promo_codes ORDER BY id')
    : sqliteDb.prepare('SELECT id, code, discountPercent, active FROM promo_codes ORDER BY id').all();

  return {
    format: 'zonestore-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    products,
    orders,
    order_items: orderItems,
    promo_codes: promoCodes,
  };
}

const orderRestoreFields = (order) => {
  const split = order.customerPhone
    ? { address: order.customerAddress, phone: order.customerPhone }
    : splitPhoneFromAddress(order.customerAddress);
  return {
    ...order,
    customerAddress: split.address,
    customerPhone: split.phone,
    deletedAt: order.deletedAt || null,
  };
};

/**
 * Replaces products, orders and promo codes with the content of a backup.
 * `data` must be normalised by validation.validateBackupPayload().
 */
export async function importAll({ products, orders, orderItems, promoCodes }) {
  const restoredOrders = orders.map(orderRestoreFields);

  if (usePg) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM order_items');
      await client.query('DELETE FROM orders');
      await client.query('DELETE FROM products');
      await client.query('DELETE FROM promo_codes');

      for (const p of products) {
        await client.query(
          `INSERT INTO products (id, name, description, category, price, "discountPercent", stock, active, image, badge, sku)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          productParams(p)
        );
      }
      for (const o of restoredOrders) {
        await client.query(
          `INSERT INTO orders (id, "customerName", "customerEmail", "customerPhone", "customerAddress", "promoCode",
            "discountAmount", total, status, "createdAt", "deletedAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            o.id,
            o.customerName,
            o.customerEmail,
            o.customerPhone,
            o.customerAddress,
            o.promoCode,
            o.discountAmount,
            o.total,
            o.status,
            o.createdAt,
            o.deletedAt,
          ]
        );
      }
      for (const item of orderItems) {
        await client.query(
          'INSERT INTO order_items ("orderId", "productId", name, price, quantity) VALUES ($1,$2,$3,$4,$5)',
          [item.orderId, item.productId, item.name, item.price, item.quantity]
        );
      }
      for (const promo of promoCodes) {
        await client.query(
          'INSERT INTO promo_codes (id, code, "discountPercent", active) VALUES ($1,$2,$3,$4)',
          [promo.id, promo.code, promo.discountPercent, promo.active]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return;
  }

  sqliteDb.transaction(() => {
    sqliteDb.prepare('DELETE FROM order_items').run();
    sqliteDb.prepare('DELETE FROM orders').run();
    sqliteDb.prepare('DELETE FROM products').run();
    sqliteDb.prepare('DELETE FROM promo_codes').run();

    const insertProduct = sqliteDb.prepare(
      `INSERT INTO products (id, name, description, category, price, discountPercent, stock, active, image, badge, sku)
       VALUES (@id, @name, @description, @category, @price, @discountPercent, @stock, @active, @image, @badge, @sku)`
    );
    for (const p of products) insertProduct.run(p);

    const insertOrder = sqliteDb.prepare(
      `INSERT INTO orders (id, customerName, customerEmail, customerPhone, customerAddress, promoCode,
        discountAmount, total, status, createdAt, deletedAt)
       VALUES (@id, @customerName, @customerEmail, @customerPhone, @customerAddress, @promoCode,
        @discountAmount, @total, @status, @createdAt, @deletedAt)`
    );
    for (const o of restoredOrders) insertOrder.run(o);

    const insertItem = sqliteDb.prepare(
      'INSERT INTO order_items (orderId, productId, name, price, quantity) VALUES (@orderId, @productId, @name, @price, @quantity)'
    );
    for (const item of orderItems) insertItem.run(item);

    const insertPromo = sqliteDb.prepare(
      'INSERT INTO promo_codes (id, code, discountPercent, active) VALUES (@id, @code, @discountPercent, @active)'
    );
    for (const promo of promoCodes) insertPromo.run(promo);
  })();
}
