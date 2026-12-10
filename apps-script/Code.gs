/**
 * CRES Artist Client Portal - Apps Script backend
 * ------------------------------------------------
 * Reads the base artist sheet and serves ONLY client-safe columns.
 * Phone, manager, email, raw cost and remarks never leave this file.
 *
 * Two sheets:
 *  - ARTIST_SHEET_ID : base artist database (read only from here)
 *  - Portal sheet    : the sheet this script is attached to ("CRES Client Portal").
 *                      Enquiries, visit log and client codes are kept here,
 *                      so the artist database stays clean.
 *
 * Setup:
 *  1. ARTIST_SHEET_ID below = base artist sheet.
 *  2. Enquiry emails: put the team's addresses (comma separated) in the portal
 *     sheet's Settings tab, row "Enquiry emails". ENQUIRY_EMAIL below is optional.
 *  3. Deploy > New deployment > Web app
 *       Execute as: Me   |   Who has access: Anyone
 */

const ARTIST_SHEET_ID = '1rXgCfvVnm-Q0N09Hje3Hi3lT9GhspNYRhF0sX4VTOhA'; // base artist sheet
const PORTAL_SHEET_ID = '1LObFowOZ3X4TbUzvdQhFFcgRFpNpFEdCwMCTxxJKqu0'; // "CRES Client Portal" sheet (enquiries, log, clients)
const PORTAL_URL = 'https://script.google.com/macros/s/AKfycbw7EYd6RwDQJ3ViMLr3DVk-_z0Wn5ds08pAu2Xu5Japh-VcGdPflsgQFcz9sIsif1KS/exec';
const ENQUIRY_EMAIL = '';       // e.g. 'sales@creativerays.in' (blank = no email)
const MARKUP = 0.20;            // 20% on top of sheet cost
const REQUIRE_CLIENT_CODE = false; // true = only links with a valid ?c=CODE from the "Clients" tab open

// Sheet tab  ->  category label shown to clients
const TABS = {
  'Emcee': 'Emcees',
  'Singer & Band': 'Singers & Bands',
  'Standup': 'Stand-up',
  'Dance Acts': 'Dance Acts',
  'Motivational Speakers': 'Motivational Speakers',
  'Other Acts': 'Speciality Acts'
};

const ENQ_TAB = 'Portal Enquiries';
const LOG_TAB = 'Portal Log';
const CLIENT_TAB = 'Clients';

/* ---------------- Web app entry ---------------- */

