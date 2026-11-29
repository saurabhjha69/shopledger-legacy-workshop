var fs = require('fs');
var path = require('path');

var DB_FILE = path.join(__dirname, '..', 'data', 'db.json');
var writeCounter = 0;

function ensureStructure(db) {
  if (!db.products) db.products = [];
  if (!db.orders) db.orders = [];
  if (!db.customers) db.customers = [];
  if (!db.settlements) db.settlements = [];
  if (!db.auditLog) db.auditLog = [];
  if (!db.nextOrderId) db.nextOrderId = 1001;
  if (!db.nextSettlementId) db.nextSettlementId = 501;
  return db;
}

exports.read = function () {
  var raw = fs.readFileSync(DB_FILE, 'utf8');
  var parsed = JSON.parse(raw);
  return ensureStructure(parsed);
};

exports.write = function (db, filePath) {
  ensureStructure(db);
  var target = filePath || DB_FILE;
  var temp = target + '.tmp-' + process.pid + '-' + (++writeCounter);
  var contents = JSON.stringify(db, null, 2);

  // Replace atomically so an interrupted write cannot truncate the only database file.
  // Read/modify/write across multiple server processes is not supported without a shared lock.
  try {
    fs.writeFileSync(temp, contents);
    fs.renameSync(temp, target);
  } catch (error) {
    try {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    } catch (cleanupError) {}
    throw error;
  }
};

exports.appendAudit = function (db, action, details) {
  if (!db.auditLog) db.auditLog = [];
  db.auditLog.unshift({
    ts: new Date().toISOString(),
    action: action,
    details: details || ''
  });
  if (db.auditLog.length > 100) {
    db.auditLog = db.auditLog.slice(0, 100);
  }
};
