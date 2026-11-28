import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import multer from 'multer';
import nodemailer from 'nodemailer';
import PDFDocument from 'pdfkit';
import * as db from './db-adapter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@zonestore.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ZoneStore2026!';
const activeTokens = new Set();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.use(cors());
app.use(express.json({ limit: '10mb' }));

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token || !activeTokens.has(token)) {
    return res.status(401).json({ error: 'Accès non autorisé' });
  }
  next();
}

// Auth
app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const adminRow = await db.loginAdmin(email, password);
  const envMatch = email === ADMIN_EMAIL.toLowerCase() && password === ADMIN_PASSWORD;
  if (adminRow || envMatch) {
    const token = crypto.randomBytes(24).toString('hex');
    activeTokens.add(token);
    return res.json({ token, email });
  }
  return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
});

app.get('/api/admins', requireAdmin, async (req, res) => {
  res.json(await db.getAdmins());
});

app.post('/api/admins', requireAdmin, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password || password.length < 4) {
    return res.status(400).json({ error: 'Email et mot de passe (min 4 caractères) requis' });
  }
  try {
    res.status(201).json(await db.createAdmin({ id: `admin-${Date.now()}`, email, password }));
  } catch {
    res.status(400).json({ error: 'Cet email administrateur existe déjà' });
  }
});

app.delete('/api/admins/:id', requireAdmin, async (req, res) => {
  try {
    await db.deleteAdmin(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/logout', requireAdmin, (req, res) => {
  activeTokens.delete((req.headers.authorization || '').slice(7));
  res.json({ success: true });
});

// Products
app.get('/api/products', async (req, res) => {
  const showAll = req.query.all === '1';
  let onlyActive = true;
  if (showAll) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (token && activeTokens.has(token)) onlyActive = false;
  }
  res.json(await db.getProducts(onlyActive));
});

app.post('/api/products', requireAdmin, async (req, res) => {
  const { name, description, category, price, discountPercent, stock, active, image, badge, sku } = req.body;
  if (!name || price === undefined || stock === undefined || !category) {
    return res.status(400).json({ error: 'Champs obligatoires manquants' });
  }
  const newProduct = {
    id: `prod-${Date.now()}`,
    name: String(name).trim(),
    description: String(description || '').trim(),
    category: ['airpods', 'bracelets', 'montres', 'accessoires'].includes(category) ? category : 'airpods',
    price: Number(price),
    discountPercent: Math.min(99, Math.max(0, Number(discountPercent) || 0)),
    stock: Math.max(0, parseInt(stock, 10) || 0),
    active: active === undefined ? 1 : active ? 1 : 0,
    image: image || 'https://images.unsplash.com/photo-1600294037681-c80b4cb5b434?auto=format&fit=crop&w=900&q=80',
    badge: String(badge || '').trim(),
    sku: String(sku || `ZS-${Date.now().toString().slice(-4)}`).trim(),
  };
  res.status(201).json(await db.createProduct(newProduct));
});

app.put('/api/products/:id', requireAdmin, async (req, res) => {
  const updated = await db.updateProduct(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Produit introuvable' });
  res.json(updated);
});

app.delete('/api/products/:id', requireAdmin, async (req, res) => {
  const ok = await db.deleteProduct(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Produit introuvable' });
  res.json({ success: true });
});

// Promos
app.post('/api/promos/validate', async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!code) return res.status(400).json({ error: 'Code requis' });
  const promo = await db.validatePromo(code);
  if (!promo) return res.status(404).json({ error: 'Code promo invalide ou expiré' });
  res.json({ code: promo.code, discountPercent: promo.discountPercent });
});

app.get('/api/promos', requireAdmin, async (req, res) => {
  res.json(await db.getPromos());
});

app.post('/api/promos', requireAdmin, async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const discountPercent = Math.min(99, Math.max(1, Number(req.body?.discountPercent) || 0));
  if (!code || discountPercent <= 0) return res.status(400).json({ error: 'Code et pourcentage requis' });
  try {
    res.status(201).json(await db.createPromo({ id: `promo-${Date.now()}`, code, discountPercent, active: 1 }));
  } catch {
    res.status(400).json({ error: 'Ce code promo existe déjà' });
  }
});