function doGet(e) {
  // 'c' is a reserved Apps Script URL parameter (Google shows a Drive error), so the web app uses ?client=.
  // The GitHub page keeps the short ?c= link and passes it on as ?client=.
  const p = (e && e.parameter) || {};
  const code = String(p.client || p.code || '').trim();
  const client = code ? findClient_(code) : null;
  const blocked = REQUIRE_CLIENT_CODE && !client;
  const boot = {
    code: code,
    name: client ? client.name : '',
    blocked: blocked,
    data: blocked ? [] : artists_()           // artists go inside the page: no second round trip
  };
  // Page logic (App.html) and data are sent base64-encoded and decoded in the browser.
  // Google's HTML cleaner otherwise rewrites HTML snippets inside the JavaScript and breaks it.
  const raw = function (f) { return HtmlService.createTemplateFromFile(f).getRawContent(); };
  const b64 = function (s) { return Utilities.base64Encode(s, Utilities.Charset.UTF_8); };
  const html = raw('Index')
    .replace('__BOOT64__', function () { return b64(JSON.stringify(boot)); })
    .replace('__APP64__', function () { return b64(raw('App')); });
  return HtmlService.createHtmlOutput(html)
    .setTitle('Creative Rays · Artist Portal')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ---------------- Data for the portal ---------------- */

const CACHE_KEY = 'artists_v4';
const CACHE_SECS = 21600;   // 6 hours (max allowed); warmCache keeps it fresh

/** Kept for compatibility: returns the same data the page already has. */
function getArtists(code) {
  if (REQUIRE_CLIENT_CODE && !findClient_(code)) return [];
  return artists_();
}

/** Called by the page after it has drawn, so logging never slows the first view. */
function logOpen(code) { log_(code, 'open', ''); }

/** Cached artist list. Big JSON is split into 90 KB pieces (cache limit is 100 KB per key). */
function artists_() {
  const cache = CacheService.getScriptCache();
  const meta = cache.get(CACHE_KEY + '_n');
  if (meta) {
    const keys = [];
    for (let i = 0; i < +meta; i++) keys.push(CACHE_KEY + '_' + i);
    const parts = cache.getAll(keys);
    if (Object.keys(parts).length === keys.length) {
      try { return JSON.parse(keys.map(function (k) { return parts[k]; }).join('')); } catch (err) {}
    }
  }
  return rebuildArtists_();
}

function rebuildArtists_() {
  const out = buildArtists_();
  const json = JSON.stringify(out);
  const cache = CacheService.getScriptCache();
  const put = {};
  let n = 0;
  for (let i = 0; i < json.length; i += 90000) put[CACHE_KEY + '_' + (n++)] = json.slice(i, i + 90000);
  put[CACHE_KEY + '_n'] = String(n);
  try { cache.putAll(put, CACHE_SECS); } catch (err) {}
  return out;
}

function buildArtists_() {
  const ss = SpreadsheetApp.openById(ARTIST_SHEET_ID);
  const out = [];
  Object.keys(TABS).forEach(function (tab) {
    const sh = ss.getSheetByName(tab);
    if (!sh) return;
    const values = sh.getDataRange().getDisplayValues();
    if (values.length < 2) return;
    const h = headerMap_(values[0]);
    if (h['show to client'] == null) return;          // tab not set up yet
    for (let r = 1; r < values.length; r++) {
      const row = values[r];
      if (String(row[h['show to client']]).toUpperCase() !== 'TRUE') continue;
      const name = cleanName_(get_(row, h, 'name'));
      const band = get_(row, h, 'company/band name').trim();
      if (!name && !band) continue;
      const photo = get_(row, h, 'photo id').trim();
      const bio = get_(row, h, 'bio').trim();
      if (!bio) continue;                            // no bio = not shown to clients
      if (!photo && tab !== 'Motivational Speakers') continue;  // speakers may show without a photo (initials tile)
      const fee = feeRange_(get_(row, h, 'cost range'));
      out.push({
        id: tab.replace(/\W/g, '') + '-' + (r + 1),
        cat: TABS[tab],
        name: displayName_(tab, name, band),
        sub: (tab === 'Singer & Band' && band && name) ? band : '',
        city: get_(row, h, 'city /location').trim(),
        lang: get_(row, h, 'language').replace(/\s*\\\s*/g, ', ').trim(),
        bio: bio,
        photo: photo,
        videos: parseVideos_(get_(row, h, 'video links')),
        lo: fee ? fee.lo : null,
        hi: fee ? fee.hi : null,
        exp: get_(row, h, 'experience').trim(),           // e.g. "15+ years"
        events: get_(row, h, 'approx events').trim(),     // e.g. "2000+ shows"
        rec: String(get_(row, h, 'recommended')).toUpperCase() === 'TRUE',
        ach: get_(row, h, 'achievements').trim(),          // short highlights, e.g. "Padma Shri; Filmfare Award"
        upd: updatedOn_(get_(row, h, 'remark'))           // only the date is sent, never the remark
      });
    }
  });
  return out;
}

/** Small thumbnails for the cards, many at once. Returns {fileId: dataUri}. */
function getThumbs(ids) {
  const cache = CacheService.getScriptCache();
  const res = {};
  const hits = cache.getAll(ids.map(function (id) { return 'th_' + id; }));
  ids.forEach(function (id) {
    if (hits['th_' + id]) { res[id] = hits['th_' + id]; return; }
    res[id] = thumb_(id, cache);
  });
  return res;
}

function thumb_(id, cache) {
  try {
    const f = DriveApp.getFileById(id);
    let b = f.getThumbnail();
    if (!b) b = f.getBlob();
    const uri = 'data:' + (b.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(b.getBytes());
    if (uri.length < 95000) cache.put('th_' + id, uri, CACHE_SECS);
    return uri;
  } catch (err) { return ''; }
}

/**
 * Keeps the portal fast: rebuilds the artist list and pre-loads every thumbnail.
 * Runs on a timer (see installTrigger). Safe to run by hand any time.
 */
function warmCache() {
  const start = Date.now();
  const list = rebuildArtists_();
  const cache = CacheService.getScriptCache();
  const ids = list.map(function (a) { return a.photo; }).filter(String);
  for (let i = 0; i < ids.length; i += 50) {
    if (Date.now() - start > 4.5 * 60 * 1000) break;      // stay under the 6-min limit
    const part = ids.slice(i, i + 50);
    const have = cache.getAll(part.map(function (id) { return 'th_' + id; }));
    part.forEach(function (id) { if (!have['th_' + id]) thumb_(id, cache); });
  }
}

/** Run ONCE from the editor: refreshes the cache every 30 minutes automatically. */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'warmCache') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('warmCache').timeBased().everyMinutes(30).create();
  warmCache();
}

