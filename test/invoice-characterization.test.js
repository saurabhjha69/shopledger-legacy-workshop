'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function riceOrder(overrides) {
  return Object.assign({
    id: 1001,
    date: '29/11/2026',
    customer: 'Test Customer',
    paymentMode: 'cash',
    status: 'completed',
    coupon: '',
    items: [{ id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', price: 600, qty: 1 }]
  }, overrides);
}

test('invoice uses the same HSN slab and totals as order pricing', function () {
  const order = riceOrder();
  const billed = pricing.computeTotals(order.items, order.coupon);
  const printed = invoice.computeInvoiceFigures(order);

  assert.equal(billed.tax, 30);
  assert.equal(printed.rows[0].gstPercent, 5);
  assert.equal(printed.tax, billed.tax);
  assert.equal(printed.total, billed.total);
});

test('invoice GST breakdown and total match what order pricing billed for mixed HSN items with a coupon', function () {
  const order = riceOrder({
    coupon: 'SAVE10',
    items: [
      { id: 1, name: 'Rice', sku: 'RICE-1', hsn: '1006', price: 640, qty: 1 },
      { id: 4, name: 'Sunflower Oil', sku: 'OIL-1', hsn: '1512', price: 190, qty: 2 }
    ]
  });
  const billed = pricing.computeTotals(order.items, order.coupon);
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    {
      subtotal: printed.subtotal,
      discount: printed.discount,
      tax: printed.tax,
      cgst: printed.cgst,
      sgst: printed.sgst,
      total: printed.total
    },
    {
      subtotal: billed.subtotal,
      discount: billed.discount,
      tax: billed.tax,
      cgst: billed.cgst,
      sgst: billed.sgst,
      total: billed.total
    }
  );
  assert.deepEqual(printed.rows.map(function (row) {
    return { gstPercent: row.gstPercent, lineTax: row.lineTax };
  }), billed.lines.map(function (line) {
    return { gstPercent: line.gstPercent, lineTax: line.tax };
  }));
});

test('invoice applies percent coupon to subtotal and taxes the discounted amount like order pricing', function () {
  const order = riceOrder({ coupon: 'SAVE10' });
  const billed = pricing.computeTotals(order.items, order.coupon);
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { discount: billed.discount, tax: billed.tax, total: billed.total },
    { discount: 60, tax: 27, total: 567 }
  );
  assert.deepEqual(
    { discount: printed.discount, tax: printed.tax, total: printed.total },
    { discount: billed.discount, tax: billed.tax, total: billed.total }
  );
});

test('invoice preserves the coupon discount and totals recorded when the order was billed', function () {
  const order = riceOrder({
    coupon: 'SAVE10',
    subtotal: 600,
    discount: 45,
    tax: 27.75,
    total: 582.75
  });
  const printed = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    {
      subtotal: printed.subtotal,
      discount: printed.discount,
      tax: printed.tax,
      cgst: printed.cgst,
      sgst: printed.sgst,
      total: printed.total
    },
    { subtotal: 600, discount: 45, tax: 27.75, cgst: 13.88, sgst: 13.87, total: 582.75 }
  );
  assert.equal(printed.rows[0].lineTax, 27.75);
});

test('invoice handles a decimal gstRate the same way as order pricing', function () {
  const order = riceOrder({
    coupon: '',
    items: [{ id: 2, name: 'Item', hsn: '1006', price: 100, qty: 1, gstRate: 0.05 }]
  });
  const billed = pricing.computeTotals(order.items, '');
  const printed = invoice.computeInvoiceFigures(order);

  assert.equal(billed.tax, 5);
  assert.equal(printed.rows[0].gstPercent, 5);
  assert.equal(printed.tax, billed.tax);
  assert.equal(printed.total, billed.total);
});

test('GST reconciliation matches an invoice computed with the billed HSN pricing', function () {
  const order = riceOrder({ subtotal: 600, discount: 0, tax: 30, total: 630 });
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(result.totalChecked, 1);
  assert.equal(result.mismatchCount, 0);
  assert.equal(result.totalDelta, 0);
  assert.equal(result.rows[0].invoiceTax, 30);
  assert.equal(result.rows[0].invoiceTotal, 630);
  assert.equal(result.rows[0].matched, true);
});

test('GST reconciliation still detects a stored GST or total that differs from invoice calculations', function () {
  const order = riceOrder({
    coupon: 'SAVE10',
    subtotal: 600,
    discount: 45,
    tax: 31,
    total: 590
  });
  const result = reports.getGstReconciliation({ orders: [order] });

  assert.equal(result.mismatchCount, 1);
  assert.equal(result.totalDelta, 7.25);
  assert.equal(result.rows[0].invoiceDiscount, 45);
  assert.equal(result.rows[0].invoiceTax, 27.75);
  assert.equal(result.rows[0].invoiceTotal, 582.75);
  assert.equal(result.rows[0].matched, false);
});

test('rendered invoice does not show a reconciliation warning when invoice and billed totals match', function () {
  const order = riceOrder({ total: 630 });
  const html = invoice.render(order);

  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.match(html, /Invoice Total/);
  assert.match(html, /630\.00/);
});
