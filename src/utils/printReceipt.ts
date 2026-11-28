import { Order } from '../types';

export function printReceipt(order: Order) {
  const win = window.open('', '_blank', 'width=520,height=720');
  if (!win) {
    window.print();
    return;
  }

  const itemsHtml = order.items
    .map(
      (i) => `
      <tr>
        <td style="padding:10px 8px;border-bottom:1px solid #f3f4f6;">${i.name}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #f3f4f6;text-align:center;">${i.quantity}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #f3f4f6;text-align:right;font-weight:600;">${(i.price * i.quantity).toFixed(2)} DT</td>
      </tr>`
    )
    .join('');

  const promoHtml = order.promoCode
    ? `<tr>
        <td colspan="2" style="padding:8px;color:#16a34a;font-weight:600;">Code promo (${order.promoCode})</td>
        <td style="padding:8px;text-align:right;color:#16a34a;font-weight:600;">-${Number(order.discountAmount || 0).toFixed(2)} DT</td>
      </tr>`
    : '';

  win.document.write(`
    <!doctype html>
    <html lang="fr">
      <head>
        <meta charset="UTF-8" />
        <title>Reçu ${order.id} — ZoneStore</title>
        <style>
          * { box-sizing: border-box; }
          body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; padding: 24px; background: #fff; color: #0a0a0a; }
          .card { max-width: 460px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 16px; overflow: hidden; }
          .header { background: #0a0a0a; color: #fff; padding: 22px 24px; display: flex; justify-content: space-between; align-items: center; }
          .brand { font-size: 20px; font-weight: 800; letter-spacing: 0.06em; }
          .sub { font-size: 10px; color: #a1a1aa; letter-spacing: 0.12em; margin-top: 3px; }
          .order-id { text-align: right; font-size: 13px; font-weight: 700; }
          .date { font-size: 10px; color: #a1a1aa; margin-top: 3px; }
          .body { padding: 22px 24px; }
          .client-box { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 12px 14px; font-size: 12px; line-height: 1.5; margin-bottom: 18px; }
          .client-label { font-size: 10px; font-weight: 700; color: #6b7280; text-transform: uppercase; letter-spacing: 0.08em; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th { background: #f3f4f6; color: #374151; font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; padding: 8px; text-align: left; }
          .total-bar { margin-top: 16px; background: #0a0a0a; color: #fff; border-radius: 10px; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; font-weight: 700; }
          .bottom-row { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 24px; }
          .footer-note { font-size: 11px; color: #6b7280; line-height: 1.5; }
          .stamp { width: 88px; height: 88px; border: 3px solid #16a34a; border-radius: 9999px; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #16a34a; transform: rotate(-12deg); text-align: center; box-shadow: inset 0 0 0 2px #fff, inset 0 0 0 3px #16a34a; }
          .stamp-title { font-size: 9px; font-weight: 800; letter-spacing: 0.08em; }
          .stamp-mid { font-size: 11px; font-weight: 900; margin: 2px 0; }
          .stamp-num { font-size: 8px; font-weight: 600; }
          @page { size: A4; margin: 10mm; }
          @media print { body { padding: 0; } .card { border: none; page-break-inside: avoid; break-inside: avoid; } }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <div>
              <div class="brand">ZONESTORE</div>
              <div class="sub">REÇU OFFICIEL / FACTURE</div>
            </div>
            <div>
              <div class="order-id">${order.id}</div>
              <div class="date">${new Date(order.createdAt).toLocaleString('fr-FR')}</div>
            </div>
          </div>
          <div class="body">
            <div class="client-box">
              <div class="client-label">Client</div>
              <strong>${order.customerName}</strong><br/>
              <span style="color:#4b5563;">${order.customerAddress}</span>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Article</th>
                  <th style="text-align:center;">Qté</th>
                  <th style="text-align:right;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsHtml}
                ${promoHtml}
              </tbody>
            </table>
            <div class="total-bar">
              <span style="font-size:12px;">TOTAL PAYÉ</span>
              <span style="font-size:16px;">${order.total.toFixed(2)} DT</span>
            </div>
            <div class="bottom-row">
              <div class="footer-note">
                Merci pour votre confiance !<br/>
                Contact : <strong>29 423 740</strong>
              </div>
              <div class="stamp">
                <div class="stamp-title">ZONESTORE</div>
                <div class="stamp-mid">CERTIFIÉ</div>
                <div class="stamp-num">29 423 740</div>
              </div>
            </div>
          </div>
        </div>
        <script>
          window.onload = function() { window.print(); };
        </script>
      </body>
    </html>
  `);
  win.document.close();
}
