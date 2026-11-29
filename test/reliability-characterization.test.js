'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var os = require('node:os');
var path = require('node:path');
var store = require('../lib/store');
var ledger = require('../lib/ledger');
var orders = require('../lib/orders');
var pricing = require('../lib/pricing');
var config = require('../config');
var routes = require('../routes/orders');
var customerRoutes = require('../routes/customers');
var reportRoutes = require('../routes/reports');

function invokePost(router, routePath, body, db, params) {
  body = body || {};
  var layer;
  for (var i = 0; i < router.stack.length; i++) {
    if (router.stack[i].route && router.stack[i].route.path === routePath && router.stack[i].route.methods.post) {
      layer = router.stack[i];
      break;
    }
  }
  assert.ok(layer, 'route exists: ' + routePath);

  var previousRead = store.read;
  var previousWrite = store.write;
  var response = { statusCode: 200, body: null };
  store.read = function () { return db; };
  store.write = function () {};
  try {
    layer.route.stack[0].handle({ body: body, params: params || {}, query: {} }, {
      status: function (code) { response.statusCode = code; return this; },
      json: function (data) { response.body = data; return this; },
      sendStatus: function (code) { response.statusCode = code; return this; }
    });
  } finally {
    store.read = previousRead;
    store.write = previousWrite;
  }
  return response;
}

function orderDb(product) {
  return {
    products: [Object.assign({ id: 1, sku: 'RICE-1', name: 'Rice', hsn: '1006', price: 100, stock: 10 }, product)],
    orders: [],
    customers: [],
    settlements: [],
    auditLog: [],
    nextOrderId: 1001,
    nextSettlementId: 501
  };
}

test('duplicate checkout keys return one order and stock deduction', function () {
  var db = orderDb();
  var request = { checkoutKey: 'retry-1', items: [{ id: 1, qty: 1 }] };

  var first = invokePost(routes, '/orders', request, db);
  var retry = invokePost(routes, '/orders', request, db);

  assert.equal(first.statusCode, 201);
  assert.equal(retry.statusCode, 201);
  assert.equal(retry.body.id, first.body.id);
  assert.equal(db.orders.length, 1);
  assert.equal(db.products[0].stock, 9);
});

test('zero API quantity is rejected without changing stock', function () {
  var db = orderDb();

  var response = invokePost(routes, '/orders', { checkoutKey: 'zero-qty', items: [{ id: 1, qty: 0 }] }, db);

  assert.equal(response.statusCode, 400);
  assert.equal(db.products[0].stock, 10);
  assert.equal(db.orders.length, 0);
});

test('cancelled is rejected as an initial order status without changing stock', function () {
  var db = orderDb();

  var response = invokePost(routes, '/orders', { checkoutKey: 'bad-status', status: 'cancelled', items: [{ id: 1, qty: 1 }] }, db);

  assert.equal(response.statusCode, 400);
  assert.equal(db.products[0].stock, 10);
  assert.equal(db.orders.length, 0);
});

test('zero credit limit displays and enforces as zero', function () {
  var db = { customers: [{ id: 1, name: 'Zero Limit', creditLimit: 0, totalBilled: 0, totalSettled: 0 }] };

  assert.equal(ledger.listCustomers(db)[0].creditLimit, 0);
  assert.equal(ledger.chargeOrderToKhata(db, 1, 1).ok, false);
});

test('customer balances normalize historical string amounts for display', function () {
  var db = { customers: [{
    id: 1,
    name: 'Meera Joshi',
    openingBalance: '450',
    totalBilled: '1982.01',
    totalSettled: '1200'
  }] };
  var customer = ledger.listCustomers(db)[0];

  assert.equal(customer.balance, 1232.01);
  assert.equal(customer.totalSettled, 1200);
});

test('sub-paisa settlement is rejected without a receipt or credit', function () {
  var db = { customers: [{ id: 1, name: 'Meera', totalSettled: 0 }], settlements: [], nextSettlementId: 1 };

  var result = ledger.recordSettlement(db, 1, 0.004, 'cash', 'small amount');

  assert.equal(result.ok, false);
  assert.equal(db.settlements.length, 0);
  assert.equal(db.customers[0].totalSettled, 0);
});

test('explicit catalog GST rate is preserved on the order line and billed', function () {
  var db = orderDb({ gstRate: 12 });

  var response = invokePost(routes, '/orders', { checkoutKey: 'explicit-gst', items: [{ id: 1, qty: 1 }] }, db);

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.items[0].gstRate, 12);
  assert.equal(response.body.tax, 12);
});

test('proportional coupon rounding keeps line discounts equal to the order discount', function () {
  var totals = pricing.computeTotals([
    { id: 1, name: 'A', hsn: '1006', price: 50.05, qty: 1 },
    { id: 2, name: 'B', hsn: '1006', price: 50.05, qty: 1 }
  ], 'WELCOME');
  var lineDiscount = totals.lines.reduce(function (sum, line) { return sum + line.discount; }, 0);

  assert.equal(totals.discount, 5.01);
  assert.equal(lineDiscount, 5.01);
});

