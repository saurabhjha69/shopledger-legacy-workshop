'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var orders = require('../lib/orders');
var ledger = require('../lib/ledger');

function historyDb() {
  return {
    orders: [
      { id: 1004, date: '30/01/2022' },
      { id: 1001, date: '28/12/2021' },
      { id: 1008, date: '15/03/2022' },
      { id: 1007, date: '04/03/2022' }
    ]
  };
}

function khataDb() {
  return {
    customers: [{
      id: 1,
      name: 'Meera Joshi',
      openingBalance: 450,
      totalBilled: 1982.01,
      totalSettled: '1200'
    }],
    settlements: [],
    nextSettlementId: 1
  };
}

test('order history sorts Indian dates newest first', function () {
  var result = orders.list(historyDb(), {});

  assert.deepEqual(result.map(function (order) { return order.id; }), [1008, 1007, 1004, 1001]);
});

test('ISO date filtering compares calendar dates', function () {
  var result = orders.list(historyDb(), { from: '2022-01-01', to: '2022-01-31' });

  assert.deepEqual(result.map(function (order) { return order.id; }), [1004]);
});

test('settlement adds numerically to a string settled total', function () {
  var db = khataDb();

  var result = ledger.recordSettlement(db, 1, 500, 'cash', 'counter payment');

  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
});

test('order history sorts DD/MM/YYYY dates newest first by calendar date', function () {
  var result = orders.list(historyDb(), {});

  assert.deepEqual(result.map(function (order) { return order.id; }), [1008, 1007, 1004, 1001]);
});

test('order history date range includes only orders in the selected calendar range', function () {
  var result = orders.list(historyDb(), { from: '2022-01-01', to: '2022-01-31' });

  assert.deepEqual(result.map(function (order) { return order.id; }), [1004]);
});

test('Khata settlement updates numeric totals and balance correctly', function () {
  var db = khataDb();

  var result = ledger.recordSettlement(db, 1, 500, 'cash', 'counter payment');

  assert.equal(result.customer.totalSettled, 1700);
  assert.equal(result.customer.balance, 732.01);
  assert.equal(result.settlement.amount, 500);
});