app.patch('/api/promos/:id', requireAdmin, async (req, res) => {
  const updated = await db.togglePromo(req.params.id, req.body.active ? 1 : 0);
  if (!updated) return res.status(404).json({ error: 'Code introuvable' });
  res.json(updated);
});

app.delete('/api/promos/:id', requireAdmin, async (req, res) => {
  await db.deletePromo(req.params.id);
  res.json({ success: true });
});

// Orders
app.get('/api/orders/track/:id', async (req, res) => {
  const order = await db.trackOrder(String(req.params.id || '').trim().toUpperCase());
  if (!order) return res.status(404).json({ error: 'Commande introuvable' });
  res.json(order);
});

app.get('/api/orders/:id/receipt.pdf', async (req, res) => {
  const order = await db.trackOrder(String(req.params.id || '').trim().toUpperCase());
  if (!order) return res.status(404).send('Commande introuvable');

  const doc = new PDFDocument({ margin: 36, size: 'A5' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Recu-${order.id}.pdf"`);
  doc.pipe(res);

  // Dark Pro Header Banner
  doc.rect(0, 0, doc.page.width, 82).fill('#0A0A0A');
  doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold').text('ZONESTORE', 36, 24);
  doc.fontSize(9).font('Helvetica').fillColor('#A1A1AA').text('REÇU OFFICIEL / FACTURE', 36, 49);
  doc.fillColor('#FFFFFF').fontSize(12).font('Helvetica-Bold').text(order.id, 36, 26, { align: 'right', width: doc.page.width - 72 });
  doc.fontSize(8.5).font('Helvetica').fillColor('#A1A1AA').text(new Date(order.createdAt).toLocaleString('fr-FR'), 36, 44, { align: 'right', width: doc.page.width - 72 });

  // Client Info Box
  doc.fillColor('#0A0A0A');
  const infoY = 102;
  doc.roundedRect(36, infoY, doc.page.width - 72, 54, 6).fillAndStroke('#F9FAFB', '#E5E7EB');
  doc.fillColor('#6B7280').fontSize(8).font('Helvetica-Bold').text('CLIENT', 48, infoY + 10);
  doc.fillColor('#111827').fontSize(10).font('Helvetica-Bold').text(order.customerName, 48, infoY + 21);
  doc.fillColor('#4B5563').fontSize(8.5).font('Helvetica').text(order.customerAddress, 48, infoY + 35, { width: doc.page.width - 96, ellipsis: true });

  // Table Header
  let y = 176;
  doc.rect(36, y, doc.page.width - 72, 22).fill('#F3F4F6');
  doc.fillColor('#374151').fontSize(8).font('Helvetica-Bold');
  doc.text('ARTICLE', 44, y + 7);
  doc.text('QTÉ', 235, y + 7, { width: 35, align: 'center' });
  doc.text('TOTAL', 280, y + 7, { width: doc.page.width - 324, align: 'right' });

  y += 28;
  for (const item of order.items) {
    doc.fillColor('#111827').fontSize(9.5).font('Helvetica').text(item.name, 44, y, { width: 185 });
    doc.text(String(item.quantity), 235, y, { width: 35, align: 'center' });
    doc.font('Helvetica-Bold').text(`${(item.price * item.quantity).toFixed(2)} DT`, 280, y, { width: doc.page.width - 324, align: 'right' });
    y += 20;
    doc.moveTo(36, y - 4).lineTo(doc.page.width - 36, y - 4).stroke('#F3F4F6');
  }

  if (order.promoCode) {
    y += 4;
    doc.fillColor('#16A34A').fontSize(9).font('Helvetica').text(`Code promo (${order.promoCode})`, 44, y);
    doc.font('Helvetica-Bold').text(`-${Number(order.discountAmount || 0).toFixed(2)} DT`, 280, y, { width: doc.page.width - 324, align: 'right' });
    y += 18;
  }

  // Total Box
  y += 8;
  doc.roundedRect(36, y, doc.page.width - 72, 34, 6).fill('#0A0A0A');
  doc.fillColor('#FFFFFF').fontSize(10).font('Helvetica-Bold').text('TOTAL PAYÉ', 48, y + 11);
  doc.fontSize(13).text(`${order.total.toFixed(2)} DT`, 200, y + 9, { width: doc.page.width - 248, align: 'right' });

  // Official Stamp (Tampon) at bottom right
  const stampX = doc.page.width - 105;
  const stampY = Math.min(y + 95, doc.page.height - 75);
  doc.save();
  doc.rotate(-12, { origin: [stampX, stampY] });
  doc.circle(stampX, stampY, 36).lineWidth(2).stroke('#16A34A');
  doc.circle(stampX, stampY, 31).lineWidth(0.8).stroke('#16A34A');
  doc.fillColor('#16A34A').fontSize(7).font('Helvetica-Bold').text('ZONESTORE', stampX - 30, stampY - 14, { width: 60, align: 'center' });
  doc.fontSize(8.5).text('CERTIFIÉ', stampX - 30, stampY - 3, { width: 60, align: 'center' });
  doc.fontSize(6.5).font('Helvetica').text('29 423 740', stampX - 30, stampY + 9, { width: 60, align: 'center' });
  doc.restore();

  // Footer
  doc.fillColor('#6B7280').fontSize(8).font('Helvetica').text('Merci pour votre confiance · Contact : 29 423 740', 36, doc.page.height - 38, { align: 'center', width: doc.page.width - 72 });
  doc.end();
});

app.get('/api/orders', requireAdmin, async (req, res) => {
  res.json(await db.getOrders());
});

async function sendOrderConfirmationEmail(order) {
  const itemsHtml = order.items
    .map((i) => `<li>${i.quantity}x ${i.name} — ${(i.price * i.quantity).toFixed(2)} DT</li>`)
    .join('');
  const htmlContent = `
    <div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #eee;border-radius:12px;">
      <h2 style="margin:0 0 8px;">Merci pour votre commande, ${order.customerName} !</h2>
      <p style="color:#666;font-size:14px;">Numéro de commande : <strong>${order.id}</strong></p>
      <ul style="padding-left:18px;font-size:14px;">${itemsHtml}</ul>
      <p style="font-size:16px;font-weight:bold;margin-top:16px;">Total : ${order.total.toFixed(2)} DT</p>
      <p style="color:#666;font-size:13px;">Adresse : ${order.customerAddress}</p>
    </div>
  `;

  if (process.env.RESEND_API_KEY) {
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.RESEND_FROM || 'ZoneStore <onboarding@resend.dev>',
          to: [order.customerEmail],
          subject: `Confirmation de votre commande ${order.id} — ZoneStore`,
          html: htmlContent,
        }),
      });
      return;
    } catch (err) {
      console.error('Erreur Resend:', err.message);
    }
  }

  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpUser || !smtpPass) return;
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 587,
      secure: false,
      auth: { user: smtpUser, pass: smtpPass },
    });
    await transporter.sendMail({
      from: `"ZoneStore" <${smtpUser}>`,
      to: order.customerEmail,
      subject: `Confirmation de votre commande ${order.id} — ZoneStore`,
      html: htmlContent,
    });
  } catch (err) {
    console.error('Erreur envoi email:', err.message);
  }
}

