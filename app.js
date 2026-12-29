/* Hearthside CRM Mobile Companion — local-first PWA with optional Google Apps Script sync */
(function () {
  'use strict';

  var STORE_KEY = 'hearthside-mobile-v1';
  var APP_VERSION = '1.0.0';
  var STAGES = ['New', 'Contacted', 'Showing/Active', 'Under Contract', 'Closed'];
  var STAGE_TO_STATUS = { 'New': 'New', 'Contacted': 'Contacted', 'Showing/Active': 'Showing/Consultation', 'Under Contract': 'Under Contract', 'Closed': 'Closed' };
  var DEFAULTS = {
    brokerage: 'McMahan Realty Group',
    agent: 'Patrick McMahan',
    policyUrl: '',
    scriptUrl: '',
    syncKey: ''
  };
  var TEAM = [
    { id: 'team-pat', name: 'Pat McMahan', role: 'Designated Managing Broker · Military Relocation Professional', phone: '618-334-7523', email: 'mcmahanrealtygroup@gmail.com', team: true },
    { id: 'team-eric', name: 'Eric Hubbard', role: 'Broker Associate · Retired Military', phone: '573-462-6697', email: 'homeshubb@gmail.com', team: true }
  ];

  /* ---------- helpers ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function addDays(n, base) { var d = base ? new Date(base + 'T12:00:00') : new Date(); d.setDate(d.getDate() + n); return ymd(d); }
  function parseDate(v) {
    if (!v) return '';
    if (v instanceof Date) return ymd(v);
    v = String(v).trim();
    var m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) { var y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + pad(+m[1]) + '-' + pad(+m[2]); }
    var d = new Date(v);
    return isNaN(d) ? '' : ymd(d);
  }
  function fmtDate(s) { if (!s) return ''; var d = new Date(s + 'T12:00:00'); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  function fmtStamp(iso) { var d = new Date(iso); return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; }
  function money(n, dec) { return (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: dec || 0, maximumFractionDigits: dec || 0 }); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid(p) { return (p || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }
  function digits(p) { return String(p || '').replace(/[^\d+]/g, ''); }
  function stageOf(status) {
    var s = String(status || '').trim().toLowerCase();
    if (s === 'under contract' || s === 'pending') return 'Under Contract';
    if (s === 'closed' || s === 'sold') return 'Closed';
    if (['appointment set', 'showing/consultation', 'showing', 'pre-approved', 'active', 'showing/active', 'listed'].indexOf(s) >= 0) return 'Showing/Active';
    if (['contacted', 'nurture', 'referral'].indexOf(s) >= 0) return 'Contacted';
    return 'New';
  }
  function isInactive(l) { var s = String(l.status || '').toLowerCase(); return s === 'lost' || s === 'test'; }
  function normPriority(p) { p = String(p || '').trim().toLowerCase(); return p === 'hot' ? 'Hot' : p === 'cold' ? 'Cold' : 'Warm'; }

  /* ---------- sample data ---------- */
  function sampleLeads() {
    var t = today();
    var rows = [
      ['S-1001', 'Jordan & Kayla Mitchell', '618-555-0142', 'jordan.mitchell@example.com', 'Buyer', 'PCS Map', 'Scott AFB area', 315000, 'New', 'Hot', -2, 'PCS to Scott Air Force Base in March. Wants 4 bed near base, VA loan pre-approval pending.'],
      ['S-1002', 'Danielle Harper', '618-555-0177', 'danielle.harper@example.com', 'Seller', 'Facebook', 'O\'Fallon, IL', 340000, 'Contacted', 'Warm', -1, 'Thinking about listing in spring. Asked for a home value estimate.'],
      ['S-1003', 'Marcus & Tia Nguyen', '618-555-0119', 'marcus.nguyen@example.com', 'Military PCS', 'PCS Map', 'Mascoutah, IL', 289000, 'Contacted', 'Hot', 0, 'Report date mid-February. Sent BAH estimate and Mascoutah listings.'],
      ['S-1004', 'Robert & Elaine Fischer', '618-555-0163', 'rfischer@example.com', 'Seller', 'Referral', 'Edwardsville, IL', 425000, 'Appointment Set', 'Warm', 0, 'Listing appointment set. Bring CMA and marketing plan.'],
      ['S-1005', 'Alicia Gomez', '314-555-0188', 'alicia.gomez@example.com', 'Buyer', 'Open House', 'Collinsville, IL', 260000, 'Showing/Consultation', 'Warm', 0, 'Toured 3 homes Saturday. Liked the ranch on Main St.'],
      ['S-1006', 'Devon Clarke', '618-555-0135', 'devon.clarke@example.com', 'Investor', 'Website', 'Belleville, IL', 180000, 'Nurture', 'Cold', 1, 'Looking for duplexes under $200k. Check in monthly.'],
      ['S-1007', 'SSgt Tyler Brooks', '618-555-0154', 'tyler.brooks@example.com', 'Military PCS', 'Referral', 'Shiloh, IL', 330000, 'Pre-Approved', 'Hot', 2, 'VA pre-approved. Wants showings next weekend.'],
      ['S-1008', 'Hannah & Luke Petersen', '618-555-0101', 'petersen.hl@example.com', 'Buyer', 'Facebook', 'Troy, IL', 375000, 'Under Contract', 'Hot', 3, 'Under contract. Inspection scheduled; track deadlines.'],
      ['S-1009', 'Priya Shah', '618-555-0190', 'priya.shah@example.com', 'Buyer', 'Website', 'Glen Carbon, IL', 295000, 'New', 'Warm', 5, 'Relocating for work. Wants new construction options.'],
      ['S-1010', 'Greg & Sam Wallace', '618-555-0126', 'wallace.gs@example.com', 'Seller', 'Sign Call', 'Maryville, IL', 310000, 'Closed', 'Warm', '', 'Closed last month. Add to past-client touch plan.']
    ];
    return rows.map(function (r) {
      return {
        id: r[0], sheetId: '', name: r[1], phone: r[2], email: r[3], type: r[4], source: r[5], area: r[6], price: r[7],
        status: r[8], priority: r[9], nextFollowUp: r[10] === '' ? '' : addDays(r[10]), notes: r[11],
        received: addDays(-7), sample: true, pending: false, log: []
      };
    });
  }

  /* ---------- state ---------- */
  var state = load();
  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { s = null; }
    if (!s || !Array.isArray(s.leads)) {
      s = { leads: sampleLeads(), samplesCleared: false, samplesHidden: false, settings: Object.assign({}, DEFAULTS), contacts: [], outbox: [], lastSync: '', commissionPct: 2.5 };
    }
    s.settings = Object.assign({}, DEFAULTS, s.settings || {});
    s.contacts = s.contacts || [];
    s.outbox = s.outbox || [];
    return s;
  }
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { toast('Could not save on this device', true); } }

  function visibleLeads() {
    return state.leads.filter(function (l) { return !(l.sample && (state.samplesCleared || state.samplesHidden)); });
  }
  function findLead(id) { for (var i = 0; i < state.leads.length; i++) if (state.leads[i].id === id) return state.leads[i]; return null; }

  /* ---------- toast ---------- */
  var toastTimer;
  function toast(msg, err) {
    var t = $('#toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 2800);
  }

  /* ---------- navigation ---------- */
  var currentView = 'followups';
  function showView(v) {
    if (['followups', 'lead', 'pipeline', 'brokerage'].indexOf(v) < 0) v = 'followups';
    currentView = v;
    ['followups', 'lead', 'pipeline', 'brokerage'].forEach(function (k) { $('#view-' + k).hidden = k !== v; });
    $$('.tab').forEach(function (b) { b.classList.toggle('active', b.dataset.view === v); });
    if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
    window.scrollTo(0, 0);
    render();
  }
  $$('.tab').forEach(function (b) { b.addEventListener('click', function () { showView(b.dataset.view); }); });
  window.addEventListener('hashchange', function () { showView(location.hash.slice(1)); });

  /* ---------- icons ---------- */
  var I = {
    call: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>',
    text: '<svg viewBox="0 0 24 24"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/></svg>',
    email: '<svg viewBox="0 0 24 24"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5v2z"/></svg>',
    log: '<svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25zM20.7 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>'
  };
  function contactActions(phone, email, cls) {
    var p = digits(phone);
    return '<a class="act" href="tel:' + esc(p) + '"' + (p ? '' : ' aria-disabled="true"') + '>' + I.call + 'Call</a>' +
      '<a class="act" href="sms:' + esc(p) + '"' + (p ? '' : ' aria-disabled="true"') + '>' + I.text + 'Text</a>' +
      '<a class="act" href="mailto:' + esc(email || '') + '"' + (email ? '' : ' aria-disabled="true"') + '>' + I.email + 'Email</a>' + (cls || '');
  }

  /* ---------- FOLLOW-UPS ---------- */
  var fuFilter = 'today';
  var fuQuery = '';
  function dueKind(l) {
    if (!l.nextFollowUp) return 'none';
    var t = today();
    if (l.nextFollowUp < t) return 'over';
    if (l.nextFollowUp === t) return 'today';
    return 'later';
  }
  function followupPool() {
    return visibleLeads().filter(function (l) { return !isInactive(l) && String(l.status).toLowerCase() !== 'closed'; });
  }
  function matchesQuery(l, q) {
    if (!q) return true;
    q = q.toLowerCase();
    return [l.name, l.phone, l.email, l.area, l.notes, l.type, l.source, l.status].some(function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; });
  }
  var PRIO_ORDER = { Hot: 0, Warm: 1, Cold: 2 };
  function renderFollowups() {
    var pool = followupPool();
    var over = pool.filter(function (l) { return dueKind(l) === 'over'; });
    var due = pool.filter(function (l) { return dueKind(l) === 'today'; });
    $('#cntOverdue').textContent = over.length;
    $('#cntToday').textContent = due.length;
    $('#cntAll').textContent = pool.length;
    $('#fuStats').innerHTML =
      '<div class="stat over"><b>' + over.length + '</b><span>Overdue</span></div>' +
      '<div class="stat"><b>' + due.length + '</b><span>Due Today</span></div>' +
      '<div class="stat"><b>' + pool.filter(function (l) { return l.priority === 'Hot'; }).length + '</b><span>Hot Leads</span></div>';
    var badge = $('#tabBadge'); var n = over.length + due.length;
    badge.hidden = n === 0; badge.textContent = n;

    var hasSamples = state.leads.some(function (l) { return l.sample; }) && !state.samplesCleared && !state.samplesHidden;
    $('#sampleBanner').hidden = !hasSamples;

    var list = pool.filter(function (l) {
      var k = dueKind(l);
      if (fuFilter === 'overdue' && k !== 'over') return false;
      if (fuFilter === 'today' && k !== 'today') return false;
      return matchesQuery(l, fuQuery);
    }).sort(function (a, b) {
      var ka = a.nextFollowUp || '9999', kb = b.nextFollowUp || '9999';
      if (ka !== kb) return ka < kb ? -1 : 1;
      return (PRIO_ORDER[a.priority] || 1) - (PRIO_ORDER[b.priority] || 1);
    });

    var el = $('#fuList');
    if (!list.length) {
      var msg = fuQuery ? 'No leads match your search.' : fuFilter === 'overdue' ? 'Nothing overdue. Nice work!' : fuFilter === 'today' ? 'No follow-ups due today.' : 'No active leads yet.';
      el.innerHTML = '<div class="empty"><b>' + esc(msg) + '</b>' + (fuFilter !== 'all' && !fuQuery ? 'Tap <b style="display:inline">All</b> to see every lead, or add one with + Lead.' : 'Add a lead with the + Lead tab.') + '</div>';
      return;
    }
    el.innerHTML = list.map(function (l) {
      var k = dueKind(l);
      var dueTxt = k === 'over' ? 'Overdue · ' + fmtDate(l.nextFollowUp) + ' (' + daysBetween(l.nextFollowUp, today()) + 'd)' :
        k === 'today' ? 'Due today' : k === 'later' ? 'Follow up ' + fmtDate(l.nextFollowUp) : 'No follow-up date set';
      return '<article class="lead p-' + esc(l.priority) + '" data-id="' + esc(l.id) + '">' +
        '<div class="lead-top"><div><div class="lead-name">' + esc(l.name) + '</div>' +
        '<div class="lead-meta">' + esc([l.type, l.source, l.area].filter(Boolean).join(' · ')) + '</div></div>' +
        '<div class="badges"><span class="badge-p ' + esc(l.priority) + '">' + esc(l.priority) + '</span>' +
        (l.sample ? '<span class="tag sample">SAMPLE</span>' : '') + (l.pending ? '<span class="tag pending">Not synced</span>' : '') + '</div></div>' +
        (l.notes ? '<p class="lead-note">' + esc(l.notes) + '</p>' : '') +
        '<div class="due ' + k + '">' + esc(dueTxt) + ' · ' + esc(l.status || 'New') + '</div>' +
        '<div class="actions">' + contactActions(l.phone, l.email) +
        '<button class="act log" data-log="' + esc(l.id) + '">' + I.log + 'Log / Done</button></div>' +
        '</article>';
    }).join('');
  }
  $$('.pill').forEach(function (p) {
    p.addEventListener('click', function () {
      fuFilter = p.dataset.filter;
      $$('.pill').forEach(function (x) { x.classList.toggle('active', x === p); });
      renderFollowups();
    });
  });
  $('#fuSearch').addEventListener('input', function (e) { fuQuery = e.target.value.trim(); renderFollowups(); });
  $('#fuList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-log]'); if (b) openLog(b.dataset.log);
  });
  function clearSamples() {
    state.samplesCleared = true; state.samplesHidden = false;
    state.leads = state.leads.filter(function (l) { return !l.sample; });
    save(); render(); toast('Sample data cleared');
  }
  $('#btnClearSamples').addEventListener('click', clearSamples);
  $('#btnClearSamples2').addEventListener('click', clearSamples);
  $('#btnToggleSamples').addEventListener('click', function () {
    if (state.samplesCleared) { toast('Samples were cleared. Use Restore Sample Data.'); return; }
    state.samplesHidden = !state.samplesHidden; save(); render();
    toast(state.samplesHidden ? 'Sample data hidden' : 'Sample data shown');
  });
  $('#btnRestoreSamples').addEventListener('click', function () {
    state.leads = state.leads.filter(function (l) { return !l.sample; }).concat(sampleLeads());
    state.samplesCleared = false; state.samplesHidden = false; save(); render(); toast('Sample data restored');
  });

  /* ---------- LOG DRAWER ---------- */
  var logLeadId = null;
  var scrim = $('#scrim');
  var openDrawers = [];
  function openDrawer(id) {
    scrim.hidden = false; $('#' + id).hidden = false; openDrawers.push(id); document.body.style.overflow = 'hidden';
  }
  function closeDrawer(id) {
    $('#' + id).hidden = true; openDrawers = openDrawers.filter(function (d) { return d !== id; });
    if (!openDrawers.length) { scrim.hidden = true; document.body.style.overflow = ''; }
  }
  scrim.addEventListener('click', function () { while (openDrawers.length) closeDrawer(openDrawers[openDrawers.length - 1]); $('#installModal').hidden = true; });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { while (openDrawers.length) closeDrawer(openDrawers[openDrawers.length - 1]); $('#installModal').hidden = true; } });

  function segInit(id, onChange) {
    var seg = $('#' + id);
    seg.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-v]'); if (!b) return;
      seg.dataset.value = b.dataset.v;
      $$('button', seg).forEach(function (x) { x.classList.toggle('active', x === b); });
      if (onChange) onChange(b.dataset.v);
    });
  }
  function segSet(id, v) {
    var seg = $('#' + id); seg.dataset.value = v;
    $$('button', seg).forEach(function (x) { x.classList.toggle('active', x.dataset.v === v); });
  }
  ['lType', 'lSource', 'lPriority', 'logAction'].forEach(function (id) { segInit(id); });

  function renderTimeline(l) {
    var ul = $('#logTimeline');
    var items = (l.log || []).slice().sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    if (!items.length) {
      ul.innerHTML = '<li class="empty-log">No activity logged yet.' + (l.notes ? '<br><br><em>Lead notes:</em> ' + esc(l.notes) : '') + '</li>';
      return;
    }
    ul.innerHTML = items.map(function (x) {
      return '<li><time>' + esc(fmtStamp(x.at)) + '</time><strong>' + esc(x.action) + '</strong>' + (x.result ? ' · ' + esc(x.result) : '') +
        (x.note ? '<br>' + esc(x.note) : '') + (x.next ? '<br><span class="muted">Next follow-up: ' + esc(fmtDate(x.next)) + '</span>' : '') + '</li>';
    }).join('');
  }
  function openLog(id) {
    var l = findLead(id); if (!l) return;
    logLeadId = id;
    $('#logTitle').textContent = l.name;
    $('#logSub').textContent = [l.type, l.status, l.priority + ' priority'].filter(Boolean).join(' · ') + (l.sample ? ' · SAMPLE' : '');
    $('#logQuick').innerHTML = contactActions(l.phone, l.email);
    segSet('logAction', 'Called');
    $('#logResult').value = 'Spoke - Interested';
    $('#logNote').value = '';
    $('#logNext').value = addDays(3);
    renderTimeline(l);
    openDrawer('logDrawer');
  }
  $('#logClose').addEventListener('click', function () { closeDrawer('logDrawer'); });
  $('#nextPresets').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-d]'); if (b) $('#logNext').value = addDays(+b.dataset.d);
  });
  function saveLog(complete) {
    var l = findLead(logLeadId); if (!l) return;
    var entry = {
      at: new Date().toISOString(),
      action: $('#logAction').dataset.value,
      result: $('#logResult').value,
      note: $('#logNote').value.trim() + (complete ? ($('#logNote').value.trim() ? ' ' : '') + '(Follow-up completed)' : ''),
      next: $('#logNext').value || ''
    };
    l.log = l.log || []; l.log.push(entry);
    l.nextFollowUp = entry.next;
    l.lastContact = today();
    if (stageOf(l.status) === 'New' && ['Called', 'Texted', 'Emailed', 'Left Voicemail'].indexOf(entry.action) >= 0) l.status = 'Contacted';
    if (entry.result === 'Appointment Set' && stageOf(l.status) !== 'Under Contract' && stageOf(l.status) !== 'Closed') l.status = 'Appointment Set';
    if (!l.sample && state.settings.scriptUrl) {
      queueOp({ op: 'log', requestId: uid('mob'), leadId: l.sheetId || '', name: l.name, phone: l.phone, email: l.email, action: entry.action, result: entry.result, note: entry.note, nextFollowUp: entry.next, status: l.status, at: entry.at });
    }
    save(); closeDrawer('logDrawer'); render();
    toast(complete ? 'Follow-up completed' + (entry.next ? ' · next ' + fmtDate(entry.next) : '') : 'Activity logged');
    flushOutbox();
  }
  $('#btnLogSave').addEventListener('click', function () { saveLog(false); });
  $('#btnLogComplete').addEventListener('click', function () { saveLog(true); });

  /* ---------- ADD LEAD ---------- */
  $('#lNext').value = addDays(1);
  $('#leadForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('#lName').value.trim();
    var err = $('#leadError');
    if (!name) { err.textContent = 'Please enter the lead\'s name.'; err.hidden = false; $('#lName').focus(); return; }
    if (!$('#lPhone').value.trim() && !$('#lEmail').value.trim()) { err.textContent = 'Add a phone number or email so you can follow up.'; err.hidden = false; $('#lPhone').focus(); return; }
    err.hidden = true;
    var lead = {
      id: uid('M'), sheetId: '', name: name, phone: $('#lPhone').value.trim(), email: $('#lEmail').value.trim(),
      type: $('#lType').dataset.value, source: $('#lSource').dataset.value, priority: $('#lPriority').dataset.value,
      area: $('#lArea').value.trim(), price: num($('#lPrice').value) || 0, status: 'New',
      nextFollowUp: $('#lNext').value || today(), notes: $('#lNote').value.trim(), received: today(),
      sample: false, pending: !!state.settings.scriptUrl, log: []
    };
    if (lead.notes) lead.log.push({ at: new Date().toISOString(), action: 'Note', result: '', note: lead.notes, next: lead.nextFollowUp });
    state.leads.unshift(lead);
    if (state.settings.scriptUrl) {
      queueOp({ op: 'addLead', requestId: lead.id, localId: lead.id, name: lead.name, phone: lead.phone, email: lead.email, type: lead.type, source: lead.source, priority: lead.priority, area: lead.area, price: lead.price, notes: lead.notes, nextFollowUp: lead.nextFollowUp, assignedTo: state.settings.agent });
    }
    save();
    $('#leadForm').reset();
    ['lType', 'lSource'].forEach(function (id) { segSet(id, id === 'lType' ? 'Buyer' : 'PCS Map'); });
    segSet('lType', 'Buyer'); segSet('lPriority', 'Warm');
    $('#lNext').value = addDays(1);
    fuFilter = 'all'; $$('.pill').forEach(function (x) { x.classList.toggle('active', x.dataset.filter === 'all'); });
    showView('followups');
    toast(state.settings.scriptUrl ? 'Lead saved · syncing to Google Sheet…' : 'Lead saved to your follow-up queue');
    flushOutbox();
  });

  /* ---------- PIPELINE ---------- */
  function renderPipeline() {
    var leads = visibleLeads().filter(function (l) { return !isInactive(l); });
    var pct = (state.commissionPct || 2.5) / 100;
    var active = leads.filter(function (l) { return stageOf(l.status) !== 'Closed'; });
    var vol = active.reduce(function (s, l) { return s + (l.price || 0); }, 0);
    var closedVol = leads.filter(function (l) { return stageOf(l.status) === 'Closed'; }).reduce(function (s, l) { return s + (l.price || 0); }, 0);
    $('#pipeSummary').innerHTML =
      '<div><b>' + active.length + '</b><span>Active</span></div>' +
      '<div><b>' + money(vol) + '</b><span>Est. Volume</span></div>' +
      '<div><b>' + money(vol * pct) + '</b><span>Est. Comm. @' + (state.commissionPct || 2.5) + '%</span></div>';
    $('#stageStrip').innerHTML = STAGES.map(function (st) {
      return '<div class="stage-chip"><b>' + leads.filter(function (l) { return stageOf(l.status) === st; }).length + '</b><span>' + esc(st) + '</span></div>';
    }).join('');
    $('#pipeGroups').innerHTML = STAGES.map(function (st, idx) {
      var group = leads.filter(function (l) { return stageOf(l.status) === st; }).sort(function (a, b) { return (PRIO_ORDER[a.priority] || 1) - (PRIO_ORDER[b.priority] || 1); });
      var gvol = group.reduce(function (s, l) { return s + (l.price || 0); }, 0);
      return '<div class="stage-group" data-stage="' + esc(st) + '"><div class="stage-head"><h2>' + esc(st) + '</h2><span class="count">' + group.length + (gvol ? ' · ' + money(gvol) : '') + '</span></div>' +
        (group.length ? '<div class="list">' + group.map(function (l) {
          var last = idx === STAGES.length - 1;
          return '<div class="pipe-card p-' + esc(l.priority) + '" data-id="' + esc(l.id) + '"><div class="pipe-info"><div class="lead-name">' + esc(l.name) + (l.sample ? ' <span class="tag sample">SAMPLE</span>' : '') + '</div>' +
            '<div class="lead-meta">' + esc([l.type, l.status, l.area].filter(Boolean).join(' · ')) + '</div></div>' +
            '<div class="pipe-val">' + (l.price ? money(l.price) : '') + '</div>' +
            '<button class="adv" data-adv="' + esc(l.id) + '"' + (last ? ' disabled' : '') + ' aria-label="' + (last ? 'Closed' : 'Advance ' + esc(l.name) + ' to ' + STAGES[idx + 1]) + '">' + (last ? '✓<small>Closed</small>' : '➜<small>' + esc(STAGES[idx + 1].split('/')[0].split(' ')[0]) + '</small>') + '</button></div>';
        }).join('') + '</div>' : '<div class="stage-empty">No leads in this stage.</div>') + '</div>';
    }).join('') + (closedVol ? '<p class="muted small-text center" style="margin-top:14px">Closed volume shown: ' + money(closedVol) + '</p>' : '');
  }
  $('#pipeGroups').addEventListener('click', function (e) {
    var b = e.target.closest('[data-adv]');
    if (!b) {
      var card = e.target.closest('.pipe-card'); if (card) openLog(card.dataset.id);
      return;
    }
    var l = findLead(b.dataset.adv); if (!l) return;
    var idx = STAGES.indexOf(stageOf(l.status));
    if (idx < 0 || idx >= STAGES.length - 1) return;
    var nextStage = STAGES[idx + 1];
    var prev = l.status;
    l.status = STAGE_TO_STATUS[nextStage];
    l.log = l.log || [];
    l.log.push({ at: new Date().toISOString(), action: 'Stage Change', result: prev + ' → ' + l.status, note: '', next: l.nextFollowUp || '' });
    if (nextStage === 'Closed') l.nextFollowUp = '';
    if (!l.sample && state.settings.scriptUrl) queueOp({ op: 'status', requestId: uid('mob'), leadId: l.sheetId || '', name: l.name, phone: l.phone, email: l.email, status: l.status, prevStatus: prev });
    save(); render(); toast(l.name + ' → ' + nextStage);
    flushOutbox();
  });

  /* ---------- BROKERAGE ---------- */
  var LAUNCH_ICONS = {
    doc: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg>',
    map: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>',
    web: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.95a15.7 15.7 0 0 0-1.38-3.56A8 8 0 0 1 18.9 8zM12 4c.83 1.2 1.48 2.53 1.91 4h-3.82c.43-1.47 1.08-2.8 1.91-4zM4.26 14a7.8 7.8 0 0 1 0-4h3.38a16.5 16.5 0 0 0 0 4H4.26zm.84 2h2.95c.32 1.25.78 2.45 1.38 3.56A8 8 0 0 1 5.1 16zm2.95-8H5.1a8 8 0 0 1 4.33-3.56A15.7 15.7 0 0 0 8.05 8zM12 20c-.83-1.2-1.48-2.53-1.91-4h3.82A14 14 0 0 1 12 20zm2.34-6H9.66a14.6 14.6 0 0 1 0-4h4.68a14.6 14.6 0 0 1 0 4zm.23 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8 8 0 0 1-4.33 3.56zM16.36 14a16.5 16.5 0 0 0 0-4h3.38a7.8 7.8 0 0 1 0 4h-3.38z"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M18 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 4h5v8l-2.5-1.5L6 12V4z"/></svg>'
  };
  function renderBrokerage() {
    var policy = state.settings.policyUrl;
    var cards = [
      { t: 'Dotloop', s: 'Transactions & e-sign', u: 'https://www.dotloop.com/', i: 'doc' },
      { t: 'MRG PCS & BAH Map', s: 'Military relocation tools', u: 'https://mrg-pcs-bah-map.netlify.app/', i: 'map' },
      { t: 'patmcmahan.realtor', s: 'McMahan Realty Group site', u: 'https://patmcmahan.realtor', i: 'web' },
      policy ? { t: 'Office Policy Manual', s: 'MRG policies & procedures', u: policy, i: 'book' } : { t: 'Office Policy Manual', s: 'Tap to add link in Settings', i: 'book', unset: true }
    ];
    $('#launchGrid').innerHTML = cards.map(function (c) {
      var inner = '<span class="li">' + LAUNCH_ICONS[c.i] + '</span><span><b>' + esc(c.t) + '</b><small>' + esc(c.s) + '</small></span>';
      return c.unset ? '<button class="launch unset" id="policyUnset" type="button">' + inner + '</button>' :
        '<a class="launch" href="' + esc(c.u) + '" target="_blank" rel="noopener">' + inner + '</a>';
    }).join('');
    var pu = $('#policyUnset'); if (pu) pu.addEventListener('click', function () { openSettings(); $('#setPolicy').focus(); });

    var all = TEAM.concat(state.contacts);
    $('#contactList').innerHTML = all.map(function (c) {
      var initials = c.name.split(/\s+/).map(function (w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
      return '<div class="contact" data-id="' + esc(c.id) + '"><div class="contact-top"><div class="avatar">' + esc(initials) + '</div>' +
        '<div><div class="lead-name">' + esc(c.name) + '</div><div class="lead-meta">' + esc(c.role || '') + '</div>' +
        '<div class="lead-meta">' + esc([c.phone, c.email].filter(Boolean).join(' · ')) + '</div></div>' +
        (c.team ? '' : '<button class="del" data-del="' + esc(c.id) + '">Remove</button>') + '</div>' +
        '<div class="actions">' + contactActions(c.phone, c.email) + '</div></div>';
    }).join('');
    $('#brokerageSub').textContent = state.settings.brokerage + ' · Metro East Illinois';
    $('#brandSub').textContent = state.settings.brokerage;
  }
  $('#contactList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-del]'); if (!b) return;
    state.contacts = state.contacts.filter(function (c) { return c.id !== b.dataset.del; }); save(); renderBrokerage(); toast('Contact removed');
  });
  $('#btnAddContact').addEventListener('click', function () { $('#contactForm').reset(); openDrawer('contactDrawer'); });
  $('#ctClose').addEventListener('click', function () { closeDrawer('contactDrawer'); });
  $('#contactForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var n = $('#ctName').value.trim(); if (!n) { toast('Enter a name', true); return; }
    state.contacts.push({ id: uid('c'), name: n, role: $('#ctRole').value.trim(), phone: $('#ctPhone').value.trim(), email: $('#ctEmail').value.trim() });
    save(); closeDrawer('contactDrawer'); renderBrokerage(); toast('Contact saved');
  });

  /* calculator */
  function calc() {
    var price = num($('#cPrice').value), pct = num($('#cPct').value), split = Math.min(100, Math.max(0, num($('#cSplit').value))), fee = num($('#cFee').value);
    var gross = price * pct / 100;
    var agentShare = gross * split / 100;
    var brokerShare = gross - agentShare;
    var fromAgent = $('#cFeeFromAgent').checked;
    var agent = fromAgent ? agentShare - fee : agentShare;
    var broker = fromAgent ? brokerShare : brokerShare - fee;
    $('#cGross').textContent = money(gross, 2);
    $('#cAgent').textContent = money(agent, 2);
    $('#cBroker').textContent = money(broker, 2);
    $('#cNote').textContent = 'Agent gets ' + split + '% of gross' + (fee ? '; ' + money(fee, 2) + ' fee from ' + (fromAgent ? 'agent' : 'brokerage') + ' share' : '') + '. Estimate only.';
    $$('#splitPresets button').forEach(function (b) { b.classList.toggle('active', +b.dataset.s === split); });
  }
  ['cPrice', 'cPct', 'cSplit', 'cFee'].forEach(function (id) { $('#' + id).addEventListener('input', calc); });
  $('#cFeeFromAgent').addEventListener('change', calc);
  $('#cPrice').addEventListener('blur', function () { var n = num(this.value); if (n) this.value = n.toLocaleString(); });
  $('#splitPresets').addEventListener('click', function (e) { var b = e.target.closest('button[data-s]'); if (b) { $('#cSplit').value = b.dataset.s; calc(); } });

  /* ---------- SETTINGS & SYNC ---------- */
  function openSettings() {
    $('#setUrl').value = state.settings.scriptUrl || '';
    $('#setKey').value = state.settings.syncKey || '';
    $('#setBrokerage').value = state.settings.brokerage || '';
    $('#setPolicy').value = state.settings.policyUrl || '';
    $('#setAgent').value = state.settings.agent || '';
    $('#btnDisconnect').hidden = !state.settings.scriptUrl;
    $('#btnToggleSamples').textContent = state.samplesHidden ? 'Show Samples' : 'Hide Samples';
    renderSyncStatus();
    openDrawer('settingsDrawer');
  }
  function renderSyncStatus(msg, kind) {
    var el = $('#syncStatus');
    el.className = 'sync-status' + (kind ? ' ' + kind : '');
    if (msg) { el.textContent = msg; return; }
    if (!state.settings.scriptUrl) { el.textContent = 'Not connected. Leads and follow-ups are saved on this phone only. Paste your Apps Script Web App URL below to sync with your Hearthside CRM Google Sheet.'; return; }
    el.className = 'sync-status ok';
    el.textContent = 'Connected to Google Sheet' + (state.lastSync ? ' · last sync ' + fmtStamp(state.lastSync) : '') + (state.outbox.length ? ' · ' + state.outbox.length + ' change(s) waiting to sync' : '');
  }
  $('#btnSettings').addEventListener('click', openSettings);
  $('#setClose').addEventListener('click', function () { saveSettingsFields(); closeDrawer('settingsDrawer'); render(); });
  function saveSettingsFields() {
    state.settings.brokerage = $('#setBrokerage').value.trim() || DEFAULTS.brokerage;
    state.settings.policyUrl = $('#setPolicy').value.trim();
    state.settings.agent = $('#setAgent').value.trim();
    save();
  }
  function validUrl(u) { return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/(exec|dev)/.test(u) || /^https:\/\/script\.googleusercontent\.com\//.test(u); }

  function apiGet(params) {
    var u = new URL(state.settings.scriptUrl);
    Object.keys(params || {}).forEach(function (k) { u.searchParams.set(k, params[k]); });
    if (state.settings.syncKey) u.searchParams.set('key', state.settings.syncKey);
    return fetch(u.toString(), { method: 'GET', redirect: 'follow' }).then(function (r) { return r.json(); });
  }
  function apiPost(payload) {
    if (state.settings.syncKey) payload.key = state.settings.syncKey;
    return fetch(state.settings.scriptUrl, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) }).then(function (r) { return r.json(); });
  }
  function queueOp(op) { state.outbox.push(op); save(); }
  var flushing = false;
  function flushOutbox() {
    if (flushing || !state.settings.scriptUrl || !state.outbox.length || !navigator.onLine) return Promise.resolve();
    flushing = true;
    var batch = state.outbox.slice();
    return apiPost({ action: 'batch', ops: batch }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || 'Sync failed');
      var results = res.results || [];
      batch.forEach(function (op, i) {
        var r = results[i] || {};
        state.outbox = state.outbox.filter(function (o) { return o !== op; });
        if (op.op === 'addLead') {
          var l = findLead(op.localId);
          if (l) { l.pending = false; if (r.leadId) { l.sheetId = r.leadId; } }
        }
      });
      // assign sheet ids to queued log/status ops for newly created leads
      state.outbox.forEach(function (o) { if (!o.leadId) { var l = state.leads.filter(function (x) { return x.name === o.name; })[0]; if (l && l.sheetId) o.leadId = l.sheetId; } });
      state.lastSync = new Date().toISOString();
      save(); render();
    }).catch(function (e) {
      toast('Saved on phone · sheet sync pending (' + e.message + ')', true);
    }).then(function () { flushing = false; });
  }
  function pullLeads() {
    return apiGet({ action: 'leads' }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || 'Could not read leads');
      var remote = res.leads || [];
      var localBySheet = {};
      state.leads.forEach(function (l) { if (l.sheetId) localBySheet[l.sheetId] = l; });
      var merged = state.leads.filter(function (l) { return !l.sheetId || l.pending; });
      remote.forEach(function (r) {
        var prev = localBySheet[r.leadId];
        var price = num(r.price);
        merged.push({
          id: 'sheet-' + r.leadId, sheetId: r.leadId, name: r.name || '(no name)', phone: r.phone || '', email: r.email || '',
          type: r.type || '', source: r.source || '', area: r.area || '', price: price || (prev ? prev.price : 0),
          status: r.status || 'New', priority: normPriority(r.priority), nextFollowUp: parseDate(r.nextFollowUp),
          notes: r.notes || '', received: parseDate(r.received), sample: false, pending: false,
          log: (r.log && r.log.length ? r.log : (prev ? prev.log : [])) || []
        });
      });
      state.leads = merged;
      if (remote.length && !state.samplesCleared) state.samplesHidden = true;
      state.lastSync = new Date().toISOString();
      save(); render();
      return remote.length;
    });
  }
  function syncNow(manual) {
    if (!state.settings.scriptUrl) { if (manual) { openSettings(); toast('Add your Apps Script URL in Settings to sync'); } return; }
    var btn = $('#btnSync'); btn.classList.add('spin');
    flushOutbox().then(pullLeads).then(function (n) {
      if (manual) toast('Synced ' + n + ' lead(s) from Google Sheet');
      renderSyncStatus();
    }).catch(function (e) {
      if (manual) toast('Sync failed: ' + e.message, true);
      renderSyncStatus('Sync failed: ' + e.message, 'err');
    }).then(function () { btn.classList.remove('spin'); });
  }
  $('#btnSync').addEventListener('click', function () { syncNow(true); });
  $('#btnTestConn').addEventListener('click', function () {
    var u = $('#setUrl').value.trim();
    if (!validUrl(u)) { renderSyncStatus('That doesn\'t look like an Apps Script Web App URL (https://script.google.com/macros/s/…/exec).', 'err'); return; }
    var prev = state.settings.scriptUrl, prevKey = state.settings.syncKey;
    state.settings.scriptUrl = u; state.settings.syncKey = $('#setKey').value.trim();
    renderSyncStatus('Testing connection…');
    apiGet({ action: 'ping' }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || 'No response');
      renderSyncStatus('Connected ✓ ' + (res.spreadsheet ? 'Sheet: ' + res.spreadsheet + ' · ' : '') + (res.leadCount != null ? res.leadCount + ' leads found' : ''), 'ok');
    }).catch(function (e) {
      renderSyncStatus('Could not connect: ' + e.message + '. Check the deployment is set to "Anyone" and the URL ends in /exec.', 'err');
    }).then(function () { state.settings.scriptUrl = prev; state.settings.syncKey = prevKey; });
  });
  $('#btnSaveSync').addEventListener('click', function () {
    var u = $('#setUrl').value.trim();
    saveSettingsFields();
    if (!u) { toast('Paste your Apps Script URL first', true); return; }
    if (!validUrl(u)) { renderSyncStatus('That doesn\'t look like an Apps Script Web App URL (https://script.google.com/macros/s/…/exec).', 'err'); return; }
    state.settings.scriptUrl = u; state.settings.syncKey = $('#setKey').value.trim(); save();
    $('#btnDisconnect').hidden = false;
    renderSyncStatus('Syncing…');
    syncNow(true);
  });
  $('#btnDisconnect').addEventListener('click', function () {
    state.settings.scriptUrl = ''; state.settings.syncKey = ''; save();
    $('#setUrl').value = ''; $('#btnDisconnect').hidden = true; renderSyncStatus(); toast('Disconnected. Local data kept.');
  });
  $('#btnCopyScript').addEventListener('click', function () {
    fetch('HearthsideMobileSync.gs').then(function (r) { return r.text(); }).then(function (t) {
      return navigator.clipboard.writeText(t);
    }).then(function () { toast('Apps Script copied'); }).catch(function () { window.open('HearthsideMobileSync.gs', '_blank'); });
  });
  window.addEventListener('online', function () { flushOutbox(); });

  /* ---------- INSTALL ---------- */
  var deferredPrompt = null;
  var isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredPrompt = e; maybeBanner(); });
  window.addEventListener('appinstalled', function () { deferredPrompt = null; $('#installBanner').hidden = true; toast('Hearthside installed'); });
  function maybeBanner() {
    if (isStandalone) return;
    var dismissed = 0; try { dismissed = +localStorage.getItem('hearthside-install-dismissed') || 0; } catch (e) {}
    if (dismissed && Date.now() - dismissed < 7 * 86400000) return;
    $('#installBanner').hidden = false;
  }
  function openInstall() {
    $('#instAndroid').hidden = true; $('#instIOS').hidden = true; $('#instOther').hidden = true; $('#instDone').hidden = true;
    if (isStandalone) $('#instDone').hidden = false;
    else if (deferredPrompt) $('#instAndroid').hidden = false;
    else if (isIOS) $('#instIOS').hidden = false;
    else $('#instOther').hidden = false;
    $('#installModal').hidden = false;
  }
  $('#btnInstall').addEventListener('click', function () {
    if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt.userChoice.then(function () { deferredPrompt = null; }); }
    else openInstall();
  });
  $('#instNative').addEventListener('click', function () {
    if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt.userChoice.then(function () { deferredPrompt = null; $('#installModal').hidden = true; }); }
  });
  $('#btnInstallSettings').addEventListener('click', openInstall);
  $('#instClose').addEventListener('click', function () { $('#installModal').hidden = true; });
  $('#installModal').addEventListener('click', function (e) { if (e.target === this) this.hidden = true; });
  $('#btnInstallDismiss').addEventListener('click', function () { $('#installBanner').hidden = true; try { localStorage.setItem('hearthside-install-dismissed', String(Date.now())); } catch (e) {} });
  setTimeout(maybeBanner, 1200);

  /* ---------- render ---------- */
  function render() {
    $('#todayLabel').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    renderFollowups();
    renderPipeline();
    renderBrokerage();
    var hint = $('#leadSyncHint');
    hint.textContent = state.settings.scriptUrl ? 'Saves here and syncs to your connected Hearthside Google Sheet.' : 'Saved on this phone. Connect your Google Sheet in Settings to sync.';
  }

  calc();
  showView((location.hash || '#followups').slice(1));
  if (window.__hsImportResult) {
    var hsImp = window.__hsImportResult; window.__hsImportResult = null;
    setTimeout(function () {
      if (hsImp.connection && !hsImp.keptExistingConnection) toast('Connection transferred');
      else if (hsImp.connection) toast('Your saved phone data was transferred');
      else if (hsImp.data) toast('Your saved phone data was transferred');
    }, 600);
  }
  if (state.settings.scriptUrl) syncNow(false);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW registration failed', e); });
    });
  }
  window.HearthsideMobile = { version: APP_VERSION, state: function () { return state; } };
})();
