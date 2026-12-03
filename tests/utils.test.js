// Pure helpers shared by the front end and the API.
// Node >= 22.18 strips the TypeScript types of src/utils/productImages.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { escapeHtml } from '../shared/escape-html.js';
import { parseProductImages, serializeProductImages } from '../src/utils/productImages.ts';
import { buildReceiptHtml } from '../src/utils/receiptHtml.ts';

const site = { brand: 'ZoneStore', phone: '29 423 740', currency: 'DT' };

test('escapeHtml neutralises markup', () => {
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(escapeHtml("O'Brien & co"), 'O&#39;Brien &amp; co');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');
});

test('parseProductImages accepts a URL or a JSON array', () => {
  assert.deepEqual(parseProductImages(undefined), []);
  assert.deepEqual(parseProductImages(''), []);
  assert.deepEqual(parseProductImages(' https://a.test/1.jpg '), ['https://a.test/1.jpg']);
  assert.deepEqual(parseProductImages('["https://a.test/1.jpg","https://a.test/2.jpg"]'), [
    'https://a.test/1.jpg',
    'https://a.test/2.jpg',
  ]);
  assert.deepEqual(parseProductImages('["https://a.test/1.jpg", 3, ""]'), ['https://a.test/1.jpg']);
  assert.deepEqual(parseProductImages('[not json'), ['[not json']);
});

test('serializeProductImages round-trips', () => {
  assert.equal(serializeProductImages([]), '');
  assert.equal(serializeProductImages([' ', '']), '');
  assert.equal(serializeProductImages(['https://a.test/1.jpg']), 'https://a.test/1.jpg');
  assert.deepEqual(parseProductImages(serializeProductImages(['a', 'b'])), ['a', 'b']);
});

test('the printable receipt escapes customer data', () => {
  const html = buildReceiptHtml(
    {
      id: 'ORD-ABCDEFGHJK',
      customerName: '<script>alert(1)</script>',
      customerAddress: 'Tunis <img src=x onerror=alert(2)>',
      items: [{ productId: 'p1', name: 'Montre <b>noire</b>', price: 100, quantity: 2 }],
      promoCode: 'ZONE10',
      discountAmount: 20,
      total: 180,
      status: 'En attente',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    site
  );

  assert.ok(!html.includes('<script>alert(1)</script>'));
  // No inline script at all: the popup inherits the API's CSP (script-src 'self').
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>noire</b>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('Montre &lt;b&gt;noire&lt;/b&gt;'));
  assert.ok(html.includes('200.00 DT'));
  assert.ok(html.includes('-20.00 DT'));
  assert.ok(html.includes(site.phone));
});
