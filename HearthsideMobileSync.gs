/**
 * HearthsideMobileSync.gs  —  bridge between the Hearthside CRM Mobile Companion and your Hearthside CRM Google Sheet.
 *
 * Works with the Hearthside CRM tab layout:
 *   Leads          : Lead ID | Date Received | Time Received | Lead Name | Phone | Email | Lead Type | Source |
 *                    Property / Area | Price Range | ... | Status | Priority | Assigned To | Last Contact | Next Follow-Up | ... | Notes | ...
 *   Follow Up Log  : Date | Lead ID | Lead Name | Action | Result | Next Step | Next Follow-Up Date | Notes | App Request ID
 *
 * SETUP
 *   1. Open your Hearthside CRM Google Sheet > Extensions > Apps Script.
 *   2. Click + > Script, name it HearthsideMobileSync, paste this whole file, Save.
 *   3. Deploy > New deployment > type: Web app.  Execute as: Me.  Who has access: Anyone.
 *      Authorize when prompted, then copy the Web app URL (ends in /exec).
 *   4. In the mobile app: Settings > paste the URL > Save & Sync.
 *
 * OPTIONAL SYNC KEY: set SYNC_KEY below to a private word, and enter the same key in the app's Settings.
 *
 * IF YOUR PROJECT ALREADY HAS doGet / doPost (for example a website intake script):
 *   Apps Script allows only one doGet and one doPost per project. Rename the functions below to
 *   hearthsideMobileDoGet / hearthsideMobileDoPost and forward to them from your existing handlers, e.g.
 *     function doPost(e) {
 *       var b = {}; try { b = JSON.parse(e.postData.contents); } catch (err) {}
 *       if (b && b.app === 'hearthside-mobile') return hearthsideMobileDoPost(e);
 *       ...your existing code...
 *     }
 *     function doGet(e) {
 *       if (e && e.parameter && e.parameter.app === 'hearthside-mobile') return hearthsideMobileDoGet(e);
 *       ...your existing code...
 *     }
 *
 * SAFETY: this script only APPENDS new leads and log rows, and updates Status / Last Contact / Next Follow-Up
 * on the matching lead. It never deletes rows and never touches formula columns.
 */

var SYNC_KEY = ''; // optional
var LEADS_SHEET = 'Leads';
var LOG_SHEET = 'Follow Up Log';

function doGet(e) { return hearthsideMobileDoGet(e); }
function doPost(e) { return hearthsideMobileDoPost(e); }

function hearthsideMobileDoGet(e) {
  var p = (e && e.parameter) || {};
  try {
    checkKey_(p.key);
    var action = p.action || 'ping';
    if (action === 'ping') {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      return json_({ ok: true, app: 'hearthside-mobile', spreadsheet: ss.getName(), leadCount: readLeads_().length, time: new Date().toISOString() });
    }
    if (action === 'leads') {
      return json_({ ok: true, leads: readLeads_() });
    }
    return json_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function hearthsideMobileDoPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkKey_(body.key);
    var ops = body.action === 'batch' ? (body.ops || []) : [body];
    var results = ops.map(function (op) {
      try {
        if (op.op === 'addLead') return addLead_(op);
        if (op.op === 'log') return logFollowUp_(op);
        if (op.op === 'status') return updateStatus_(op);
        return { ok: false, error: 'Unknown op: ' + op.op };
      } catch (err) {
        return { ok: false, error: String(err && err.message || err) };
      }
    });
    return json_({ ok: true, results: results });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

/* ---------------- helpers ---------------- */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkKey_(key) {
  if (SYNC_KEY && String(key || '') !== SYNC_KEY) throw new Error('Invalid sync key');
}

function sheet_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('Tab not found: ' + name);
  return sh;
}

function headers_(sh) {
  var lastCol = Math.max(1, sh.getLastColumn());
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
}

function col_(headers, name) {
  var i = headers.indexOf(String(name).toLowerCase());
  return i; // 0-based, -1 if missing
}

function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v == null ? '' : String(v);
}

function normPhone_(p) { return String(p || '').replace(/\D/g, '').slice(-10); }

function priceNumber_(v) {
  var n = parseFloat(String(v || '').replace(/[^0-9.]/g, ''));
  return isNaN(n) ? '' : n;
}