/** Full-size photo for the profile view. */
function getPhoto(id) {
  try {
    const b = DriveApp.getFileById(id).getBlob();
    return 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes());
  } catch (err) { return ''; }
}

/** Track which profile a client opened (optional analytics). */
function logView(code, artistName) { log_(code, 'viewed profile', artistName); }

/* ---------------- Enquiries ---------------- */

function submitEnquiry(p) {
  const ss = portal_();
  let sh = ss.getSheetByName(ENQ_TAB);
  if (!sh) {
    sh = ss.insertSheet(ENQ_TAB);
    sh.appendRow(['Timestamp', 'Client code', 'Client (tab)', 'Name', 'Company', 'Email', 'Phone',
      'Event type', 'Start date', 'End date', 'Days', 'City', 'Artists', 'Notes', 'Status']);
    sh.setFrozenRows(1);
  }
  const client = findClient_(p.code);
  const artists = (p.artists || []).join(', ');
  sh.appendRow([new Date(), p.code || '', client ? client.name : '', p.name, p.company, p.email, p.phone,
    p.type || '', p.start || '', p.end || '', p.days || '', p.city || '', artists, p.notes || '', 'New']);
  log_(p.code, 'enquiry', artists);

  try { mailEnquiry_(p, client, artists); }
  catch (err) { log_(p.code, 'email failed', String(err)); }   // enquiry is already saved; never lose it
  return true;
}

/** Recipients = Settings tab row "Enquiry emails" (comma separated) + ENQUIRY_EMAIL constant. */
function enquiryRecipients_() {
  const list = [];
  if (ENQUIRY_EMAIL) list.push(ENQUIRY_EMAIL);
  const sh = portal_().getSheetByName('Settings');
  if (sh) {
    sh.getDataRange().getValues().forEach(function (r) {
      if (String(r[0]).trim().toLowerCase() === 'enquiry emails') list.push(String(r[1]));
    });
  }
  const seen = {};
  return list.join(',').split(/[,;\s]+/).map(function (e) { return e.trim(); })
    .filter(function (e) { const k = e.toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || seen[k]) return false; seen[k] = 1; return true; });
}