test('repeating a settlement request key records the payment once', function () {
  var db = { customers: [{ id: 1, name: 'Meera', totalSettled: 0 }], settlements: [], nextSettlementId: 1 };

  ledger.recordSettlement(db, 1, 10, 'cash', 'same request', 'settle-1');
  ledger.recordSettlement(db, 1, 10, 'cash', 'same request', 'settle-1');

  assert.equal(db.customers[0].totalSettled, 10);
  assert.equal(db.settlements.length, 1);
});

test('pending orders can be dispatched once', function () {
  var db = { orders: [{ id: 1, status: 'pending' }] };
  var result = orders.dispatch(db, 1);
  assert.equal(result.ok, true);
  assert.equal(result.order.status, 'dispatched');
  assert.equal(orders.dispatch(db, 1).ok, false);

  var apiDb = { orders: [{ id: 2, status: 'pending' }], auditLog: [] };
  var response = invokePost(routes, '/orders/:id/dispatch', {}, apiDb, { id: '2' });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.status, 'dispatched');
});

test('orders store the HSN GST rate for invoice stability', function () {
  var db = orderDb();
  var response = invokePost(routes, '/orders', { checkoutKey: 'snapshot-rate', items: [{ id: 1, qty: 1 }] }, db);
  var oldRate = config.tax.hsnSlabs['1006'];
  var invoice;
  config.tax.hsnSlabs['1006'] = 12;
  try {
    invoice = require('../lib/invoice').computeInvoiceFigures(response.body);
  } finally {
    config.tax.hsnSlabs['1006'] = oldRate;
  }

  assert.equal(response.body.items[0].gstRate, 5);
  assert.equal(invoice.rows[0].gstPercent, 5);
});

test('pricing preview rejects zero quantities', function () {
  var db = orderDb();

  var response = invokePost(reportRoutes, '/pricing/preview', { items: [{ id: 1, qty: 0 }] }, db);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /quantity/i);
});

test('checkout rejects requests without an idempotency key before changing stock', function () {
  var db = orderDb();
  var response = invokePost(routes, '/orders', { items: [{ id: 1, qty: 1 }] }, db);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /request key/i);
  assert.equal(db.products[0].stock, 10);
});

test('a repeated settlement key records and credits the payment once', function () {
  var db = { customers: [{ id: 1, name: 'Meera', totalSettled: 0 }], settlements: [], nextSettlementId: 1 };

  var first = ledger.recordSettlement(db, 1, 10, 'cash', 'same request', 'settle-1');
  var retry = ledger.recordSettlement(db, 1, 10, 'cash', 'same request', 'settle-1');

  assert.equal(retry.settlement.id, first.settlement.id);
  assert.equal(db.customers[0].totalSettled, 10);
  assert.equal(db.settlements.length, 1);
});

test('settlement endpoint requires and honors an idempotency key', function () {
  var db = { customers: [{ id: 1, name: 'Meera', totalSettled: 0 }], settlements: [], nextSettlementId: 1, auditLog: [] };
  var request = { amount: 10, mode: 'cash', note: 'same request', requestKey: 'settle-route-1' };

  var first = invokePost(customerRoutes, '/customers/:id/settle', request, db, { id: '1' });
  var retry = invokePost(customerRoutes, '/customers/:id/settle', request, db, { id: '1' });

  assert.equal(first.statusCode, 201);
  assert.equal(retry.statusCode, 201);
  assert.equal(db.customers[0].totalSettled, 10);
  assert.equal(db.settlements.length, 1);
});

test('store writes to a temporary file and atomically renames an isolated target', function () {
  var target = path.join(__dirname, 'isolated-store-fixture.json');
  var writes = [];
  var renames = [];
  var writeFileSync = fs.writeFileSync;
  var renameSync = fs.renameSync;

  fs.writeFileSync = function (filename, contents) {
    writes.push({ filename: filename, contents: contents });
  };
  fs.renameSync = function (from, to) { renames.push({ from: from, to: to }); };
  try {
    store.write({ products: [{ id: 1 }] }, target);
  } finally {
    fs.writeFileSync = writeFileSync;
    fs.renameSync = renameSync;
  }

  assert.equal(writes.length, 1);
  assert.match(writes[0].filename, /isolated-store-fixture\.json\.tmp-/);
  assert.deepEqual(JSON.parse(writes[0].contents).products, [{ id: 1 }]);
  assert.equal(renames[0].from, writes[0].filename);
  assert.equal(renames[0].to, target);
});

test('store can replace an existing isolated file without leaving temporary files', function () {
  var directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shopledger-store-'));
  var target = path.join(directory, 'db.json');
  try {
    store.write({ products: [{ id: 1 }] }, target);
    store.write({ products: [{ id: 2 }] }, target);

    assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')).products, [{ id: 2 }]);
    assert.deepEqual(fs.readdirSync(directory), ['db.json']);
  } finally {
    if (fs.existsSync(target)) fs.unlinkSync(target);
    fs.rmdirSync(directory);
  }
});
