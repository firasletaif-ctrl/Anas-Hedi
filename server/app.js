import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import AdmZip from 'adm-zip';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';

import * as db from './db-adapter.js';
import { config } from './config.js';
import { DEFAULT_PRODUCT_IMAGE } from './seed-data.js';
import { HttpError, asyncHandler } from './http.js';
import {
  bearerToken,
  createSession,
  getSession,
  hashPassword,
  requireAdmin,
  revokeAdminSessions,
  revokeSession,
} from './auth.js';
import { notifyOrderCreated } from './notifications.js';
import { streamReceiptPdf } from './receipt.js';
import {
  LIMITS,
  email as validateEmail,
  normalizeOrderId,
  optionalInt,
  validateBackupPayload,
  validateNewPassword,
  validateOrderInput,
  validateOrderStatus,
  validateProductInput,
  validatePromoInput,
} from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MAX_BACKUP_ENTRY_BYTES = 100 * 1024 * 1024;
const TOO_MANY_REQUESTS = { error: 'Trop de requêtes. Veuillez réessayer dans quelques instants.' };

const limiter = ({ windowMs, limit, skipSuccessfulRequests = false }) =>
  rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: TOO_MANY_REQUESTS,
    skip: () => config.rateLimits.disabled,
  });

/** Public representation of an order: no email, no phone. */
const toPublicOrder = (order) => ({
  id: order.id,
  customerName: order.customerName,
  customerAddress: order.customerAddress,
  items: order.items,
  promoCode: order.promoCode,
  discountAmount: order.discountAmount,
  total: order.total,
  status: order.status,
  createdAt: order.createdAt,
});