function mailEnquiry_(p, client, artists) {
  const to = enquiryRecipients_();
  if (!to.length) return;
  const esc = function (s) { return String(s == null || s === '' ? '-' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  const dates = (p.start || '-') + (p.end ? ' to ' + p.end + ' (' + p.days + ' days)' : '');
  const rows = [
    ['Artists', artists], ['Name', p.name], ['Company', p.company], ['Email', p.email], ['Phone', p.phone],
    ['Client', (p.code || '-') + (client ? ' (' + client.name + ')' : '')],
    ['Event type', p.type], ['Dates', dates], ['City', p.city], ['Notes', p.notes]
  ];
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' +
    '<h3 style="margin:0 0 10px">New enquiry from the Artist Portal</h3>' +
    '<table cellpadding="6" style="border-collapse:collapse">' +
    rows.map(function (r) {
      return '<tr><td style="border:1px solid #ddd;background:#f6f6f6;font-weight:bold;white-space:nowrap">' + r[0] +
        '</td><td style="border:1px solid #ddd">' + esc(r[1]) + '</td></tr>';
    }).join('') + '</table>' +
    '<p style="color:#777;font-size:12px">All enquiries: Portal Enquiries tab in the CRES Client Portal sheet.</p></div>';
  const text = rows.map(function (r) { return r[0] + ': ' + (r[1] || '-'); }).join('\n');
  const opts = { to: to.join(','), subject: 'New portal enquiry: ' + (p.company || p.name) + ' - ' + artists, body: text, htmlBody: html, name: 'CRES Artist Portal' };
  if (p.email) opts.replyTo = p.email;
  MailApp.sendEmail(opts);
}

/** Run once from the editor after adding emails: sends a test mail + grants the email permission. */
function testEnquiryEmail() {
  const to = enquiryRecipients_();
  if (!to.length) throw new Error('Settings tab mein "Enquiry emails" row khaali hai.');
  mailEnquiry_({ name: 'Test User', company: 'TEST - ignore', email: '', phone: '-', type: 'Corporate', start: '2026-12-20', end: '', city: 'Mumbai', notes: 'Test email from the portal setup.' }, null, 'Test Artist');
  Logger.log('Test email sent to: ' + to.join(', '));
}

/* ---------------- Helpers ---------------- */

function portal_() {
  return PORTAL_SHEET_ID ? SpreadsheetApp.openById(PORTAL_SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

/** Run once from the editor: creates the Clients / Enquiries / Log tabs in the portal sheet. */
function setupPortalSheet() {
  const ss = portal_();
  const make = function (name, hdr) {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.appendRow(hdr); sh.setFrozenRows(1); sh.getRange(1, 1, 1, hdr.length).setFontWeight('bold'); }
    return sh;
  };
  setUrlCell_(ss);
  const c = make(CLIENT_TAB, ['Client name', 'Code', 'Contact person', 'Shared by', 'Active', 'Portal link']);
  c.getRange('E2:E500').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).build());
  c.getRange('F2').setFormula('=ARRAYFORMULA(IF(B2:B="","",Settings!B2&"?c="&B2:B))');
  make(ENQ_TAB, ['Timestamp', 'Client code', 'Client (tab)', 'Name', 'Company', 'Email', 'Phone',
    'Event type', 'Start date', 'End date', 'Days', 'City', 'Artists', 'Notes', 'Status']);
  make(LOG_TAB, ['Timestamp', 'Client code', 'Action', 'Detail']);
  const s1 = ss.getSheetByName('Sheet1');
  if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);
  getArtists('');   // also asks for permission to read the artist sheet
}

function setUrlCell_(ss) {
  let sh = ss.getSheetByName('Settings');
  if (!sh) { sh = ss.insertSheet('Settings'); sh.getRange('A1:B1').setValues([['Setting', 'Value']]).setFontWeight('bold'); }
  sh.getRange('A2').setValue('Portal URL');
  if (String(sh.getRange('B2').getValue()).trim() === '') sh.getRange('B2').setValue(PORTAL_URL);   // keep a custom link (e.g. GitHub Pages)
  if (String(sh.getRange('A3').getValue()).trim() === '') sh.getRange('A3').setValue('Enquiry emails');
}

function headerMap_(hdr) {
  const m = {};
  hdr.forEach(function (v, i) { const k = String(v).trim().toLowerCase(); if (k && m[k] == null) m[k] = i; });
  return m;
}
function get_(row, h, key) { return h[key] == null ? '' : String(row[h[key]] || ''); }

