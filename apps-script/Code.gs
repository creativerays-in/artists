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
 *  2. (Optional) ENQUIRY_EMAIL = where new enquiries should be emailed.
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
  'Motivational Speakers': 'Speakers',
  'Other Acts': 'Speciality Acts'
};

const ENQ_TAB = 'Portal Enquiries';
const LOG_TAB = 'Portal Log';
const CLIENT_TAB = 'Clients';

/* ---------------- Web app entry ---------------- */

function doGet(e) {
  const code = (e && e.parameter && e.parameter.c) ? String(e.parameter.c).trim() : '';
  const client = findClient_(code);
  const t = HtmlService.createTemplateFromFile('Index');
  t.clientCode = code;
  t.clientName = client ? client.name : '';
  t.blocked = REQUIRE_CLIENT_CODE && !client;
  return t.evaluate()
    .setTitle('Creative Rays · Artist Portal')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ---------------- Data for the portal ---------------- */

function getArtists(code) {
  if (REQUIRE_CLIENT_CODE && !findClient_(code)) return [];
  const cache = CacheService.getScriptCache();
  const hit = cache.get('artists_v1');
  if (hit) { log_(code, 'open', ''); return JSON.parse(hit); }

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
      if (!photo) continue;
      const fee = feeRange_(get_(row, h, 'cost range'));
      out.push({
        id: tab.replace(/\W/g, '') + '-' + (r + 1),
        cat: TABS[tab],
        name: displayName_(tab, name, band),
        sub: (tab === 'Singer & Band' && band && name) ? band : '',
        city: get_(row, h, 'city /location').trim(),
        lang: get_(row, h, 'language').replace(/\s*\\\s*/g, ', ').trim(),
        bio: get_(row, h, 'bio').trim(),
        photo: photo,
        videos: parseVideos_(get_(row, h, 'video links')),
        lo: fee ? fee.lo : null,
        hi: fee ? fee.hi : null
      });
    }
  });
  try { cache.put('artists_v1', JSON.stringify(out), 600); } catch (err) {} // 10 min cache
  log_(code, 'open', '');
  return out;
}

/** Small thumbnails for the cards, many at once. Returns {fileId: dataUri}. */
function getThumbs(ids) {
  const cache = CacheService.getScriptCache();
  const res = {};
  const hits = cache.getAll(ids.map(function (id) { return 'th_' + id; }));
  ids.forEach(function (id) {
    if (hits['th_' + id]) { res[id] = hits['th_' + id]; return; }
    try {
      const f = DriveApp.getFileById(id);
      let b = f.getThumbnail();
      if (!b) b = f.getBlob();
      const uri = 'data:' + (b.getContentType() || 'image/png') + ';base64,' + Utilities.base64Encode(b.getBytes());
      res[id] = uri;
      if (uri.length < 95000) cache.put('th_' + id, uri, 21600);
    } catch (err) { res[id] = ''; }
  });
  return res;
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

  if (ENQUIRY_EMAIL) {
    const lines = [
      'New enquiry from the Artist Portal', '',
      'Name: ' + p.name, 'Company: ' + p.company, 'Email: ' + p.email, 'Phone: ' + (p.phone || '-'),
      'Client code: ' + (p.code || '-') + (client ? ' (' + client.name + ')' : ''), '',
      'Event: ' + (p.type || '-'),
      'Dates: ' + (p.start || '-') + (p.end ? ' to ' + p.end + ' (' + p.days + ' days)' : ''),
      'City: ' + (p.city || '-'), '',
      'Artists: ' + artists, '', 'Notes: ' + (p.notes || '-')
    ];
    MailApp.sendEmail({ to: ENQUIRY_EMAIL, subject: 'Portal enquiry: ' + p.company + ' - ' + artists, body: lines.join('\n'), replyTo: p.email });
  }
  return true;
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
  sh.getRange('B2').setValue(PORTAL_URL);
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

/** Run once from the editor if you change the sheet and want the portal to refresh now. */
function clearCache() { CacheService.getScriptCache().remove('artists_v1'); }
