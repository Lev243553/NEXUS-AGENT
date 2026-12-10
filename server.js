const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const GROSH_KEY = process.env.GROSH_API_KEY;
const GROSH_BASE = process.env.GROSH_BASE_URL || 'https://pay.grosh.me';
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
const DB_FILE = path.join(__dirname, 'subs.json');

if (!GROSH_KEY) {
  console.error('GROSH_API_KEY не задан. Сделай: export GROSH_API_KEY=bhp_...');
  process.exit(1);
}

const PLANS = {
  trial:     { price: 10,   model: 'gemini-3.5-flash-lite',    days: 0,  subscription: false, label: 'Пробник' },
  flashLite: { price: 199,  model: 'grok-composer-2.5-fast',   days: 30, subscription: true,  label: 'Flash Lite' },
  flash:     { price: 499,  model: 'gemini-4-hydrogen-medium', days: 30, subscription: true,  label: 'Flash' },
  darkGpt1:  { price: 999,  model: 'claude-opus-5.5',          days: 30, subscription: true,  label: 'Dark GPT 1' },
  vip:       { price: 2499, model: 'gpt-6.2-astra-ultrafast',  days: 30, subscription: true,  label: 'VIP' }
};

function loadDb() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return { subs: {} }; }
}
function saveDb(db) { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
let db = loadDb();

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function serveStatic(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8'
  };
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleCreatePayment(req, res) {
  const body = await readBody(req);
  const { plan, userId } = body;
  if (!plan || !userId) return json(res, 400, { error: 'plan и userId обязательны' });
  const config = PLANS[plan];
  if (!config) return json(res, 400, { error: 'неизвестный тариф' });

  const endpoint = config.subscription ? '/api/subscriptions' : '/api/payments';
  const payload = JSON.stringify({ plan, userId });
  const requestBody = {
    amountRub: config.price,
    label: `Dark GPT — ${config.label}`,
    payload,
    webhook: `${PUBLIC_URL}/webhook/grosh`,
    success_url: `${PUBLIC_URL}/?paid=1`
  };
  if (config.subscription) {
    requestBody.intervalDays = config.days;
    requestBody.description = `Dark GPT — ${config.label} (${config.days} дней)`;
    requestBody.customerId = userId;
  }

  try {
    const r = await fetch(`${GROSH_BASE}${endpoint}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${GROSH_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return json(res, r.status, data);
    return json(res, 200, {
      url: data.url || data.websiteUrl,
      paymentId: data.paymentId || data.subscriptionId
    });
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
}

async function handleWebhook(req, res) {
  const body = await readBody(req);
  const { paymentId, status, payload, subscriptionId, paidAt } = body;

  if (status !== 'paid') return json(res, 200, { ok: true });

  let parsed = {};
  try { parsed = JSON.parse(payload || '{}'); } catch {}
  const { plan, userId } = parsed;

  if (!userId || !plan || !PLANS[plan]) return json(res, 200, { ok: true, warning: 'unknown payload' });

  const existing = db.subs[userId];
  const paymentKey = subscriptionId || paymentId;
  if (existing && existing.lastPaymentId === paymentKey) {
    return json(res, 200, { ok: true, duplicate: true });
  }

  const now = Date.now();
  const config = PLANS[plan];
  db.subs[userId] = {
    plan,
    model: config.model,
    status: 'active',
    lastPaymentId: paymentKey,
    subscriptionId: subscriptionId || null,
    paidAt: paidAt || new Date(now).toISOString(),
    expiresAt: config.subscription ? now + config.days * 24 * 3600 * 1000 : null,
    updatedAt: now
  };
  saveDb(db);
  console.log(`[webhook] paid: ${userId} → ${plan}`);
  return json(res, 200, { ok: true });
}

function handleStatus(req, res, url) {
  const userId = url.searchParams.get('userId');
  if (!userId) return json(res, 400, { error: 'userId обязателен' });
  const row = db.subs[userId];
  if (!row) return json(res, 200, { plan: null, status: 'inactive' });
  if (row.expiresAt && row.expiresAt < Date.now()) {
    row.status = 'expired';
    saveDb(db);
  }
  return json(res, 200, row);
}

const CLIENT_DIR = __dirname;

function tryServeClient(req, res, url) {
  let filePath = path.join(CLIENT_DIR, url.pathname === '/' ? 'index.html' : url.pathname);
  filePath = path.normalize(filePath);
  if (!filePath.startsWith(CLIENT_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  serveStatic(res, filePath);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  try {
    if (req.method === 'POST' && url.pathname === '/api/create-payment') return await handleCreatePayment(req, res);
    if (req.method === 'POST' && url.pathname === '/webhook/grosh') return await handleWebhook(req, res);
    if (req.method === 'GET' && url.pathname === '/api/status') return handleStatus(req, res, url);
    if (req.method === 'GET') return tryServeClient(req, res, url);
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    console.error('[error]', e);
    json(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`Dark GPT server: http://localhost:${PORT}`);
  console.log(`Public URL: ${PUBLIC_URL}`);
  console.log(`Webhook: ${PUBLIC_URL}/webhook/grosh`);
});