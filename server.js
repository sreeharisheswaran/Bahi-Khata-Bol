'use strict';
/**
 * Bahi-Khata Bol server. Zero npm dependencies: only Node built-ins, so it starts with a bare `node server.js`.
 * No API key is needed to start; optional keys only switch on extras (see .env.example).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Store } = require('./lib/store');
const { handleCommand, buildReminder } = require('./lib/engine');
const { istToday } = require('./lib/parser');
const { status, llmParse, sendWhatsApp } = require('./lib/integrations');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const store = new Store(path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'ledger.json'));
const shopName = () => process.env.SHOP_NAME || '';   // empty = use the per-language default, e.g. "हमारी दुकान"
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

const sendJson = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; if (raw.length > 100e3) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

/** Sends the reminder through WhatsApp Cloud API if configured; otherwise the UI shows a one-tap wa.me link. */
async function deliver(r) {
  const s = await sendWhatsApp(r.phone, r.text);
  return s.sent ? { mode: 'whatsapp-api', sent: true } : { mode: 'link', sent: false, note: s.reason };
}

const routes = {
  'GET /api/health': async () => ({ ok: true, ...status(), customers: store.db.customers.length }),
  'GET /api/state': async () => ({ state: store.snapshot(istToday()), config: { ...status(), shop: shopName() } }),
  'POST /api/command': async body => {
    const result = await handleCommand(store, body, { llm: llmParse, shop: shopName() });
    if (result.reminder) result.delivery = await deliver(result.reminder);
    return { ...result, state: store.snapshot(istToday()) };
  },
  'POST /api/remind': async body => {
    const c = store.customer(body.id);
    if (!c) return { ok: false, error: 'customer not found' };
    const reminder = buildReminder(store, c, istToday(), shopName());
    return { ok: true, reminder, delivery: await deliver(reminder) };
  },
  'POST /api/customer': async body => {
    const c = store.updateCustomer(body.id, body);
    return c ? { ok: true, state: store.snapshot(istToday()) } : { ok: false, error: 'customer not found' };
  },
  'POST /api/demo/seed': async () => { store.seedDemo(istToday()); return { ok: true, state: store.snapshot(istToday()) }; },
  'POST /api/demo/reset': async () => { store.reset(); return { ok: true, state: store.snapshot(istToday()) }; },
};

function serveStatic(req, res) {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.normalize(path.join(PUBLIC, rel === '/' ? 'index.html' : rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname;
  const handler = routes[`${req.method} ${pathname}`];
  if (!handler) return pathname.startsWith('/api/') ? sendJson(res, 404, { ok: false, error: 'unknown endpoint' }) : serveStatic(req, res);
  try {
    sendJson(res, 200, await handler(req.method === 'POST' ? await readJson(req) : {}));
  } catch (e) {
    sendJson(res, 400, { ok: false, error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => console.log(`Bahi-Khata Bol running on http://localhost:${PORT}  (LLM: ${status().llm}, WhatsApp API: ${status().whatsapp})`));
}
module.exports = { server };