const generateSku = () => `ZS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Render (and most hosts) put one reverse proxy in front of the app; this
  // is what lets the rate limiter see the real client IP.
  app.set('trust proxy', config.trustProxyHops);

  app.use(
    helmet({
      // Third-party product photos and map tiles are loaded without CORP
      // headers, so COEP would block them.
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          connectSrc: ["'self'", 'https://nominatim.openstreetmap.org'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          // Would force https:// on localhost during development.
          upgradeInsecureRequests: null,
        },
      },
    })
  );

  // Same-origin by default; CORS_ORIGIN opens the API to extra origins.
  app.use(
    cors(
      config.corsOrigins.length > 0
        ? {
            origin: (origin, callback) =>
              callback(null, !origin || config.corsOrigins.includes(origin)),
          }
        : { origin: false }
    )
  );
  app.use(express.json({ limit: '10mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  });

  const limits = config.rateLimits;
  const apiLimiter = limiter({ windowMs: 60 * 1000, limit: limits.apiMax });
  const loginLimiter = limiter({
    windowMs: 15 * 60 * 1000,
    limit: limits.loginMax,
    skipSuccessfulRequests: true,
  });
  const orderLimiter = limiter({ windowMs: 60 * 60 * 1000, limit: limits.orderMax });
  const trackLimiter = limiter({ windowMs: 60 * 1000, limit: limits.trackMax });
  const promoLimiter = limiter({ windowMs: 60 * 1000, limit: limits.promoMax });
  const backupLimiter = limiter({ windowMs: 60 * 1000, limit: limits.backupMax });

  // --- Health -------------------------------------------------------------
  app.get(
    '/api/health',
    asyncHandler(async (req, res) => {
      try {
        await db.ping();
        res.json({ status: 'ok', database: db.backend() });
      } catch {
        res.status(503).json({ status: 'error', database: db.backend() });
      }
    })
  );

  app.use('/api', apiLimiter);

  // --- Auth ---------------------------------------------------------------
  app.post(
    '/api/auth/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, LIMITS.email);
      const password = String(req.body?.password || '').slice(0, LIMITS.password);
      const admin = await db.loginAdmin(email, password);
      if (!admin) return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
      res.json({
        token: createSession(admin),
        email: admin.email,
        expiresInHours: config.sessionHours,
      });
    })
  );

  app.post('/api/auth/logout', requireAdmin, (req, res) => {
    revokeSession(req.admin.token);
    res.json({ success: true });
  });

  // --- Admins -------------------------------------------------------------
  app.get(
    '/api/admins',
    requireAdmin,
    asyncHandler(async (req, res) => {
      res.json(await db.getAdmins());
    })
  );

  app.post(
    '/api/admins',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const email = validateEmail(req.body?.email, 'Email administrateur');
      const password = validateNewPassword(req.body?.password);
      const admin = await db.createAdmin({
        id: `admin-${crypto.randomUUID()}`,
        email,
        password: await hashPassword(password),
      });
      res.status(201).json(admin);
    })
  );

  app.post(
    '/api/admins/me/password',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const currentPassword = String(req.body?.currentPassword || '').slice(0, LIMITS.password);
      const newPassword = validateNewPassword(req.body?.newPassword);
      if (!(await db.verifyAdminPassword(req.admin.adminId, currentPassword))) {
        throw new HttpError(401, 'Mot de passe actuel incorrect');
      }
      await db.setAdminPassword(req.admin.adminId, await hashPassword(newPassword));
      // Other devices are signed out; the current session stays valid.
      revokeAdminSessions(req.admin.adminId, req.admin.token);
      res.json({ success: true });
    })
  );

  app.delete(
    '/api/admins/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      if (req.params.id === req.admin.adminId) {
        throw new HttpError(400, 'Vous ne pouvez pas supprimer votre propre compte');
      }
      if (!(await db.deleteAdmin(req.params.id))) {
        throw new HttpError(404, 'Compte introuvable');
      }
      revokeAdminSessions(req.params.id);
      res.json({ success: true });
    })
  );

  // --- Products -----------------------------------------------------------
  app.get(
    '/api/products',
    asyncHandler(async (req, res) => {
      const showAll = req.query.all === '1' && getSession(bearerToken(req)) !== null;
      res.json(await db.getProducts(!showAll));
    })
  );

  app.post(
    '/api/products',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const input = validateProductInput(req.body);
      const product = await db.createProduct({
        id: `prod-${crypto.randomUUID()}`,
        ...input,
        image: input.image || DEFAULT_PRODUCT_IMAGE,
        sku: input.sku || generateSku(),
      });
      res.status(201).json(product);
    })
  );

  app.put(
    '/api/products/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const fields = validateProductInput(req.body, { partial: true });
      const updated = await db.updateProduct(req.params.id, fields);
      if (!updated) throw new HttpError(404, 'Produit introuvable');
      res.json(updated);
    })
  );

  app.delete(
    '/api/products/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      if (!(await db.deleteProduct(req.params.id))) throw new HttpError(404, 'Produit introuvable');
      res.json({ success: true });
    })
  );

  // --- Promo codes --------------------------------------------------------
  app.post(
    '/api/promos/validate',
    promoLimiter,
    asyncHandler(async (req, res) => {
      const code = String(req.body?.code || '').trim().toUpperCase().slice(0, LIMITS.promoCode);
      if (!code) throw new HttpError(400, 'Code requis');
      const promo = await db.validatePromo(code);
      if (!promo) throw new HttpError(404, 'Code promo invalide ou expiré');
      res.json({ code: promo.code, discountPercent: promo.discountPercent });
    })
  );

  app.get(
    '/api/promos',
    requireAdmin,
    asyncHandler(async (req, res) => {
      res.json(await db.getPromos());
    })
  );

  app.post(
    '/api/promos',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const { code, discountPercent } = validatePromoInput(req.body);
      const promo = await db.createPromo({
        id: `promo-${crypto.randomUUID()}`,
        code,
        discountPercent,
        active: 1,
      });
      res.status(201).json(promo);
    })
  );

  app.patch(
    '/api/promos/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const value = req.body?.active;
      if (value !== 0 && value !== 1 && value !== true && value !== false) {
        throw new HttpError(400, 'Valeur "active" invalide');
      }
      const updated = await db.togglePromo(req.params.id, value ? 1 : 0);
      if (!updated) throw new HttpError(404, 'Code introuvable');
      res.json(updated);
    })
  );

  app.delete(
    '/api/promos/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      if (!(await db.deletePromo(req.params.id))) throw new HttpError(404, 'Code introuvable');
      res.json({ success: true });
    })
  );

  // --- Orders -------------------------------------------------------------
  app.get(
    '/api/orders/track/:id',
    trackLimiter,
    asyncHandler(async (req, res) => {
      const id = normalizeOrderId(req.params.id);
      const order = id ? await db.trackOrder(id) : null;
      if (!order) throw new HttpError(404, 'Commande introuvable');
      res.json(toPublicOrder(order));
    })
  );

  app.get(
    '/api/orders/:id/receipt.pdf',
    trackLimiter,
    asyncHandler(async (req, res) => {
      const id = normalizeOrderId(req.params.id);
      const order = id ? await db.trackOrder(id) : null;
      if (!order) throw new HttpError(404, 'Commande introuvable');
      streamReceiptPdf(order, res);
    })
  );

  app.get(
    '/api/orders',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const limit = optionalInt(req.query.limit, { min: 1, max: 1000 });
      const offset = optionalInt(req.query.offset, { min: 0, max: 1_000_000, fallback: 0 });
      res.json(await db.getOrders({ limit, offset }));
    })
  );

  app.post(
    '/api/orders',
    orderLimiter,
    asyncHandler(async (req, res) => {
      const input = validateOrderInput(req.body);
      const order = await db.placeOrder(input);
      notifyOrderCreated(order);
      res.status(201).json(order);
    })
  );

  app.patch(
    '/api/orders/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const status = validateOrderStatus(req.body?.status);
      const updated = await db.updateOrderStatus(req.params.id, status);
      if (!updated) throw new HttpError(404, 'Commande introuvable');
      res.json(updated);
    })
  );

  app.delete(
    '/api/orders/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      if (!(await db.softDeleteOrder(req.params.id))) throw new HttpError(404, 'Commande introuvable');
      res.json({ success: true });
    })
  );

  app.post(
    '/api/orders/:id/restore',
    requireAdmin,
    asyncHandler(async (req, res) => {
      if (!(await db.restoreOrder(req.params.id))) throw new HttpError(404, 'Commande introuvable');
      res.json({ success: true });
    })
  );

  app.delete(
    '/api/orders/:id/permanent',
    requireAdmin,
    asyncHandler(async (req, res) => {
      if (!(await db.hardDeleteOrder(req.params.id))) throw new HttpError(404, 'Commande introuvable');
      res.json({ success: true });
    })
  );

  // --- Backup / restore ---------------------------------------------------
  app.get(
    '/api/backup/export',
    requireAdmin,
    backupLimiter,
    asyncHandler(async (req, res) => {
      const data = await db.exportAll();
      const zip = new AdmZip();
      zip.addFile('zonestore-backup.json', Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="zonestore-backup-${new Date().toISOString().slice(0, 10)}.zip"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(zip.toBuffer());
    })
  );

  app.post(
    '/api/backup/import',
    requireAdmin,
    backupLimiter,
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) throw new HttpError(400, 'Aucun fichier ZIP fourni');

      let parsed;
      try {
        const zip = new AdmZip(req.file.buffer);
        const entry = zip.getEntry('zonestore-backup.json');
        if (!entry) throw new Error('entry not found');
        if (entry.header.size > MAX_BACKUP_ENTRY_BYTES) throw new Error('entry too large');
        parsed = JSON.parse(entry.getData().toString('utf8'));
      } catch {
        throw new HttpError(
          400,
          'Le fichier ZIP ne contient pas de sauvegarde valide (zonestore-backup.json)'
        );
      }

      // Everything is validated before a single row is deleted.
      const data = validateBackupPayload(parsed);
      await db.importAll(data);
      res.json({
        success: true,
        restored: {
          products: data.products.length,
          orders: data.orders.length,
          orderItems: data.orderItems.length,
          promoCodes: data.promoCodes.length,
        },
      });
    })
  );

  app.use('/api', (req, res) => res.status(404).json({ error: 'Route introuvable' }));

  // --- Built front end (production) ---------------------------------------
  const distPath = path.join(__dirname, '..', 'dist');
  if (fs.existsSync(distPath)) {
    app.use(
      express.static(distPath, {
        index: false,
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // --- Errors -------------------------------------------------------------
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);

    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Requête trop volumineuse (max 10 Mo)' });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Corps de requête JSON invalide' });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Fichier trop volumineux (max 20 Mo)' });
    }

    console.error('Erreur non gérée:', err);
    return res.status(500).json({ error: 'Erreur interne du serveur' });
  });

  return app;
}