function readLeads_() {
  var sh = sheet_(LEADS_SHEET);
  var h = headers_(sh);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, h.length).getValues();
  var c = {
    id: col_(h, 'Lead ID'), recv: col_(h, 'Date Received'), name: col_(h, 'Lead Name'), phone: col_(h, 'Phone'),
    email: col_(h, 'Email'), type: col_(h, 'Lead Type'), source: col_(h, 'Source'), area: col_(h, 'Property / Area'),
    price: col_(h, 'Price Range'), status: col_(h, 'Status'), priority: col_(h, 'Priority'), next: col_(h, 'Next Follow-Up'),
    notes: col_(h, 'Notes'), category: col_(h, 'Record Category')
  };
  var logs = readLogsByLead_();
  var out = [];
  values.forEach(function (r) {
    var name = c.name >= 0 ? String(r[c.name]).trim() : '';
    if (!name) return;
    var cat = c.category >= 0 ? String(r[c.category]).trim().toLowerCase() : '';
    if (cat && cat !== 'lead') return; // skip contacts
    var status = c.status >= 0 ? String(r[c.status]).trim() : '';
    if (status.toLowerCase() === 'test') return;
    var id = c.id >= 0 ? String(r[c.id]).trim() : '';
    out.push({
      leadId: id, name: name,
      received: c.recv >= 0 ? fmtDate_(r[c.recv]) : '',
      phone: c.phone >= 0 ? String(r[c.phone]) : '',
      email: c.email >= 0 ? String(r[c.email]) : '',
      type: c.type >= 0 ? String(r[c.type]) : '',
      source: c.source >= 0 ? String(r[c.source]) : '',
      area: c.area >= 0 ? String(r[c.area]) : '',
      price: c.price >= 0 ? priceNumber_(r[c.price]) : '',
      status: status || 'New',
      priority: c.priority >= 0 ? String(r[c.priority]) : '',
      nextFollowUp: c.next >= 0 ? fmtDate_(r[c.next]) : '',
      notes: c.notes >= 0 ? String(r[c.notes]) : '',
      log: logs[id] || []
    });
  });
  return out;
}

function readLogsByLead_() {
  var map = {};
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG_SHEET);
  if (!sh || sh.getLastRow() < 2) return map;
  var h = headers_(sh);
  var cD = col_(h, 'Date'), cId = col_(h, 'Lead ID'), cA = col_(h, 'Action'), cR = col_(h, 'Result'),
      cN = col_(h, 'Next Follow-Up Date'), cNo = col_(h, 'Notes');
  sh.getRange(2, 1, sh.getLastRow() - 1, h.length).getValues().forEach(function (r) {
    var id = cId >= 0 ? String(r[cId]).trim() : '';
    if (!id) return;
    var d = cD >= 0 ? r[cD] : '';
    (map[id] = map[id] || []).push({
      at: d instanceof Date ? d.toISOString() : String(d),
      action: cA >= 0 ? String(r[cA]) : '',
      result: cR >= 0 ? String(r[cR]) : '',
      next: cN >= 0 ? fmtDate_(r[cN]) : '',
      note: cNo >= 0 ? String(r[cNo]) : ''
    });
  });
  return map;
}

function nextLeadId_(sh, h) {
  var c = col_(h, 'Lead ID');
  var max = 1000;
  if (c >= 0 && sh.getLastRow() >= 2) {
    sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) {
      var m = String(r[0]).match(/(\d+)/);
      if (m && +m[1] > max) max = +m[1];
    });
  }
  return 'L-' + (max + 1);
}

function firstEmptyLeadRow_(sh, h) {
  var c = col_(h, 'Lead Name');
  var last = sh.getLastRow();
  if (last < 2) return 2;
  var names = sh.getRange(2, c + 1, last - 1, 1).getValues();
  for (var i = 0; i < names.length; i++) if (!String(names[i][0]).trim()) return i + 2;
  return last + 1;
}

function addLead_(op) {
  var sh = sheet_(LEADS_SHEET);
  var h = headers_(sh);
  // de-duplicate retries by phone/email + name
  var existing = findLeadRow_(sh, h, op.leadId, op.name, op.phone, op.email);
  if (existing.row && existing.sameRequest) return { ok: true, leadId: existing.id, duplicate: true };

  var row = firstEmptyLeadRow_(sh, h);
  var id = nextLeadId_(sh, h);
  var now = new Date();
  var set = function (name, value) {
    var c = col_(h, name);
    if (c >= 0 && value !== undefined && value !== null && value !== '') sh.getRange(row, c + 1).setValue(value);
  };
  set('Lead ID', id);
  set('Date Received', now);
  set('Time Received', now);
  set('Lead Name', op.name);
  set('Phone', op.phone);
  set('Email', op.email);
  set('Lead Type', op.type === 'Military PCS' ? 'Buyer' : op.type);
  set('Source', op.source);
  set('Property / Area', op.area);
  set('Price Range', op.price ? op.price : '');
  set('Status', 'New');
  set('Priority', op.priority || 'Warm');
  set('Assigned To', op.assignedTo || '');
  if (op.nextFollowUp) set('Next Follow-Up', new Date(op.nextFollowUp + 'T12:00:00'));
  var note = [op.type === 'Military PCS' ? 'Military PCS lead (added from Hearthside Mobile).' : 'Added from Hearthside Mobile.', op.notes || ''].join(' ').trim();
  set('Notes', note);
  set('Record Category', 'Lead');
  set('Consent/Opt-In', 'Not Asked');
  return { ok: true, leadId: id, row: row };
}

