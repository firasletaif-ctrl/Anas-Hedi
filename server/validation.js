import { HttpError } from './http.js';
import { KNOWN_DEFAULT_PASSWORD } from './auth.js';

export const CATEGORIES = ['airpods', 'bracelets', 'montres', 'accessoires'];
export const ORDER_STATUSES = ['En attente', 'Expédiée', 'Livrée', 'Annulée'];

export const LIMITS = {
  name: 120,
  description: 4000,
  badge: 40,
  sku: 40,
  image: 4 * 1024 * 1024, // characters of URL / data-URL / JSON array
  email: 254,
  phone: 30,
  address: 500,
  orderItems: 50,
  itemQuantity: 99,
  price: 1_000_000,
  stock: 1_000_000,
  promoCode: 40,
  password: 200,
};

export const MIN_PASSWORD_LENGTH = 8;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9][0-9 ().-]{5,24}$/;
const IMAGE_URL_RE = /^(https?:\/\/|data:image\/[a-z0-9.+-]+;base64,|\/)/i;
const PROMO_CODE_RE = /^[A-Z0-9_-]+$/;
const ORDER_ID_RE = /^ORD-[A-Z0-9]{4,20}$/;
// Everything except tab / line feed / carriage return.
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function text(value, label, { max = 500, required = true } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${label} est obligatoire`);
    return '';
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new HttpError(400, `${label} est invalide`);
  }
  const out = String(value).trim();
  if (required && !out) throw new HttpError(400, `${label} est obligatoire`);
  if (out.length > max) {
    throw new HttpError(400, `${label} est trop long (max ${max} caractères)`);
  }
  if (CONTROL_CHARS_RE.test(out)) {
    throw new HttpError(400, `${label} contient des caractères non autorisés`);
  }
  return out;
}

export function email(value, label = 'Email') {
  const out = text(value, label, { max: LIMITS.email }).toLowerCase();
  if (!EMAIL_RE.test(out)) throw new HttpError(400, `${label} invalide`);
  return out;
}

export function phone(value, label = 'Téléphone') {
  const out = text(value, label, { max: LIMITS.phone });
  const digits = out.replace(/\D/g, '');
  if (!PHONE_RE.test(out) || digits.length < 6 || digits.length > 15) {
    throw new HttpError(400, `${label} invalide`);
  }
  return out;
}

export function finiteNumber(value, label, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const raw = typeof value === 'string' ? value.trim() : value;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean' || !Number.isFinite(n)) {
    throw new HttpError(400, `${label} doit être un nombre valide`);
  }
  if (integer && !Number.isInteger(n)) {
    throw new HttpError(400, `${label} doit être un nombre entier`);
  }
  if (n < min || n > max) {
    throw new HttpError(400, `${label} doit être compris entre ${min} et ${max}`);
  }
  return n;
}

function toFlag(value, label, fallback) {
  if (value === undefined || value === null) return fallback;
  if (value === 1 || value === 0) return value;
  if (value === true || value === false) return value ? 1 : 0;
  if (value === '1' || value === '0') return Number(value);
  throw new HttpError(400, `${label} est invalide`);
}

function parseImageList(value) {
  if (!value.startsWith('[')) return [value];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    return parsed.every((item) => typeof item === 'string' && item.length > 0) ? parsed : null;
  } catch {
    return null;
  }
}

/** Accepts a URL, a data-URL, or a JSON array of those (multi-image products). */
export function productImage(value) {
  const out = text(value, 'Image', { max: LIMITS.image, required: false });
  if (!out) return '';
  const urls = parseImageList(out);
  if (!urls || urls.length === 0 || urls.some((url) => !IMAGE_URL_RE.test(url))) {
    throw new HttpError(400, 'Image invalide');
  }
  return out;
}

export function validateProductInput(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Données produit invalides');
  }
  const has = (key) => body[key] !== undefined;
  const out = {};

  if (!partial || has('name')) out.name = text(body.name, 'Nom', { max: LIMITS.name });

  if (!partial || has('category')) {
    const category = text(body.category, 'Catégorie', { max: 40 });
    if (!CATEGORIES.includes(category)) throw new HttpError(400, 'Catégorie invalide');
    out.category = category;
  }

  if (!partial || has('price')) {
    out.price = finiteNumber(body.price, 'Prix', { min: 0, max: LIMITS.price });
  }
  if (!partial || has('discountPercent')) {
    out.discountPercent = finiteNumber(body.discountPercent ?? 0, 'Réduction', { min: 0, max: 99 });
  }
  if (!partial || has('stock')) {
    out.stock = finiteNumber(body.stock, 'Stock', { min: 0, max: LIMITS.stock, integer: true });
  }
  if (!partial || has('active')) out.active = toFlag(body.active, 'Visibilité', 1);
  if (!partial || has('description')) {
    out.description = text(body.description, 'Description', { max: LIMITS.description, required: false });
  }
  if (!partial || has('image')) out.image = productImage(body.image);
  if (!partial || has('badge')) out.badge = text(body.badge, 'Badge', { max: LIMITS.badge, required: false });
  if (!partial || has('sku')) out.sku = text(body.sku, 'SKU', { max: LIMITS.sku, required: false });

  if (partial && Object.keys(out).length === 0) {
    throw new HttpError(400, 'Aucun champ valide à mettre à jour');
  }
  return out;
}

export function validateOrderInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Informations de commande incomplètes');
  }
  const customerName = text(body.customerName, 'Nom', { max: LIMITS.name });
  const customerEmail = email(body.customerEmail, 'Email');
  const customerPhone = phone(body.customerPhone, 'Téléphone');
  const customerAddress = text(body.customerAddress, 'Adresse', { max: LIMITS.address });

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new HttpError(400, 'Votre panier est vide');
  }
  if (body.items.length > LIMITS.orderItems) {
    throw new HttpError(400, `Trop d'articles dans la commande (max ${LIMITS.orderItems})`);
  }

  const items = body.items.map((item, index) => {
    const label = `Article #${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, `${label} invalide`);
    }
    return {
      productId: text(item.productId, label, { max: 80 }),
      quantity: finiteNumber(item.quantity, `Quantité (${label})`, {
        min: 1,
        max: LIMITS.itemQuantity,
        integer: true,
      }),
    };
  });

  const promoCode = text(body.promoCode, 'Code promo', {
    max: LIMITS.promoCode,
    required: false,
  }).toUpperCase();

  return { customerName, customerEmail, customerPhone, customerAddress, items, promoCode };
}

export function validatePromoInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Données promo invalides');
  }
  const code = text(body.code, 'Code', { max: LIMITS.promoCode }).toUpperCase();
  if (!PROMO_CODE_RE.test(code)) {
    throw new HttpError(400, 'Le code ne peut contenir que des lettres, chiffres, tirets et underscores');
  }
  const discountPercent = finiteNumber(body.discountPercent, 'Pourcentage', {
    min: 1,
    max: 99,
    integer: true,
  });
  return { code, discountPercent };
}

export function validateOrderStatus(value) {
  const status = text(value, 'Statut', { max: 40 });
  if (!ORDER_STATUSES.includes(status)) throw new HttpError(400, 'Statut de commande invalide');
  return status;
}

/** Normalises a public order reference, or null when it cannot be valid. */
export function normalizeOrderId(value) {
  const id = String(value || '').trim().toUpperCase();
  return ORDER_ID_RE.test(id) ? id : null;
}

export function validateNewPassword(value) {
  if (typeof value !== 'string' || value.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`);
  }
  if (value.length > LIMITS.password) throw new HttpError(400, 'Mot de passe trop long');
  if (value === KNOWN_DEFAULT_PASSWORD) {
    throw new HttpError(400, 'Ce mot de passe a été publié dans le dépôt Git : choisissez-en un autre');
  }
  return value;
}

