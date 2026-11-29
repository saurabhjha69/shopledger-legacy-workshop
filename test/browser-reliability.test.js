'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

function createElement() {
  return { value: '', textContent: '', innerHTML: '', className: '', style: {}, onclick: null };
}

function createAppHarness() {
  var elements = {};
  var requests = [];
  var document = {
    getElementById: function (id) {
      if (!elements[id]) elements[id] = createElement();
      return elements[id];
    },
    querySelector: function (selector) {
      if (!elements[selector]) elements[selector] = createElement();
      return elements[selector];
    },
    querySelectorAll: function () { return []; }
  };

  function FakeXMLHttpRequest() {
    requests.push(this);
    this.status = 0;
    this.responseText = '';
  }
  FakeXMLHttpRequest.prototype.open = function (method, url) {
    this.method = method;
    this.url = url;
  };
  FakeXMLHttpRequest.prototype.setRequestHeader = function () {};
  FakeXMLHttpRequest.prototype.send = function (body) { this.requestBody = body; };
  FakeXMLHttpRequest.prototype.complete = function (status, body) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload();
  };

  var window = {};
  var context = { document: document, window: window, XMLHttpRequest: FakeXMLHttpRequest, console: console };
  var source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  vm.runInNewContext(source, context);

  var productRequest = requests.filter(function (request) { return request.url === '/api/products'; })[0];
  productRequest.complete(200, [{
    id: 1,
    sku: 'SKU-1',
    name: 'Test Item',
    category: 'General',
    hsn: '1006',
    gstPercent: 5,
    price: 100,
    stock: 10,
    sellable: 10,
    reserved: 0
  }]);

  return { document: document, elements: elements, requests: requests, window: window };
}

function previewRequests(harness) {
  return harness.requests.filter(function (request) { return request.url === '/api/pricing/preview'; });
}

test('cart preview ignores a stale response that arrives after a newer response', function () {
  var harness = createAppHarness();
  harness.window.stepQty(1, 1);
  harness.window.stepQty(1, 1);
  var requests = previewRequests(harness);

  requests[1].complete(200, { totals: { subtotal: 200, discount: 0, tax: 10, total: 210 } });
  requests[0].complete(200, { totals: { subtotal: 100, discount: 0, tax: 5, total: 105 } });

  assert.equal(harness.document.getElementById('preview-total').textContent, '₹210.00');
});

test('cart preview ignores an in-flight response after the cart is cleared', function () {
  var harness = createAppHarness();
  harness.window.stepQty(1, 1);
  var request = previewRequests(harness)[0];

  harness.document.getElementById('clear-cart').onclick();
  request.complete(200, { totals: { subtotal: 100, discount: 0, tax: 5, total: 105 } });

  assert.equal(harness.document.getElementById('preview-total').textContent, '₹0.00');
});

test('checkout request reports network failure and disables repeat submission while pending', function () {
  var harness = createAppHarness();
  harness.window.stepQty(1, 1);
  var button = harness.document.getElementById('place');
  button.onclick();
  var request = harness.requests.filter(function (item) { return item.url === '/api/orders'; })[0];

  assert.equal(button.disabled, true);
  assert.equal(typeof request.onerror, 'function');
  request.onerror();
  assert.equal(button.disabled, false);
  assert.match(harness.document.getElementById('msg').innerHTML, /network/i);
});

test('settlement request reports network failure and disables repeat submission while pending', function () {
  var harness = createAppHarness();
  var button = harness.document.getElementById('btn-record-settlement');
  harness.document.getElementById('settle-customer').value = '1';
  harness.document.getElementById('settle-amount').value = '10';
  button.onclick();
  var request = harness.requests.filter(function (item) { return item.url.indexOf('/api/customers/1/settle') === 0; })[0];

  assert.equal(button.disabled, true);
  assert.ok(JSON.parse(request.requestBody).requestKey);
  request.onerror();
  assert.equal(button.disabled, false);
  assert.match(harness.document.getElementById('khata-msg').textContent, /network/i);
});

test('coupon shortcuts use native keyboard-accessible buttons', function () {
  var html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

  assert.equal((html.match(/<button type="button" class="promo-chip"/g) || []).length, 4);
  assert.doesNotMatch(html, /<span class="promo-chip"/);
});
