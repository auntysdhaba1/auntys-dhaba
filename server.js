'use strict';
/**
 * Aunty's Dhaba - Token Queue server
 * Zero dependencies. State is kept in a JSON file (DATA_DIR/state.json).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PIN = String(process.env.ADMIN_PIN || '2030');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

// Public address customers will reach the app on, e.g. https://auntys-dhaba.onrender.com
// Used for the QR code so it always points at the live site, never at localhost/LAN.
// A bare host name is accepted too - https:// is added automatically.
const PUBLIC_URL = (function () {
  let v = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (v && !/^https?:\/\//i.test(v)) v = 'https://' + v;
  return v;
})();

const APP_VERSION = 'v2.9.4';
const BUILD_TIME = '20 Dec 2026, 10:30 am IST';
const STAMP = APP_VERSION + ' \u00b7 ' + BUILD_TIME;

const SESSION_MS = 8 * 60 * 60 * 1000; // admin stays logged in 8 hours
const MAX_HISTORY = 400;               // keep 400 closed days

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

function businessDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

/* The QR carries this code. No code, no token - that is what forces a real scan. */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function newEntryCode() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

function codeMatches(given) {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(String(state.entryCode || '')).digest();
  return crypto.timingSafeEqual(a, b);
}

function emptyState() {
  return {
    day: businessDate(),
    isOpen: true,
    paused: false,
    entryCode: newEntryCode(),
    nextNumber: 1,
    currentTokenId: null,
    tokens: [],
    menu: [],
    subzi: { name: '', at: null },
    settings: { rotiLimit: 10 },
    collections: [],
    history: [],
    updatedAt: new Date().toISOString()
  };
}

let state = emptyState();

function loadState() {
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.tokens)) {
      state = Object.assign(emptyState(), parsed);
      if (!Array.isArray(state.history)) state.history = [];
      if (!state.entryCode) state.entryCode = newEntryCode();
      if (!Array.isArray(state.menu)) state.menu = [];
      if (!state.subzi || typeof state.subzi !== 'object') state.subzi = { name: '', at: null };
      if (!state.settings || typeof state.settings !== 'object') state.settings = { rotiLimit: 10 };
      if (typeof state.paused !== 'boolean') state.paused = false;
      if (!Array.isArray(state.collections)) state.collections = [];
      if (!Number.isFinite(Number(state.settings.rotiLimit))) state.settings.rotiLimit = 10;
      state.menu.forEach(function (d) {
        if (typeof d.isRoti !== 'boolean') d.isRoti = false;
        if (typeof d.highlight !== 'boolean') d.highlight = /paneer/i.test(d.name || '');
      });
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('state load failed:', err.message);
  }
}

function saveState() {
  state.updatedAt = new Date().toISOString();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  } catch (err) {
    console.error('state save failed:', err.message);
  }
}

loadState();

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const ACTIVE = new Set(['waiting', 'serving']);

function byNumber(a, b) { return a.number - b.number; }
function isActive(t) { return ACTIVE.has(t.status); }
function activeTokens() { return state.tokens.filter(isActive).sort(byNumber); }
function currentToken() {
  if (!state.currentTokenId) return null;
  const t = state.tokens.find(x => x.id === state.currentTokenId);
  return t && t.status === 'serving' ? t : null;
}
function findToken(id) { return state.tokens.find(t => t.id === id) || null; }

function counters() {
  const c = { waiting: 0, serving: 0, served: 0, skipped: 0, cancelled: 0, total: state.tokens.length };
  for (const t of state.tokens) if (c[t.status] !== undefined) c[t.status]++;
  return c;
}

/** Mark the current token served (if any) and hand the counter to the next waiting one. */
function advance() {
  const cur = currentToken();
  if (cur) { cur.status = 'served'; cur.servedAt = new Date().toISOString(); cur.updatedAt = cur.servedAt; }
  const next = state.tokens.filter(t => t.status === 'waiting').sort(byNumber)[0] || null;
  if (next) {
    next.status = 'serving';
    next.updatedAt = new Date().toISOString();
    state.currentTokenId = next.id;
  } else {
    state.currentTokenId = null;
  }
}

/* ---- menu & orders ---- */