function findLeadRow_(sh, h, leadId, name, phone, email) {
  var last = sh.getLastRow();
  if (last < 2) return {};
  var vals = sh.getRange(2, 1, last - 1, h.length).getValues();
  var cId = col_(h, 'Lead ID'), cN = col_(h, 'Lead Name'), cP = col_(h, 'Phone'), cE = col_(h, 'Email');
  var want = String(leadId || '').trim();
  for (var i = 0; i < vals.length; i++) {
    var id = cId >= 0 ? String(vals[i][cId]).trim() : '';
    if (want && id === want) return { row: i + 2, id: id };
  }
  var np = normPhone_(phone), em = String(email || '').trim().toLowerCase(), nm = String(name || '').trim().toLowerCase();
  for (var j = 0; j < vals.length; j++) {
    var rn = cN >= 0 ? String(vals[j][cN]).trim().toLowerCase() : '';
    if (!rn) continue;
    var rp = cP >= 0 ? normPhone_(vals[j][cP]) : '', re = cE >= 0 ? String(vals[j][cE]).trim().toLowerCase() : '';
    if ((np && rp === np) || (em && re === em) || (nm && rn === nm && !np && !em)) {
      return { row: j + 2, id: cId >= 0 ? String(vals[j][cId]).trim() : '' };
    }
  }
  return {};
}

function logSeen_(requestId) {
  if (!requestId) return false;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG_SHEET);
  if (!sh || sh.getLastRow() < 2) return false;
  var c = col_(headers_(sh), 'App Request ID');
  if (c < 0) return false;
  return sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).getValues().some(function (r) { return String(r[0]) === String(requestId); });
}

function appendLog_(leadId, name, action, result, nextStep, nextDate, notes, requestId) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(LOG_SHEET);
  if (!sh) return;
  var h = headers_(sh);
  var row = Math.max(2, sh.getLastRow() + 1);
  // find first truly empty row in case of pre-formatted blank rows
  if (sh.getLastRow() >= 2) {
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, Math.min(3, h.length)).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (vals[i].every(function (v) { return v === '' || v === null; })) { row = i + 2; break; }
    }
  }
  var set = function (n, v) { var c = col_(h, n); if (c >= 0 && v !== undefined && v !== '') sh.getRange(row, c + 1).setValue(v); };
  set('Date', new Date());
  set('Lead ID', leadId);
  set('Lead Name', name);
  set('Action', action);
  set('Result', result);
  set('Next Step', nextStep);
  if (nextDate) set('Next Follow-Up Date', new Date(nextDate + 'T12:00:00'));
  set('Notes', notes);
  set('App Request ID', requestId);
}

function logFollowUp_(op) {
  if (logSeen_(op.requestId)) return { ok: true, duplicate: true };
  var sh = sheet_(LEADS_SHEET);
  var h = headers_(sh);
  var f = findLeadRow_(sh, h, op.leadId, op.name, op.phone, op.email);
  if (!f.row) return { ok: false, error: 'Lead not found in Leads tab: ' + op.name };
  var cLast = col_(h, 'Last Contact'), cNext = col_(h, 'Next Follow-Up'), cStatus = col_(h, 'Status');
  if (cLast >= 0) sh.getRange(f.row, cLast + 1).setValue(new Date());
  if (cNext >= 0) sh.getRange(f.row, cNext + 1).setValue(op.nextFollowUp ? new Date(op.nextFollowUp + 'T12:00:00') : '');
  if (cStatus >= 0 && op.status) {
    var cur = String(sh.getRange(f.row, cStatus + 1).getValue()).trim();
    if ((cur === '' || cur === 'New' || cur === 'Auto-Responded') && op.status !== cur) sh.getRange(f.row, cStatus + 1).setValue(op.status);
  }
  appendLog_(f.id, op.name, op.action || 'Note', op.result || '', op.nextFollowUp ? 'Follow up ' + op.nextFollowUp : '', op.nextFollowUp, op.note || '', op.requestId);
  return { ok: true, leadId: f.id };
}

function updateStatus_(op) {
  if (logSeen_(op.requestId)) return { ok: true, duplicate: true };
  var sh = sheet_(LEADS_SHEET);
  var h = headers_(sh);
  var f = findLeadRow_(sh, h, op.leadId, op.name, op.phone, op.email);
  if (!f.row) return { ok: false, error: 'Lead not found in Leads tab: ' + op.name };
  var cStatus = col_(h, 'Status');
  if (cStatus >= 0) sh.getRange(f.row, cStatus + 1).setValue(op.status);
  if (String(op.status).toLowerCase() === 'closed') {
    var cClosed = col_(h, 'Closed Date');
    if (cClosed >= 0 && !sh.getRange(f.row, cClosed + 1).getValue()) sh.getRange(f.row, cClosed + 1).setValue(new Date());
  }
  appendLog_(f.id, op.name, 'Stage Change', (op.prevStatus || '') + ' → ' + op.status, '', '', 'Changed from Hearthside Mobile', op.requestId);
  return { ok: true, leadId: f.id };
}