function cleanName_(s) {
  return String(s || '').replace(/\s+/g, ' ')
    .replace(/\(\s*singer\s*\)/i, '').replace(/playback singer/i, '').replace(/,?\s*singer\s*$/i, '')
    .trim();
}
function displayName_(tab, name, band) {
  if ((tab === 'Dance Acts' || tab === 'Other Acts') && band) return band;
  return name || band;
}

/** "6L" -> {lo:7.2L, hi:8L};  "20k" -> {lo:24k, hi:30k}. First amount in the cell is the base. */
/** Date from Remark like "updated on 07/12/2026", "Updated on 10/2026" or "updated on Jan 2025".
 *  Returns "2026-12-07" / "2026-10" / "2025-01", or '' if there is none. Only the date leaves the sheet. */
function updatedOn_(remark) {
  const t = String(remark || '');
  if (!/updated/i.test(t)) return '';
  const pad = function (n) { return ('0' + n).slice(-2); };
  const yr = function (y) { y = +y; return y < 100 ? y + 2000 : y; };
  let m = t.match(/updated\D{0,8}(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/i);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return yr(m[3]) + '-' + pad(m[2]) + '-' + pad(m[1]);
  m = t.match(/updated\D{0,8}(\d{1,2})[\/.\-](\d{4})/i);
  if (m && +m[1] >= 1 && +m[1] <= 12) return m[2] + '-' + pad(m[1]);
  m = t.match(/updated[^a-z0-9]{0,8}(?:on\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*,?\s*(\d{4})/i);
  if (m) return m[2] + '-' + pad('janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 + 1);
  return '';
}

function feeRange_(txt) {
  const m = String(txt || '').toLowerCase().match(/(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|lac|l|k)\b/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const base = /^k/.test(m[2]) ? n * 1000 : n * 100000;
  if (!base) return null;
  const lo = base * (1 + MARKUP);
  const step = lo >= 100000 ? 100000 : 10000;
  let hi = Math.ceil(lo / step) * step;
  if (hi <= lo) hi += step;
  return { lo: Math.round(lo), hi: hi };
}

/** Keeps only links that can play inside the portal. */
function parseVideos_(txt) {
  const out = [];
  String(txt || '').split(/\s+/).forEach(function (u) {
    let m = u.match(/youtu\.be\/([\w-]{11})/) || u.match(/[?&]v=([\w-]{11})/) || u.match(/youtube\.com\/(?:shorts|live|embed)\/([\w-]{11})/);
    if (m) { out.push({ type: 'yt', id: m[1], short: /shorts/.test(u) }); return; }
    m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/);
    if (m) out.push({ type: 'drive', id: m[1] });
  });
  return out;
}

function findClient_(code) {
  if (!code) return null;
  try {
    const sh = portal_().getSheetByName(CLIENT_TAB);
    if (!sh) return null;
    const v = sh.getDataRange().getDisplayValues();
    const h = headerMap_(v[0]);
    for (let i = 1; i < v.length; i++) {
      if (String(v[i][h['code']]).trim().toLowerCase() === String(code).toLowerCase()
          && String(v[i][h['active']] || 'yes').toLowerCase() !== 'no') {
        return { name: v[i][h['client name']] || code };
      }
    }
  } catch (err) {}
  return null;
}

function log_(code, action, detail) {
  try {
    const ss = portal_();
    let sh = ss.getSheetByName(LOG_TAB);
    if (!sh) { sh = ss.insertSheet(LOG_TAB); sh.appendRow(['Timestamp', 'Client code', 'Action', 'Detail']); sh.setFrozenRows(1); }
    sh.appendRow([new Date(), code || '(no code)', action, detail || '']);
  } catch (err) {}
}

/** Run from the editor after changing the sheet, to show the changes right away. */
function refreshNow() { rebuildArtists_(); }