const MAX_DISHES = 120;
const MAX_QTY = 30;

function cleanName(v) {
  const n = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return n.length >= 1 && n.length <= 60 ? n : null;
}

function cleanPrice(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100000) return null;
  return Math.round(n * 100) / 100;
}

function menuForCustomers() {
  return state.menu
    .filter(d => d.available)
    .map(d => ({ id: d.id, name: d.name, price: d.price, isRoti: !!d.isRoti, highlight: !!d.highlight }));
}

function rotiLimit() {
  const n = Number(state.settings && state.settings.rotiLimit);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 10;
}

function rotiCount(items) {
  return (items || []).reduce((n, i) => n + (i.isRoti ? i.qty : 0), 0);
}

/** Turn [{id, qty}] from a customer into a priced snapshot, skipping unknown or sold-out dishes. */
function buildItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const it of raw.slice(0, 80)) {
    const id = String((it && it.id) || '');
    const qty = Math.floor(Number(it && it.qty));
    if (!id || seen.has(id)) continue;
    if (!Number.isFinite(qty) || qty < 1 || qty > MAX_QTY) continue;
    const dish = state.menu.find(d => d.id === id);
    if (!dish || !dish.available) continue;
    seen.add(id);
    out.push({ id: dish.id, name: dish.name, price: dish.price, qty, isRoti: !!dish.isRoti, highlight: !!dish.highlight });
  }
  return out;
}

function orderTotal(items) {
  return Math.round((items || []).reduce((sum, i) => sum + i.price * i.qty, 0) * 100) / 100;
}

function publicToken(t, deviceId) {
  if (!t) return null;
  const active = activeTokens();
  const idx = active.findIndex(x => x.id === t.id);
  return {
    number: t.number,
    status: t.status,
    ahead: idx > 0 ? idx : 0,
    position: idx >= 0 ? idx + 1 : null,
    active: isActive(t),
    items: t.items || [],
    total: t.total || 0,
    orderUpdatedAt: t.orderUpdatedAt || null
  };
}

function customerState(deviceId, code) {
  const cur = currentToken();
  // one token per device per day: any token of today, whatever its status
  const mine = deviceId
    ? state.tokens.filter(t => t.deviceId === deviceId).sort((a, b) => b.number - a.number)[0] || null
    : null;
  return {
    ok: true,
    day: state.day,
    isOpen: state.isOpen,
    paused: !!state.paused,
    nowServing: cur ? cur.number : null,
    waitingCount: state.tokens.filter(t => t.status === 'waiting').length,
    lastIssued: state.tokens.length ? Math.max(...state.tokens.map(t => t.number)) : 0,
    myToken: mine ? publicToken(mine, deviceId) : null,
    scanOk: !!(code && codeMatches(code)),
    canGetToken: !mine && state.isOpen,
    menu: menuForCustomers(),
    subzi: state.subzi,
    rotiLimit: rotiLimit(),
    stamp: STAMP
  };
}

/* ---- history: one compact row per day ---- */

function summariseTokens(tokens, day, extra) {
  const byStatus = { waiting: 0, serving: 0, served: 0, skipped: 0, cancelled: 0 };
  const dishes = {};
  let revenue = 0;
  for (const t of tokens || []) {
    if (byStatus[t.status] === undefined) byStatus[t.status] = 0;
    byStatus[t.status]++;
    if (t.status === 'served') {
      revenue += Number(t.total) || 0;
      for (const it of t.items || []) {
        if (!dishes[it.name]) dishes[it.name] = { qty: 0, revenue: 0 };
        dishes[it.name].qty += it.qty;
        dishes[it.name].revenue += it.qty * it.price;
      }
    }
  }
  return Object.assign({
    day: day,
    total: (tokens || []).length,
    byStatus: byStatus,
    revenue: Math.round(revenue * 100) / 100,
    dishes: dishes
  }, extra || {});
}

function historyRows() {
  const rows = state.history.map(rec => summariseTokens(rec.tokens, rec.day, {
    closedAt: rec.closedAt,
    live: false
  }));
  if (state.tokens.length || state.isOpen) {
    rows.unshift(summariseTokens(state.tokens, state.day, { live: true }));
  }
  return rows;
}

