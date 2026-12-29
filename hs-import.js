/* Hearthside CRM Mobile — import data carried over from the old app address.
   The old address forwards here with #hs-import=<j|z>.<base64url JSON>.
   Runs synchronously before app.js so the app loads the imported data. */
(function () {
  'use strict';
  var STORE_KEY = 'hearthside-mobile-v1';
  var MARK_KEY = 'hearthside-mobile-imported';
  var PREFIX = 'hearthside';

  function b64urlDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Minimal synchronous raw-DEFLATE (RFC 1951) inflater.
  function inflateRaw(src) {
    var pos = 0, bitBuf = 0, bitCnt = 0;
    var out = new Uint8Array(Math.max(1024, src.length * 4)), outLen = 0;
    function push(b) { if (outLen === out.length) { var n = new Uint8Array(out.length * 2); n.set(out); out = n; } out[outLen++] = b; }
    function bits(n) {
      while (bitCnt < n) { if (pos >= src.length) throw new Error('eof'); bitBuf |= src[pos++] << bitCnt; bitCnt += 8; }
      var v = bitBuf & ((1 << n) - 1); bitBuf >>>= n; bitCnt -= n; return v;
    }
    function build(lengths) {
      var max = 0, i;
      for (i = 0; i < lengths.length; i++) if (lengths[i] > max) max = lengths[i];
      var count = new Array(max + 1).fill(0);
      for (i = 0; i < lengths.length; i++) if (lengths[i]) count[lengths[i]]++;
      var next = new Array(max + 1).fill(0), code = 0;
      for (i = 1; i <= max; i++) { code = (code + count[i - 1]) << 1; next[i] = code; }
      var map = {};
      for (i = 0; i < lengths.length; i++) if (lengths[i]) map[(lengths[i] << 16) | next[lengths[i]]++] = i;
      return { max: max, map: map };
    }
    function decode(t) {
      var code = 0;
      for (var len = 1; len <= t.max; len++) {
        code = (code << 1) | bits(1);
        var s = t.map[(len << 16) | code];
        if (s !== undefined) return s;
      }
      throw new Error('bad code');
    }
    var LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
    var LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    var DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
    var DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    var CLORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
    var fixedLit = null, fixedDist = null;
    for (;;) {
      var last = bits(1), type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        if (pos + 4 > src.length) throw new Error('eof'); 
        var len = src[pos] | (src[pos + 1] << 8); pos += 4;
        for (var k = 0; k < len; k++) push(src[pos++]);
      } else {
        var lit, dist;
        if (type === 1) {
          if (!fixedLit) {
            var ll = [], dd = [], j;
            for (j = 0; j < 288; j++) ll.push(j < 144 ? 8 : j < 256 ? 9 : j < 280 ? 7 : 8);
            for (j = 0; j < 30; j++) dd.push(5);
            fixedLit = build(ll); fixedDist = build(dd);
          }
          lit = fixedLit; dist = fixedDist;
        } else if (type === 2) {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          var cl = new Array(19).fill(0);
          for (var c = 0; c < hclen; c++) cl[CLORDER[c]] = bits(3);
          var clt = build(cl), lens = [], total = hlit + hdist;
          while (lens.length < total) {
            var s = decode(clt);
            if (s < 16) lens.push(s);
            else if (s === 16) { var r1 = 3 + bits(2), prev = lens[lens.length - 1]; while (r1--) lens.push(prev); }
            else if (s === 17) { var r2 = 3 + bits(3); while (r2--) lens.push(0); }
            else { var r3 = 11 + bits(7); while (r3--) lens.push(0); }
          }
          lit = build(lens.slice(0, hlit)); dist = build(lens.slice(hlit));
        } else throw new Error('bad block');
        for (;;) {
          var sym = decode(lit);
          if (sym < 256) push(sym);
          else if (sym === 256) break;
          else {
            sym -= 257;
            var length = LBASE[sym] + bits(LEXT[sym]);
            var ds = decode(dist);
            var d = DBASE[ds] + bits(DEXT[ds]);
            var from = outLen - d;
            if (from < 0) throw new Error('bad distance');
            for (var q = 0; q < length; q++) push(out[from + q]);
          }
        }
      }
      if (last) break;
    }
    return out.subarray(0, outLen);
  }

  function parse(v) { try { return JSON.parse(v); } catch (e) { return null; } }
  function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function conn(s) { return !!(isObj(s) && isObj(s.settings) && String(s.settings.scriptUrl || '').trim()); }
  function realLeads(s) { return (isObj(s) && Array.isArray(s.leads) ? s.leads : []).filter(function (l) { return l && !l.sample; }); }
  function isUntouched(s) {
    if (!isObj(s) || !Array.isArray(s.leads)) return true;
    return !conn(s) && !realLeads(s).length && !(s.outbox || []).length && !(s.contacts || []).length;
  }
  function leadKeys(l) { var ks = ['id:' + l.id]; if (l.sheetId) ks.push('sheet:' + l.sheetId); return ks; }

  function mergeState(oldS, curS) {
    if (!isObj(oldS)) return { state: curS, changed: false };
    if (isUntouched(curS)) {
      var fresh = JSON.parse(JSON.stringify(oldS));
      if (!Array.isArray(fresh.leads)) fresh.leads = [];
      return { state: fresh, changed: true };
    }
    var out = JSON.parse(JSON.stringify(curS)), changed = false;
    out.settings = out.settings || {};
    // Connection: keep one already configured at the new address; otherwise bring the old one over.
    if (!conn(out) && conn(oldS)) {
      out.settings.scriptUrl = oldS.settings.scriptUrl;
      out.settings.syncKey = oldS.settings.syncKey || '';
      changed = true;
    }
    // Other settings: fill only values still at defaults.
    if (isObj(oldS.settings)) {
      [['brokerage', 'McMahan Realty Group'], ['agent', 'Patrick McMahan'], ['policyUrl', '']].forEach(function (p) {
        var k = p[0], d = p[1];
        if ((out.settings[k] == null || out.settings[k] === d) && oldS.settings[k] != null && oldS.settings[k] !== d && oldS.settings[k] !== '') {
          out.settings[k] = oldS.settings[k]; changed = true;
        }
      });
    }
    if ((out.commissionPct == null || out.commissionPct === 2.5) && oldS.commissionPct != null && oldS.commissionPct !== 2.5) { out.commissionPct = oldS.commissionPct; changed = true; }
    // Leads: add old real leads that aren't already here; existing new-address leads win.
    var have = {};
    (out.leads || []).forEach(function (l) { leadKeys(l).forEach(function (k) { have[k] = true; }); });
    var added = 0;
    realLeads(oldS).forEach(function (l) {
      if (leadKeys(l).some(function (k) { return have[k]; })) return;
      out.leads.push(JSON.parse(JSON.stringify(l)));
      leadKeys(l).forEach(function (k) { have[k] = true; });
      added++;
    });
    if (added) changed = true;
    if (oldS.samplesCleared && !out.samplesCleared) { out.samplesCleared = true; out.leads = out.leads.filter(function (l) { return !l.sample; }); changed = true; }
    else if (oldS.samplesHidden && !out.samplesHidden && added) { out.samplesHidden = true; changed = true; }
    // Outbox: union by requestId (or content).
    out.outbox = out.outbox || [];
    var seen = {};
    out.outbox.forEach(function (o) { seen[o && o.requestId ? 'r:' + o.requestId : JSON.stringify(o)] = true; });
    (oldS.outbox || []).forEach(function (o) {
      var k = o && o.requestId ? 'r:' + o.requestId : JSON.stringify(o);
      if (!seen[k]) { out.outbox.push(o); seen[k] = true; changed = true; }
    });
    // Contacts: union by id, then by name+phone.
    out.contacts = out.contacts || [];
    var ck = {};
    out.contacts.forEach(function (c) { ck['i:' + c.id] = true; ck['n:' + (c.name || '') + '|' + (c.phone || '')] = true; });
    (oldS.contacts || []).forEach(function (c) {
      if (!c) return;
      if (ck['i:' + c.id] || ck['n:' + (c.name || '') + '|' + (c.phone || '')]) return;
      out.contacts.push(c); changed = true;
    });
    if (!out.lastSync && oldS.lastSync) { out.lastSync = oldS.lastSync; changed = true; }
    return { state: out, changed: changed };
  }

  function importIdb(dbs) {
    if (!Array.isArray(dbs) || !window.indexedDB) return;
    dbs.forEach(function (d) {
      if (!d || !d.name) return;
      try {
        var open = indexedDB.open(d.name);
        open.onupgradeneeded = function () {
          var db = open.result;
          (d.stores || []).forEach(function (st) {
            if (db.objectStoreNames.contains(st.name)) return;
            var os = db.createObjectStore(st.name, { keyPath: st.keyPath == null ? undefined : st.keyPath, autoIncrement: !!st.autoIncrement });
            (st.indexes || []).forEach(function (ix) { try { os.createIndex(ix.name, ix.keyPath, { unique: !!ix.unique, multiEntry: !!ix.multiEntry }); } catch (e) {} });
          });
        };
        open.onsuccess = function () {
          var db = open.result;
          var names = (d.stores || []).map(function (s) { return s.name; }).filter(function (n) { return db.objectStoreNames.contains(n); });
          if (!names.length) { db.close(); return; }
          var tx = db.transaction(names, 'readwrite');
          (d.stores || []).forEach(function (st) {
            if (names.indexOf(st.name) < 0) return;
            var os = tx.objectStore(st.name);
            (st.entries || []).forEach(function (e) {
              try {
                var g = os.get(e[0]);
                g.onsuccess = function () { if (g.result === undefined) { try { if (os.keyPath == null) os.put(e[1], e[0]); else os.put(e[1]); } catch (x) {} } };
              } catch (x) {}
            });
          });
          tx.oncomplete = function () { db.close(); };
        };
      } catch (e) {}
    });
  }

  function clearFragment() {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  }

  var hash = location.hash || '';
  var m = hash.match(/^#hs-import=([jz])\.([A-Za-z0-9\-_]+)$/);
  if (hash.indexOf('#hs-import') === 0 && !m) { clearFragment(); return; }
  if (!m) return;
  clearFragment();

  var payload = null;
  try {
    var bytes = b64urlDecode(m[2]);
    if (m[1] === 'z') bytes = inflateRaw(bytes);
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) { payload = null; }
  if (!isObj(payload) || !isObj(payload.ls)) return;

  var result = { connection: false, data: false, keptExistingConnection: false };
  try {
    if (localStorage.getItem(MARK_KEY)) return; // already imported once on this device/address
    var ls = payload.ls;
    if (typeof ls[STORE_KEY] === 'string') {
      var oldS = parse(ls[STORE_KEY]);
      var curRaw = localStorage.getItem(STORE_KEY);
      var curS = curRaw ? parse(curRaw) : null;
      var hadConn = conn(curS);
      var merged = mergeState(oldS, curS);
      if (merged.changed && isObj(merged.state)) {
        localStorage.setItem(STORE_KEY, JSON.stringify(merged.state));
        result.data = true;
      }
      if (conn(merged.state)) result.connection = true;
      if (hadConn) result.keptExistingConnection = true;
    }
    Object.keys(ls).forEach(function (k) {
      if (k === STORE_KEY || k === MARK_KEY || k.indexOf(PREFIX) !== 0 || typeof ls[k] !== 'string') return;
      if (localStorage.getItem(k) == null) { localStorage.setItem(k, ls[k]); result.data = true; }
    });
    if (payload.idb) importIdb(payload.idb);
    localStorage.setItem(MARK_KEY, JSON.stringify({ at: new Date().toISOString(), partial: !!payload.partial }));
  } catch (e) { return; }
  window.__hsImportResult = result;
})();
