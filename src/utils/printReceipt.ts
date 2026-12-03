import type { Order } from '../types';
import site from '../../shared/site.json';
import { buildReceiptHtml } from './receiptHtml';

/** Opens the printable receipt of an order in a new window. */
export function printReceipt(order: Order) {
  const win = window.open('', '_blank', 'width=520,height=720');
  if (!win) {
    window.print();
    return;
  }

  win.document.write(buildReceiptHtml(order, site));
  win.document.close();

  // The receipt deliberately contains no inline script: the popup inherits
  // the page's Content-Security-Policy (script-src 'self'), which would
  // block it. Printing is triggered from the opener instead.
  let printed = false;
  const print = () => {
    if (printed) return;
    printed = true;
    win.focus();
    win.print();
  };
  win.addEventListener('load', print);
  // The document has no external resource, so it is ready almost immediately;
  // this covers the case where the load event fired before the listener.
  setTimeout(print, 300);
}
