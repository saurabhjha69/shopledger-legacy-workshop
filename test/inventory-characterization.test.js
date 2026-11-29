'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var inventory = require('../lib/inventory');
var orders = require('../lib/orders');

test('inventory check accepts a sale equal to available stock', function () {
  var products = [{ id: 1, name: 'Ghee', stock: 1, reserved: 0 }];

  var result = inventory.check(products, [{ id: 1, qty: 1 }]);

  assert.deepEqual(result, { ok: true });
});

test('cancelling an order restores its stock', function () {
  var db = {
    products: [{ id: 1, name: 'Ghee', stock: 8, reserved: 0 }],
    orders: [{
      id: 1007,
      status: 'pending',
      paymentMode: 'cash',
      items: [{ id: 1, qty: 2 }]
    }]
  };

  var result = orders.cancel(db, 1007, 'test cancellation');

  assert.equal(result.ok, true);
  assert.equal(db.products[0].stock, 10);
  assert.equal(db.products[0].reserved, 0);
});

test('exactly the available inventory can be sold, but an excess quantity is rejected', function () {
  var products = [{ id: 1, name: 'Ghee', stock: 1, reserved: 0 }];

  assert.deepEqual(inventory.check(products, [{ id: 1, qty: 1 }]), { ok: true });
  assert.equal(inventory.check(products, [{ id: 1, qty: 2 }]).ok, false);
});

test('cancelling a pending order restores stock once', function () {
  var db = {
    products: [{ id: 1, name: 'Ghee', stock: 8, reserved: 0 }],
    orders: [{
      id: 1007,
      status: 'pending',
      paymentMode: 'cash',
      items: [{ id: 1, qty: 2 }]
    }]
  };

  var result = orders.cancel(db, 1007, 'test cancellation');
  assert.equal(result.ok, true);
  assert.equal(db.products[0].stock, 10);

  result = orders.cancel(db, 1007, 'duplicate cancellation');
  assert.equal(result.ok, false);
  assert.equal(db.products[0].stock, 10);
});