async function sendOrderWhatsApp(order) {
  const rawPhone = order.customerAddress?.match(/Tél:\s*([0-9+\s-]+)/)?.[1] || '';
  let phone = rawPhone.replace(/[^0-9]/g, '');
  if (!phone) return;
  if (phone.length === 8) phone = `216${phone}`; // Tunisia default country code

  const itemsText = order.items
    .map((i) => `• ${i.quantity}x ${i.name} — ${(i.price * i.quantity).toFixed(2)} DT`)
    .join('\n');

  const baseUrl = process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || '';
  const pdfUrl = baseUrl ? `${baseUrl}/api/orders/${order.id}/receipt.pdf` : '';

  const message =
    `Merci pour votre achat chez *ZoneStore*, ${order.customerName} !\n\n` +
    `*Reçu de commande : ${order.id}*\n` +
    `${itemsText}\n` +
    (order.promoCode ? `Promo (${order.promoCode}) : -${Number(order.discountAmount || 0).toFixed(2)} DT\n` : '') +
    `\n*Total : ${order.total.toFixed(2)} DT*\n` +
    `Livraison : ${order.customerAddress}\n\n` +
    (pdfUrl ? `Votre reçu PDF : ${pdfUrl}\n` : '') +
    `Besoin d'aide ? Contactez-nous au *29 423 740*.`;

  const kapsoKey = process.env.KAPSO_API_KEY;
  const waToken = process.env.WHATSAPP_TOKEN;
  const phoneNumberId = process.env.KAPSO_PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!phoneNumberId || (!kapsoKey && !waToken)) return;

  const url = kapsoKey
    ? `https://api.kapso.ai/meta/whatsapp/v21.0/${phoneNumberId}/messages`
    : `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;

  const headers = {
    'Content-Type': 'application/json',
    ...(kapsoKey ? { 'X-API-Key': kapsoKey } : { Authorization: `Bearer ${waToken}` }),
  };

  try {
    await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone,
        type: 'text',
        text: { body: message },
      }),
    });

    if (pdfUrl) {
      await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'document',
          document: {
            link: pdfUrl,
            filename: `Recu-${order.id}.pdf`,
            caption: `Reçu ZoneStore — ${order.id}`,
          },
        }),
      });
    }
  } catch (err) {
    console.error('Erreur envoi WhatsApp:', err.message);
  }
}

app.post('/api/orders', async (req, res) => {
  const { customerName, customerEmail, customerAddress, items, promoCode } = req.body;
  if (!customerName || !customerEmail || !customerAddress || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Informations de commande incomplètes' });
  }
  try {
    const createdOrder = await db.placeOrder({ customerName, customerEmail, customerAddress, items, promoCode });
    sendOrderConfirmationEmail(createdOrder);
    sendOrderWhatsApp(createdOrder);
    res.status(201).json(createdOrder);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/orders/:id', requireAdmin, async (req, res) => {
  const updated = await db.updateOrderStatus(req.params.id, req.body.status);
  if (!updated) return res.status(404).json({ error: 'Commande introuvable' });
  res.json(updated);
});

app.delete('/api/orders/:id', requireAdmin, async (req, res) => {
  await db.softDeleteOrder(req.params.id);
  res.json({ success: true });
});

app.post('/api/orders/:id/restore', requireAdmin, async (req, res) => {
  await db.restoreOrder(req.params.id);
  res.json({ success: true });
});

app.delete('/api/orders/:id/permanent', requireAdmin, async (req, res) => {
  await db.hardDeleteOrder(req.params.id);
  res.json({ success: true });
});

// Backup Export/Import ZIP
app.get('/api/backup/export', requireAdmin, async (req, res) => {
  const data = await db.exportAll();
  const zip = new AdmZip();
  zip.addFile('zonestore-backup.json', Buffer.from(JSON.stringify(data, null, 2), 'utf-8'));
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="zonestore-backup-${new Date().toISOString().slice(0, 10)}.zip"`);
  res.send(zip.toBuffer());
});

app.post('/api/backup/import', requireAdmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier ZIP fourni' });
  try {
    const zip = new AdmZip(req.file.buffer);
    const entry = zip.getEntry('zonestore-backup.json');
    if (!entry) return res.status(400).json({ error: 'Le fichier ZIP ne contient pas zonestore-backup.json' });
    await db.importAll(JSON.parse(entry.getData().toString('utf-8')));
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: 'Erreur lors de l’import ZIP: ' + err.message });
  }
});

// Serve built frontend in production (Render)
const distPath = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

db.initDb()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`ZoneStore server running (${process.env.DATABASE_URL ? 'PostgreSQL' : 'SQLite'}) on http://0.0.0.0:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
