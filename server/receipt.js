import PDFDocument from 'pdfkit';

import { site } from './config.js';

const money = (value) => `${Number(value || 0).toFixed(2)} ${site.currency}`;

/**
 * Streams the official receipt of an order as a PDF.
 * The customer's email is never printed: the document is reachable with the
 * order reference alone.
 */
export function streamReceiptPdf(order, res) {
  const doc = new PDFDocument({ margin: 36, size: 'A4' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="Recu-${order.id}.pdf"`);
  res.setHeader('Cache-Control', 'no-store');
  doc.pipe(res);

  // Dark Pro Header Banner
  doc.rect(0, 0, doc.page.width, 82).fill('#0A0A0A');
  doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold').text(site.brand.toUpperCase(), 36, 24);
  doc.fontSize(9).font('Helvetica').fillColor('#A1A1AA').text('REÇU OFFICIEL / FACTURE', 36, 49);
  doc
    .fillColor('#FFFFFF')
    .fontSize(12)
    .font('Helvetica-Bold')
    .text(order.id, 36, 26, { align: 'right', width: doc.page.width - 72 });
  doc
    .fontSize(8.5)
    .font('Helvetica')
    .fillColor('#A1A1AA')
    .text(new Date(order.createdAt).toLocaleString('fr-FR'), 36, 44, {
      align: 'right',
      width: doc.page.width - 72,
    });

  // Client Info Box
  doc.fillColor('#0A0A0A');
  const infoY = 102;
  const infoHeight = order.customerPhone ? 66 : 54;
  doc.roundedRect(36, infoY, doc.page.width - 72, infoHeight, 6).fillAndStroke('#F9FAFB', '#E5E7EB');
  doc.fillColor('#6B7280').fontSize(8).font('Helvetica-Bold').text('CLIENT', 48, infoY + 10);
  doc.fillColor('#111827').fontSize(10).font('Helvetica-Bold').text(order.customerName, 48, infoY + 21);
  doc
    .fillColor('#4B5563')
    .fontSize(8.5)
    .font('Helvetica')
    .text(order.customerAddress, 48, infoY + 35, { width: doc.page.width - 96, ellipsis: true });
  if (order.customerPhone) {
    doc.text(`Tél : ${order.customerPhone}`, 48, infoY + 48, { width: doc.page.width - 96, ellipsis: true });
  }

  // Table Header
  let y = infoY + infoHeight + 20;
  doc.rect(36, y, doc.page.width - 72, 22).fill('#F3F4F6');
  doc.fillColor('#374151').fontSize(8).font('Helvetica-Bold');
  doc.text('ARTICLE', 44, y + 7);
  doc.text('QTÉ', 235, y + 7, { width: 35, align: 'center' });
  doc.text('TOTAL', 280, y + 7, { width: doc.page.width - 324, align: 'right' });

  y += 28;
  for (const item of order.items || []) {
    doc.fillColor('#111827').fontSize(9.5).font('Helvetica').text(item.name, 44, y, { width: 185 });
    doc.text(String(item.quantity), 235, y, { width: 35, align: 'center' });
    doc
      .font('Helvetica-Bold')
      .text(money(item.price * item.quantity), 280, y, { width: doc.page.width - 324, align: 'right' });
    y += 20;
    doc.moveTo(36, y - 4).lineTo(doc.page.width - 36, y - 4).stroke('#F3F4F6');
  }

  if (order.promoCode) {
    y += 4;
    doc.fillColor('#16A34A').fontSize(9).font('Helvetica').text(`Code promo (${order.promoCode})`, 44, y);
    doc
      .font('Helvetica-Bold')
      .text(`-${money(order.discountAmount)}`, 280, y, { width: doc.page.width - 324, align: 'right' });
    y += 18;
  }

  // Total Box
  y += 8;
  doc.roundedRect(36, y, doc.page.width - 72, 34, 6).fill('#0A0A0A');
  doc.fillColor('#FFFFFF').fontSize(10).font('Helvetica-Bold').text('TOTAL PAYÉ', 48, y + 11);
  doc.fontSize(13).text(money(order.total), 200, y + 9, { width: doc.page.width - 248, align: 'right' });

  // Official Stamp (Tampon) at bottom right
  const stampX = doc.page.width - 105;
  const stampY = Math.min(y + 95, doc.page.height - 75);
  doc.save();
  doc.rotate(-12, { origin: [stampX, stampY] });
  doc.circle(stampX, stampY, 36).lineWidth(2).stroke('#16A34A');
  doc.circle(stampX, stampY, 31).lineWidth(0.8).stroke('#16A34A');
  doc
    .fillColor('#16A34A')
    .fontSize(7)
    .font('Helvetica-Bold')
    .text(site.brand.toUpperCase(), stampX - 30, stampY - 14, { width: 60, align: 'center' });
  doc.fontSize(8.5).text('CERTIFIÉ', stampX - 30, stampY - 3, { width: 60, align: 'center' });
  doc.fontSize(6.5).font('Helvetica').text(site.phone, stampX - 30, stampY + 9, { width: 60, align: 'center' });
  doc.restore();

  // Footer
  doc
    .fillColor('#6B7280')
    .fontSize(8)
    .font('Helvetica')
    .text(`Merci pour votre confiance · Contact : ${site.phone}`, 36, doc.page.height - 38, {
      align: 'center',
      width: doc.page.width - 72,
    });
  doc.end();
}