/** Flat list of token records for a date range (newest day first). */
function historyTokenRows(from, to) {
  const out = [];
  const push = (list, day, live) => {
    if (!day || (from && day < from) || (to && day > to)) return;
    for (const t of list || []) {
      out.push({
        day: day,
        live: !!live,
        number: t.number,
        status: t.status,
        total: Number(t.total) || 0,
        special: !!t.special,
        items: (t.items || []).map(i => ({ name: i.name, qty: i.qty, price: i.price })),
        createdAt: t.createdAt || null,
        servedAt: t.servedAt || null
      });
    }
  };
  push(state.tokens, state.day, true);
  for (const rec of state.history) push(rec.tokens, rec.day, false);
  return out;
}

function adminState() {
  const cur = currentToken();
  return {
    ok: true,
    day: state.day,
    today: businessDate(),
    dayIsStale: state.day !== businessDate(),
    isOpen: state.isOpen,
    paused: !!state.paused,
    publicUrl: PUBLIC_URL || null,
    entryCode: state.entryCode,
    nowServing: cur ? { id: cur.id, number: cur.number, since: cur.updatedAt } : null,
    counters: counters(),
    tokens: state.tokens.slice().sort(byNumber).map(t => ({
      id: t.id, number: t.number, status: t.status,
      createdAt: t.createdAt, updatedAt: t.updatedAt,
      items: t.items || [], total: t.total || 0, special: !!t.special
    })),
    menu: state.menu.slice(),
    subzi: state.subzi,
    settings: { rotiLimit: rotiLimit() },
    collections: state.collections.slice().sort((a, b) => (a.day < b.day ? -1 : 1)),
    history: state.history.slice(0, 30),
    stamp: STAMP
  };
}

/* ------------------------------------------------------------------ */
/* admin sessions                                                      */
/* ------------------------------------------------------------------ */

const sessions = new Map();   // token -> expiry ms
const loginAttempts = new Map(); // ip -> {count, firstAt}

function pinMatches(pin) {
  const a = crypto.createHash('sha256').update(String(pin)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PIN).digest();
  return crypto.timingSafeEqual(a, b);
}

function newSession() {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + SESSION_MS);
  return token;
}

function validSession(token) {
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}

function rateLimited(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.firstAt > 10 * 60 * 1000) {
    loginAttempts.set(ip, { count: 1, firstAt: now });
    return false;
  }
  rec.count++;
  return rec.count > 8;
}

/* ------------------------------------------------------------------ */
/* http plumbing                                                       */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

/**
 * Headers applied to every response: no framing, no sniffing, no referrers,
 * and a strict content policy (only our own files may run).
 */
function securityHeaders(res, isHtml) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "object-src 'none'"
    ].join('; ')
  };
  const proto = String(res.__protoHeader || '');
  if (proto === 'https') h['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  if (isHtml) h['Cache-Control'] = 'no-store';
  Object.keys(h).forEach(k => res.setHeader(k, h[k]));
}

function sendJson(res, code, body) {
  const data = JSON.stringify(body);
  securityHeaders(res, false);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store'
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 20000) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath, req) {
  res.__protoHeader = String((req && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  if (rel === '/admin' || rel === '/admin/') rel = '/admin.html';
  const full = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
    securityHeaders(res, path.extname(full) === '.html');
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': path.extname(full) === '.html' ? 'no-store' : 'public, max-age=300'
    });
    res.end(data);
  });
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  return (fwd ? String(fwd).split(',')[0].trim() : req.socket.remoteAddress) || 'unknown';
}

function cleanDevice(id) {
  if (typeof id !== 'string') return null;
  const v = id.replace(/[^A-Za-z0-9_-]/g, '');
  return v.length >= 6 && v.length <= 64 ? v : null;
}

/* ------------------------------------------------------------------ */
/* routes                                                              */
/* ------------------------------------------------------------------ */