export function optionalInt(value, { min, max, fallback = null }) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `Paramètre invalide (attendu : entier entre ${min} et ${max})`);
  }
  return n;
}

// ---------------------------------------------------------------------------
// Backup files
// ---------------------------------------------------------------------------

const optionalText = (value, label, max) =>
  value === undefined || value === null ? '' : text(value, label, { max, required: false });

const optionalRef = (value, label, max) =>
  value === undefined || value === null ? null : text(value, label, { max, required: false });

/**
 * Validates and normalises a backup payload before anything is deleted.
 * Returns clean copies of the four sections.
 */
export function validateBackupPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Sauvegarde invalide');
  }
  // A file without these two sections is not a ZoneStore backup: refusing it
  // avoids wiping the database on a wrong or truncated file.
  for (const key of ['products', 'orders']) {
    if (!Array.isArray(parsed[key])) {
      throw new HttpError(400, `Sauvegarde invalide : "${key}" doit être une liste`);
    }
  }
  for (const key of ['order_items', 'promo_codes']) {
    if (parsed[key] !== undefined && !Array.isArray(parsed[key])) {
      throw new HttpError(400, `Sauvegarde invalide : "${key}" doit être une liste`);
    }
  }

  const products = (parsed.products || []).map((p, i) => {
    const label = `Produit #${i + 1}`;
    if (!p || typeof p !== 'object') throw new HttpError(400, `${label} invalide`);
    return {
      id: text(p.id, `${label} (id)`, { max: 80 }),
      name: text(p.name, `${label} (nom)`, { max: LIMITS.name }),
      description: optionalText(p.description, `${label} (description)`, LIMITS.description),
      category: text(p.category, `${label} (catégorie)`, { max: 40 }),
      price: finiteNumber(p.price, `${label} (prix)`, { min: 0, max: LIMITS.price }),
      discountPercent: finiteNumber(p.discountPercent ?? 0, `${label} (réduction)`, { min: 0, max: 99 }),
      stock: finiteNumber(p.stock, `${label} (stock)`, { min: 0, max: LIMITS.stock, integer: true }),
      active: toFlag(p.active, `${label} (visibilité)`, 1),
      image: optionalText(p.image, `${label} (image)`, LIMITS.image),
      badge: optionalText(p.badge, `${label} (badge)`, LIMITS.badge),
      sku: optionalText(p.sku, `${label} (sku)`, LIMITS.sku),
    };
  });

  const orders = (parsed.orders || []).map((o, i) => {
    const label = `Commande #${i + 1}`;
    if (!o || typeof o !== 'object') throw new HttpError(400, `${label} invalide`);
    return {
      id: text(o.id, `${label} (id)`, { max: 40 }),
      customerName: text(o.customerName, `${label} (nom)`, { max: LIMITS.name }),
      customerEmail: text(o.customerEmail, `${label} (email)`, { max: LIMITS.email }),
      customerPhone: optionalRef(o.customerPhone, `${label} (téléphone)`, LIMITS.phone),
      customerAddress: text(o.customerAddress, `${label} (adresse)`, { max: LIMITS.address }),
      promoCode: optionalText(o.promoCode, `${label} (code promo)`, LIMITS.promoCode),
      discountAmount: finiteNumber(o.discountAmount ?? 0, `${label} (remise)`, { min: 0, max: LIMITS.price }),
      total: finiteNumber(o.total, `${label} (total)`, { min: 0, max: LIMITS.price * LIMITS.orderItems }),
      status: text(o.status ?? 'En attente', `${label} (statut)`, { max: 40 }),
      createdAt: text(o.createdAt, `${label} (date)`, { max: 40 }),
      deletedAt: optionalRef(o.deletedAt, `${label} (suppression)`, 40),
    };
  });

  const orderItems = (parsed.order_items || []).map((item, i) => {
    const label = `Ligne de commande #${i + 1}`;
    if (!item || typeof item !== 'object') throw new HttpError(400, `${label} invalide`);
    return {
      orderId: text(item.orderId, `${label} (commande)`, { max: 40 }),
      productId: text(item.productId, `${label} (produit)`, { max: 80 }),
      name: text(item.name, `${label} (nom)`, { max: LIMITS.name }),
      price: finiteNumber(item.price, `${label} (prix)`, { min: 0, max: LIMITS.price }),
      quantity: finiteNumber(item.quantity, `${label} (quantité)`, {
        min: 1,
        max: LIMITS.itemQuantity,
        integer: true,
      }),
    };
  });

  const promoCodes = (parsed.promo_codes || []).map((promo, i) => {
    const label = `Code promo #${i + 1}`;
    if (!promo || typeof promo !== 'object') throw new HttpError(400, `${label} invalide`);
    return {
      id: text(promo.id, `${label} (id)`, { max: 80 }),
      code: text(promo.code, `${label} (code)`, { max: LIMITS.promoCode }),
      discountPercent: finiteNumber(promo.discountPercent, `${label} (pourcentage)`, { min: 1, max: 99 }),
      active: toFlag(promo.active, `${label} (actif)`, 1),
    };
  });

  return { products, orders, orderItems, promoCodes };
}
