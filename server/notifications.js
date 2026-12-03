import nodemailer from 'nodemailer';

import { config, site } from './config.js';
import { escapeHtml } from '../shared/escape-html.js';

const money = (value) => `${Number(value || 0).toFixed(2)} ${site.currency}`;

function confirmationHtml(order) {
  const items = (order.items || [])
    .map(
      (item) =>
        `<li>${item.quantity}x ${escapeHtml(item.name)} — ${money(item.price * item.quantity)}</li>`
    )
    .join('');
  const promo = order.promoCode
    ? `<p style="color:#16a34a;font-size:14px;">Code promo (${escapeHtml(order.promoCode)}) : -${money(order.discountAmount)}</p>`
    : '';
  const phone = order.customerPhone
    ? `<p style="color:#666;font-size:13px;">Téléphone : ${escapeHtml(order.customerPhone)}</p>`
    : '';

  return `
    <div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #eee;border-radius:12px;">
      <h2 style="margin:0 0 8px;">Merci pour votre commande, ${escapeHtml(order.customerName)} !</h2>
      <p style="color:#666;font-size:14px;">Numéro de commande : <strong>${escapeHtml(order.id)}</strong></p>
      <ul style="padding-left:18px;font-size:14px;">${items}</ul>
      ${promo}
      <p style="font-size:16px;font-weight:bold;margin-top:16px;">Total : ${money(order.total)}</p>
      <p style="color:#666;font-size:13px;">Adresse : ${escapeHtml(order.customerAddress)}</p>
      ${phone}
    </div>
  `;
}

export async function sendOrderConfirmationEmail(order) {
  const subject = `Confirmation de votre commande ${order.id} — ${site.brand}`;
  const html = confirmationHtml(order);
  const { resendApiKey, resendFrom, smtpHost, smtpPort, smtpUser, smtpPass } = config.notifications;

  if (resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: resendFrom, to: [order.customerEmail], subject, html }),
      });
      if (!response.ok) {
        console.error('Erreur Resend:', response.status, await response.text());
      }
    } catch (err) {
      console.error('Erreur Resend:', err.message);
    }
    return;
  }

  if (!smtpUser || !smtpPass) return;
  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: { user: smtpUser, pass: smtpPass },
    });
    await transporter.sendMail({
      from: `"${site.brand}" <${smtpUser}>`,
      to: order.customerEmail,
      subject,
      html,
    });
  } catch (err) {
    console.error('Erreur envoi email:', err.message);
  }
}

function whatsappPhone(order) {
  const raw =
    order.customerPhone || /Tél\s*:\s*([0-9+\s-]+)/i.exec(order.customerAddress || '')?.[1] || '';
  let phone = raw.replace(/[^0-9]/g, '');
  if (phone.length === 8) phone = `216${phone}`; // Tunisia default country code
  return phone;
}

export async function sendOrderWhatsApp(order) {
  const phone = whatsappPhone(order);
  if (!phone) return;

  const { kapsoApiKey, whatsappToken, whatsappPhoneNumberId } = config.notifications;
  if (!whatsappPhoneNumberId || (!kapsoApiKey && !whatsappToken)) return;

  const itemsText = (order.items || [])
    .map((item) => `• ${item.quantity}x ${item.name} — ${money(item.price * item.quantity)}`)
    .join('\n');
  const pdfUrl = config.siteUrl ? `${config.siteUrl}/api/orders/${order.id}/receipt.pdf` : '';

  const message =
    `Merci pour votre achat chez *${site.brand}*, ${order.customerName} !\n\n` +
    `*Reçu de commande : ${order.id}*\n` +
    `${itemsText}\n` +
    (order.promoCode
      ? `Promo (${order.promoCode}) : -${money(order.discountAmount)}\n`
      : '') +
    `\n*Total : ${money(order.total)}*\n` +
    `Livraison : ${order.customerAddress}\n\n` +
    (pdfUrl ? `Votre reçu PDF : ${pdfUrl}\n` : '') +
    `Besoin d'aide ? Contactez-nous au *${site.phone}*.`;

  const url = kapsoApiKey
    ? `https://api.kapso.ai/meta/whatsapp/v21.0/${whatsappPhoneNumberId}/messages`
    : `https://graph.facebook.com/v21.0/${whatsappPhoneNumberId}/messages`;
  const headers = {
    'Content-Type': 'application/json',
    ...(kapsoApiKey ? { 'X-API-Key': kapsoApiKey } : { Authorization: `Bearer ${whatsappToken}` }),
  };

  try {
    const textResponse = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone,
        type: 'text',
        text: { body: message },
      }),
    });
    if (!textResponse.ok) {
      console.error('Erreur envoi WhatsApp:', textResponse.status, await textResponse.text());
      return;
    }

    if (pdfUrl) {
      const docResponse = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'document',
          document: {
            link: pdfUrl,
            filename: `Recu-${order.id}.pdf`,
            caption: `Reçu ${site.brand} — ${order.id}`,
          },
        }),
      });
      if (!docResponse.ok) {
        console.error('Erreur envoi WhatsApp (PDF):', docResponse.status, await docResponse.text());
      }
    }
  } catch (err) {
    console.error('Erreur envoi WhatsApp:', err.message);
  }
}

/**
 * Announces a new order by email and WhatsApp. Fire-and-forget: a
 * notification problem must never fail the checkout, and every rejection is
 * caught so it cannot crash the process.
 */
export function notifyOrderCreated(order) {
  void sendOrderConfirmationEmail(order).catch((err) =>
    console.error('Erreur notification email:', err.message)
  );
  void sendOrderWhatsApp(order).catch((err) =>
    console.error('Erreur notification WhatsApp:', err.message)
  );
}