async function handle(req, res) {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = url.pathname;
  const method = req.method;

  if (p === '/healthz') return sendJson(res, 200, { ok: true, stamp: STAMP });

  /* ---- customer ---- */

  if (p === '/api/state' && method === 'GET') {
    return sendJson(res, 200, customerState(cleanDevice(url.searchParams.get('device')), url.searchParams.get('k')));
  }

  if (p === '/api/token' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: 'bad_request' }); }
    const device = cleanDevice(body.device);
    if (!device) return sendJson(res, 400, { ok: false, error: 'bad_device', message: 'Refresh the page and try again.' });

    if (!state.isOpen) {
      return sendJson(res, 409, { ok: false, error: 'closed', message: 'The counter is closed for today. Please ask at the counter.' });
    }
    if (state.paused) {
      return sendJson(res, 409, {
        ok: false, error: 'paused',
        message: 'The counter has paused new orders. Please wait a moment and try again.'
      });
    }

    // The code lives inside the QR. Without it there is no token, so a token
    // cannot be taken just by knowing the website address.
    const key = String(body.key || '');
    if (!codeMatches(key)) {
      return sendJson(res, 403, {
        ok: false, error: 'scan_required',
        message: 'Please scan the QR code at the counter to get a token.'
      });
    }

    // one token per device per day, whatever happened to that token
    const existing = state.tokens.find(t => t.deviceId === device);
    if (existing) {
      return sendJson(res, 200, { ok: true, already: true, token: publicToken(existing), state: customerState(device, key) });
    }

    // a token is an order: at least one dish is required
    const items = buildItems(body.items);
    if (!items.length) {
      return sendJson(res, 400, {
        ok: false, error: 'no_items',
        message: state.menu.some(d => d.available)
          ? 'Pick at least one dish from the menu to get a token.'
          : 'The menu is empty right now. Please ask at the counter.'
      });
    }

    const rotis = rotiCount(items);
    if (rotis > rotiLimit()) {
      return sendJson(res, 400, {
        ok: false, error: 'roti_limit',
        message: 'Roti limit is ' + rotiLimit() + ' per token. Please reduce the rotis.'
      });
    }

    const now = new Date().toISOString();
    const token = {
      id: crypto.randomBytes(8).toString('hex'),
      number: state.nextNumber,
      status: 'waiting',
      deviceId: device,
      items: items,
      total: orderTotal(items),
      special: items.some(i => i.highlight),
      createdAt: now,
      updatedAt: now,
      orderUpdatedAt: now
    };
    state.nextNumber++;
    state.tokens.push(token);
    // first token of the day is called automatically
    if (!currentToken()) { token.status = 'serving'; state.currentTokenId = token.id; }
    saveState();
    return sendJson(res, 200, { ok: true, token: publicToken(token), state: customerState(device, key) });
  }

  // add more dishes to the token this phone already holds (same day)
  if (p === '/api/order/add' && method === 'POST') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: 'bad_request' }); }
    const device = cleanDevice(body.device);
    if (!device) return sendJson(res, 400, { ok: false, error: 'bad_device' });
    if (!state.isOpen) return sendJson(res, 409, { ok: false, error: 'closed', message: 'The counter is closed for today.' });
    if (state.paused) {
      return sendJson(res, 409, {
        ok: false, error: 'paused',
        message: 'The counter has paused new orders. Please wait a moment and try again.'
      });
    }
    if (!codeMatches(String(body.key || ''))) {
      return sendJson(res, 403, { ok: false, error: 'scan_required', message: 'Please scan the QR code at the counter.' });
    }

    const token = state.tokens.find(t => t.deviceId === device);
    if (!token) return sendJson(res, 404, { ok: false, error: 'no_token', message: 'You have not taken a token today.' });
    // the order is frozen the moment the token leaves the queue
    if (token.status !== 'waiting' && token.status !== 'serving') {
      return sendJson(res, 409, {
        ok: false, error: 'locked',
        message: 'This token is already ' + token.status + ' - the order cannot be changed. Please ask at the counter.'
      });
    }

    const extra = buildItems(body.items);
    if (!extra.length) return sendJson(res, 400, { ok: false, error: 'no_items', message: 'Pick at least one dish.' });

    const alreadyRotis = rotiCount(token.items);
    const extraRotis = rotiCount(extra);
    if (alreadyRotis + extraRotis > rotiLimit()) {
      const left = Math.max(0, rotiLimit() - alreadyRotis);
      return sendJson(res, 400, {
        ok: false, error: 'roti_limit',
        message: 'Roti limit is ' + rotiLimit() + ' per token - you can add ' + left + ' more.'
      });
    }

    for (const it of extra) {
      const line = (token.items || []).find(x => x.id === it.id);
      if (line) line.qty = Math.min(MAX_QTY, line.qty + it.qty);
      else token.items.push(it);
    }
    token.total = orderTotal(token.items);
    token.special = token.items.some(i => i.highlight);
    token.orderUpdatedAt = new Date().toISOString();
    token.updatedAt = token.orderUpdatedAt;
    saveState();
    return sendJson(res, 200, { ok: true, token: publicToken(token), state: customerState(device, String(body.key)) });
  }

  /* ---- admin ---- */

  if (p === '/api/admin/login' && method === 'POST') {
    const ip = clientIp(req);
    let body;
    try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: 'bad_request' }); }
    if (rateLimited(ip)) return sendJson(res, 429, { ok: false, error: 'too_many', message: 'Too many attempts. Wait 10 minutes.' });
    if (!pinMatches(body.pin == null ? '' : body.pin)) {
      return sendJson(res, 401, { ok: false, error: 'bad_pin', message: 'Wrong PIN.' });
    }
    loginAttempts.delete(ip);
    return sendJson(res, 200, { ok: true, session: newSession(), expiresIn: SESSION_MS });
  }

  if (p.startsWith('/api/admin/')) {
    const token = req.headers['x-admin-token'] || url.searchParams.get('session');
    if (!validSession(String(token || ''))) return sendJson(res, 401, { ok: false, error: 'unauthorized' });
    const session = String(token);

    if (p === '/api/admin/state' && method === 'GET') return sendJson(res, 200, adminState());

    if (p === '/api/admin/history' && method === 'GET') {
      const from = url.searchParams.get('from') || '';
      const to = url.searchParams.get('to') || '';
      const rows = historyRows().filter(r => (!from || r.day >= from) && (!to || r.day <= to));
      return sendJson(res, 200, {
        ok: true,
        today: businessDate(),
        from: from,
        to: to,
        rows: rows,
        tokens: historyTokenRows(from, to),
        stamp: STAMP
      });
    }

    if (p === '/api/admin/logout' && method === 'POST') {
      sessions.delete(session);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST') {
      let body;
      try { body = await readBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: 'bad_request' }); }

      if (p === '/api/admin/serve' || p === '/api/admin/skip' || p === '/api/admin/cancel') {
        const t = findToken(String(body.id || ''));
        if (!t) return sendJson(res, 404, { ok: false, error: 'not_found', message: 'That token no longer exists.' });
        if (!isActive(t)) return sendJson(res, 409, { ok: false, error: 'closed_token', message: 'Token #' + t.number + ' is already ' + t.status + '.' });

        if (p === '/api/admin/serve') {
          if (t.status === 'serving') {
            advance(); // done -> next customer
          } else {
            const cur = currentToken();
            if (cur && cur.id !== t.id) { cur.status = 'served'; cur.servedAt = new Date().toISOString(); cur.updatedAt = cur.servedAt; }
            t.status = 'serving';
            t.updatedAt = new Date().toISOString();
            state.currentTokenId = t.id;
          }
        } else if (p === '/api/admin/skip') {
          t.status = 'skipped';
          t.updatedAt = new Date().toISOString();
          if (state.currentTokenId === t.id) advance();
        } else {
          t.status = 'cancelled';
          t.updatedAt = new Date().toISOString();
          if (state.currentTokenId === t.id) advance();
        }
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/next') {
        advance();
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/close-day') {
        const c = counters();
        state.history.unshift({
          day: state.day,
          closedAt: new Date().toISOString(),
          counters: c,
          lastNumber: state.tokens.length ? Math.max(...state.tokens.map(t => t.number)) : 0,
          tokens: state.tokens.map(t => ({
            number: t.number,
            status: t.status,
            special: !!t.special,
            servedAt: t.servedAt || null,
            total: t.total || 0,
            items: t.items || [],
            createdAt: t.createdAt
          }))
        });
        state.history = state.history.slice(0, MAX_HISTORY);
        state.tokens = [];
        state.currentTokenId = null;
        state.nextNumber = 1;
        state.isOpen = false;
        state.paused = false;
        state.day = businessDate();
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/start-day') {
        state.tokens = [];
        state.currentTokenId = null;
        state.nextNumber = 1;
        state.isOpen = true;
        state.paused = false;
        state.day = businessDate();
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/history/delete') {
        const day = String(body.day || '');
        const numbers = Array.isArray(body.numbers) ? body.numbers.map(Number) : [];
        if (!day || !numbers.length) {
          return sendJson(res, 400, { ok: false, error: 'bad_request', message: 'Pick at least one token to delete.' });
        }

        let removed = 0;
        if (day === state.day) {
          const before = state.tokens.length;
          state.tokens = state.tokens.filter(t => numbers.indexOf(t.number) === -1);
          removed = before - state.tokens.length;
          if (state.currentTokenId && !state.tokens.some(t => t.id === state.currentTokenId)) {
            state.currentTokenId = null;
          }
        } else {
          const rec = state.history.find(r => r.day === day);
          if (!rec) return sendJson(res, 404, { ok: false, error: 'not_found', message: 'That day is not in the history.' });
          const before = rec.tokens.length;
          rec.tokens = rec.tokens.filter(t => numbers.indexOf(t.number) === -1);
          removed = before - rec.tokens.length;
          const c = { waiting: 0, serving: 0, served: 0, skipped: 0, cancelled: 0, total: rec.tokens.length };
          rec.tokens.forEach(t => { if (c[t.status] !== undefined) c[t.status]++; });
          rec.counters = c;
        }

        saveState();
        return sendJson(res, 200, Object.assign(adminState(), { deleted: removed }));
      }

      if (p === '/api/admin/collection') {
        const day = String(body.day || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          return sendJson(res, 400, { ok: false, error: 'bad_day', message: 'Pick the date for this collection.' });
        }
        const upi = Math.max(0, Math.round((Number(body.upi) || 0) * 100) / 100);
        const cash = Math.max(0, Math.round((Number(body.cash) || 0) * 100) / 100);
        let rec = state.collections.find(c => c.day === day);
        if (!rec) {
          rec = { day: day, upi: 0, cash: 0 };
          state.collections.push(rec);
        }
        rec.upi = upi;
        rec.cash = cash;
        rec.updatedAt = new Date().toISOString();
        state.collections = state.collections.filter(c => c.upi > 0 || c.cash > 0);
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/collection/import') {
        const rows = Array.isArray(body.rows) ? body.rows : [];
        if (!rows.length) {
          return sendJson(res, 400, { ok: false, error: 'no_rows', message: 'That file had no day rows in it.' });
        }
        if (rows.length > 2000) {
          return sendJson(res, 400, { ok: false, error: 'too_many', message: 'Please import at most 2000 days at a time.' });
        }

        /* several rows can belong to the same date - add them up, never drop them */
        const byDay = new Map();
        let skipped = 0;
        rows.forEach(r => {
          const day = String((r && r.day) || '');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { skipped++; return; }
          const upi = Math.max(0, Math.round((Number(r.upi) || 0) * 100) / 100);
          const cash = Math.max(0, Math.round((Number(r.cash) || 0) * 100) / 100);
          if (!upi && !cash) { skipped++; return; }
          const cur = byDay.get(day) || { upi: 0, cash: 0 };
          cur.upi += upi;
          cur.cash += cash;
          byDay.set(day, cur);
        });

        let imported = 0;
        byDay.forEach((val, day) => {
          let rec = state.collections.find(c => c.day === day);
          if (!rec) {
            rec = { day: day, upi: 0, cash: 0 };
            state.collections.push(rec);
          }
          rec.upi = Math.round(val.upi * 100) / 100;
          rec.cash = Math.round(val.cash * 100) / 100;
          rec.updatedAt = new Date().toISOString();
          imported++;
        });

        state.collections = state.collections.filter(c => c.upi > 0 || c.cash > 0);
        saveState();
        return sendJson(res, 200, Object.assign(adminState(), { imported: imported, skipped: skipped }));
      }

      if (p === '/api/admin/collection/delete') {
        const day = String(body.day || '');
        state.collections = state.collections.filter(c => c.day !== day);
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/pause') {
        state.paused = !!body.paused;
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/new-code') {
        state.entryCode = newEntryCode();
        saveState();
        return sendJson(res, 200, adminState());
      }

      /* ---- menu management ---- */

      if (p === '/api/admin/subzi') {
        const name = String(body.name == null ? '' : body.name).replace(/\s+/g, ' ').trim();
        if (name.length > 80) return sendJson(res, 400, { ok: false, error: 'bad_subzi', message: 'Keep the subzi name under 80 characters.' });
        state.subzi = { name: name, at: name ? new Date().toISOString() : null };
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/settings') {
        if (body.rotiLimit !== undefined) {
          const n = Number(body.rotiLimit);
          if (!Number.isFinite(n) || n < 0 || n > 99) {
            return sendJson(res, 400, { ok: false, error: 'bad_roti', message: 'Roti limit must be between 0 and 99.' });
          }
          state.settings.rotiLimit = Math.floor(n);
        }
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/menu/add') {
        const name = cleanName(body.name);
        const price = cleanPrice(body.price);
        if (!name) return sendJson(res, 400, { ok: false, error: 'bad_name', message: 'Enter a dish name.' });
        if (price === null) return sendJson(res, 400, { ok: false, error: 'bad_price', message: 'Enter a price of 0 or more.' });
        if (state.menu.length >= MAX_DISHES) return sendJson(res, 400, { ok: false, error: 'menu_full', message: 'Too many dishes on the menu.' });
        state.menu.push({
          id: crypto.randomBytes(5).toString('hex'),
          name: name,
          price: price,
          available: true,
          isRoti: false,
          highlight: /paneer/i.test(name),
          createdAt: new Date().toISOString()
        });
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/menu/update') {
        const dish = state.menu.find(d => d.id === String(body.id || ''));
        if (!dish) return sendJson(res, 404, { ok: false, error: 'not_found' });
        if (body.name !== undefined) {
          const name = cleanName(body.name);
          if (!name) return sendJson(res, 400, { ok: false, error: 'bad_name', message: 'Enter a dish name.' });
          dish.name = name;
        }
        if (body.price !== undefined) {
          const price = cleanPrice(body.price);
          if (price === null) return sendJson(res, 400, { ok: false, error: 'bad_price', message: 'Enter a price of 0 or more.' });
          dish.price = price;
        }
        if (body.available !== undefined) dish.available = !!body.available;
        if (body.isRoti !== undefined) dish.isRoti = !!body.isRoti;
        if (body.highlight !== undefined) dish.highlight = !!body.highlight;
        saveState();
        return sendJson(res, 200, adminState());
      }

      if (p === '/api/admin/menu/delete') {
        const idx = state.menu.findIndex(d => d.id === String(body.id || ''));
        if (idx < 0) return sendJson(res, 404, { ok: false, error: 'not_found' });
        state.menu.splice(idx, 1);
        saveState();
        return sendJson(res, 200, adminState());
      }
    }
    return sendJson(res, 404, { ok: false, error: 'not_found' });
  }

  if (method === 'GET') return serveStatic(res, p, req);
  res.writeHead(405); res.end('Method not allowed');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    console.error('request failed:', err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'server_error' });
    else res.end();
  });
});

server.listen(PORT, () => {
  console.log('Aunty\'s Dhaba token queue ' + STAMP);
  console.log('Customer page : http://localhost:' + PORT + '/');
  console.log('Admin page    : http://localhost:' + PORT + '/admin');
  console.log('Admin PIN     : ' + (process.env.ADMIN_PIN ? 'set from ADMIN_PIN env var' : 'default 2030 (set ADMIN_PIN to change)'));
  console.log('State file    : ' + STATE_FILE);
  console.log('QR points to  : ' + (PUBLIC_URL || 'this server\'s address (set PUBLIC_URL when hosted)'));
});

process.on('SIGTERM', () => { saveState(); server.close(() => process.exit(0)); });
