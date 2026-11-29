var dates = require('./dates');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

function findCustomer(db, id) {
  if (!id || !db.customers) return null;
  for (var i = 0; i < db.customers.length; i++) {
    if (db.customers[i].id == id) return db.customers[i];
  }
  return null;
}

exports.findCustomer = findCustomer;

exports.listCustomers = function (db) {
  return (db.customers || []).map(function (c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      type: c.type || 'Retail',
      gstin: c.gstin || '',
      creditLimit: c.creditLimit == null ? 5000 : Number(c.creditLimit),
      openingBalance: Number(c.openingBalance || 0),
      totalBilled: Number(c.totalBilled || 0),
      totalSettled: Number(c.totalSettled || 0),
      balance: round2(Number(c.openingBalance || 0) + Number(c.totalBilled || 0) - Number(c.totalSettled || 0))
    };
  });
};

// Called when an order is placed with paymentMode === 'khata'
exports.chargeOrderToKhata = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer account not found for Khata billing' };

  var currentBalance = round2(Number(c.openingBalance || 0) + Number(c.totalBilled || 0) - Number(c.totalSettled || 0));
  var projected = round2(currentBalance + Number(orderTotal));
  var creditLimit = c.creditLimit == null ? 5000 : Number(c.creditLimit);

  if (projected > creditLimit) {
    return {
      ok: false,
      error: 'Khata credit limit exceeded for ' + c.name + ' (Limit: ₹' + c.creditLimit + ', Projected: ₹' + projected.toFixed(2) + ')'
    };
  }

  c.totalBilled = round2(Number(c.totalBilled || 0) + Number(orderTotal));
  c.balance = round2(Number(c.openingBalance || 0) + c.totalBilled - Number(c.totalSettled || 0));
  return { ok: true, customer: c };
};

exports.reverseOrderDebit = function (db, customerId, orderTotal) {
  var c = findCustomer(db, customerId);
  if (!c) return;
  c.totalBilled = Math.max(0, round2(Number(c.totalBilled || 0) - Number(orderTotal)));
  c.balance = round2(Number(c.openingBalance || 0) + c.totalBilled - Number(c.totalSettled || 0));
};

// Records a customer payment settling their outstanding Khata balance
exports.recordSettlement = function (db, customerId, amount, mode, note, requestKey) {
  var c = findCustomer(db, customerId);
  if (!c) return { ok: false, error: 'Customer not found' };

  var cleanKey = requestKey ? String(requestKey).trim() : '';
  if (cleanKey) {
    for (var i = 0; i < (db.settlements || []).length; i++) {
      var existing = db.settlements[i];
      if (existing.requestKey === cleanKey && existing.customerId == c.id) {
        return { ok: true, settlement: existing, customer: c, duplicate: true };
      }
    }
  }

  var numericAmount = Number(amount);
  var paidAmount = round2(numericAmount);
  if (!isFinite(numericAmount) || paidAmount <= 0) {
    return { ok: false, error: 'Settlement amount must be at least 0.01' };
  }

  // Update customer ledger totals
  c.totalSettled = round2(Number(c.totalSettled || 0) + paidAmount);
  c.balance = round2(Number(c.openingBalance || 0) + Number(c.totalBilled || 0) - c.totalSettled);

  var entry = {
    id: db.nextSettlementId++,
    customerId: c.id,
    customerName: c.name,
    date: dates.today(),
    amount: paidAmount,
    mode: mode || 'upi',
    note: note || 'Khata settlement'
  };
  if (cleanKey) entry.requestKey = cleanKey;

  if (!db.settlements) db.settlements = [];
  db.settlements.unshift(entry);

  return {
    ok: true,
    settlement: entry,
    customer: c
  };
};
