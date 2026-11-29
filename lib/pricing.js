var tax = require('./tax');
var coupons = require('./coupons');

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

exports.round2 = round2;

exports.subtotal = function (items) {
  var s = 0;
  for (var i = 0; i < items.length; i++) {
    s += Number(items[i].price) * Number(items[i].qty);
  }
  return round2(s);
};

exports.discount = function (subtotal, code) {
  return coupons.calculateDiscount(subtotal, code);
};

function allocateDiscounts(lineGrosses, discount) {
  var totalCents = 0;
  var discountCents = Math.round(Number(discount) * 100);
  var allocations = [];
  var remainders = [];
  var allocatedCents = 0;

  for (var i = 0; i < lineGrosses.length; i++) {
    totalCents += Math.round(lineGrosses[i] * 100);
  }
  if (!totalCents) return lineGrosses.map(function () { return 0; });

  for (var j = 0; j < lineGrosses.length; j++) {
    var lineCents = Math.round(lineGrosses[j] * 100);
    var exactCents = lineCents * discountCents / totalCents;
    var wholeCents = Math.floor(exactCents);
    allocations.push(wholeCents);
    allocatedCents += wholeCents;
    remainders.push({ index: j, fraction: exactCents - wholeCents });
  }

  remainders.sort(function (a, b) {
    return b.fraction - a.fraction || a.index - b.index;
  });
  for (var k = 0; k < discountCents - allocatedCents; k++) {
    allocations[remainders[k % remainders.length].index]++;
  }

  return allocations.map(function (cents) { return cents / 100; });
}

// Updated Jul 2021 (Vikram):
// 1. Apportion cart-level coupon discount across line items proportionally
// 2. Apply item-specific HSN GST slab (5%, 12%, 18%) on post-discount taxable value
exports.computeTotals = function (items, code) {
  var sub = exports.subtotal(items);
  var disc = exports.discount(sub, code);
  var lineGrosses = items.map(function (item) {
    return round2(Number(item.price) * Number(item.qty));
  });
  var lineDiscounts = allocateDiscounts(lineGrosses, disc);

  var totalTax = 0;
  var lineBreakdowns = [];

  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var lineGross = lineGrosses[i];
    var lineDiscount = lineDiscounts[i];
    var lineTaxable = round2(lineGross - lineDiscount);
    var rate = tax.getRateForItem(it);
    var lineTax = round2(lineTaxable * rate);

    totalTax = round2(totalTax + lineTax);
    lineBreakdowns.push({
      id: it.id,
      name: it.name,
      hsn: it.hsn || '',
      gstPercent: Math.round(rate * 100),
      gross: lineGross,
      discount: lineDiscount,
      taxable: lineTaxable,
      tax: lineTax,
      net: round2(lineTaxable + lineTax)
    });
  }

  var taxable = round2(sub - disc);
  var split = tax.splitCgstSgst(totalTax);

  return {
    subtotal: round2(sub),
    discount: round2(disc),
    taxable: taxable,
    tax: round2(totalTax),
    cgst: split.cgst,
    sgst: split.sgst,
    total: round2(taxable + totalTax),
    lines: lineBreakdowns
  };
};
