// Local SQLite storage. Only imported when DATABASE_URL is not set, so a
// production (PostgreSQL) deployment never creates or seeds a local file.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { config } from './config.js';
import { INITIAL_PRODUCTS, INITIAL_PROMO } from './seed-data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = config.sqlitePath || path.join(__dirname, 'database.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT NOT NULL,
    price REAL NOT NULL,
    discountPercent REAL NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    image TEXT DEFAULT '',
    badge TEXT DEFAULT '',
    sku TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customerName TEXT NOT NULL,
    customerEmail TEXT NOT NULL,
    customerPhone TEXT DEFAULT '',
    customerAddress TEXT NOT NULL,
    promoCode TEXT DEFAULT '',
    discountAmount REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'En attente',
    createdAt TEXT NOT NULL,
    deletedAt TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    orderId TEXT NOT NULL,
    productId TEXT NOT NULL,
    name TEXT NOT NULL,
    price REAL NOT NULL,
    quantity INTEGER NOT NULL,
    FOREIGN KEY (orderId) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS promo_codes (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    discountPercent REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS admins (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (orderId);
  CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (createdAt DESC);
  CREATE INDEX IF NOT EXISTS idx_orders_deleted_at ON orders (deletedAt);
  CREATE INDEX IF NOT EXISTS idx_products_active ON products (active);
`);

// Columns added after the first release, for databases that already exist.
const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all();
const orderColumns = new Set(columns('orders').map((column) => column.name));
if (!orderColumns.has('deletedAt')) {
  db.exec('ALTER TABLE orders ADD COLUMN deletedAt TEXT DEFAULT NULL');
}
if (!orderColumns.has('customerPhone')) {
  db.exec('ALTER TABLE orders ADD COLUMN customerPhone TEXT');
}

// Seed the catalogue and the welcome promo code on a brand-new database.
if (db.prepare('SELECT COUNT(*) AS count FROM products').get().count === 0) {
  const insert = db.prepare(`
    INSERT INTO products (id, name, description, category, price, discountPercent, stock, active, image, badge, sku)
    VALUES (@id, @name, @description, @category, @price, @discountPercent, @stock, @active, @image, @badge, @sku)
  `);
  db.transaction((items) => {
    for (const item of items) insert.run(item);
  })(INITIAL_PRODUCTS);
}

if (db.prepare('SELECT COUNT(*) AS count FROM promo_codes').get().count === 0) {
  db.prepare(
    'INSERT INTO promo_codes (id, code, discountPercent, active) VALUES (@id, @code, @discountPercent, @active)'
  ).run(INITIAL_PROMO);
}

export default db;
