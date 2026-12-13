'use strict';

import express from 'express';
import pg from 'pg';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * NEXUS AI STUDIO backend
 * Node.js 20+
 *
 * Required Render environment:
 *   DATABASE_URL
 *   SESSION_SECRET (32+ chars)
 *   CLODEX_API_KEY
 *   GROSH_API_TOKEN
 * Optional:
 *   CLODEX_BASE_URL=https://clodex.xyz/v1
 *   CLODEX_MODEL=gemini-3.1-flash-lite
 *   PUBLIC_URL=https://your-service.onrender.com
 *
 * Dependencies: express, pg
 */


const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const PORT = Number(process.env.PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL;
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const CLODEX_API_KEY = process.env.CLODEX_API_KEY;
const CLODEX_BASE_URL = (process.env.CLODEX_BASE_URL || 'https://clodex.xyz/v1').replace(/\/+$/, '');
const DEFAULT_MODEL = process.env.CLODEX_MODEL || 'gemini-3.1-flash-lite';
const GROSH_API_TOKEN = process.env.GROSH_API_TOKEN;
const GROSH_API_URL = 'https://pay.grosh.me/api';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');

if (!DATABASE_URL) throw new Error('DATABASE_URL is required');
if (SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
if (!CLODEX_API_KEY) throw new Error('CLODEX_API_KEY is required');

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
  max: 8,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

const PLANS = {
  start: { name: 'START', daily: 2, agents: 2, priceRub: 0 },
  go:    { name: 'GO', daily: 5, agents: 2, priceRub: 399 },
  max:   { name: 'MAX', daily: 10, agents: 2, priceRub: 899 }
};

const AGENTS = [
  { id: 'builder', name: 'BUILDER', role: 'Архитектор и разработчик', task: 'За один проход спроектируй и реализуй весь веб-проект. Сам выбери архитектуру, UX, визуальный стиль и напиши полный рабочий HTML, CSS и JavaScript. Обязательно создай index.html. Не добавляй фиктивные кнопки и пустые заглушки.' },
  { id: 'reviewer', name: 'REVIEWER', role: 'Ревьюер и тест-инженер', task: 'Проведи внимательное ревью созданного проекта. Ищи ошибки HTML/CSS/JS, сломанные ссылки, неработающие кнопки, проблемы мобильной адаптации и безопасности. Исправь найденное прямо в файлах. Не переписывай проект без необходимости и не заявляй о тестах, которые не запускал.' }
];

let usdtRubCache = { rate: null, updatedAt: 0 };

async function getUsdtRubRate() {
  // Optional manual override avoids depending on CoinGecko rate limits.
  const configuredRate = Number(process.env.RUB_PER_USDT || '82.44');
  if (Number.isFinite(configuredRate) && configuredRate > 0) {
    usdtRubCache = { rate: configuredRate, updatedAt: Date.now() };
    return configuredRate;
  }

  // Cache aggressively because Render may run several requests close together.
  const cacheTtlMs = 15 * 60_000;
  if (usdtRubCache.rate && Date.now() - usdtRubCache.updatedAt < cacheTtlMs) {
    return usdtRubCache.rate;
  }

  try {
    const response = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=rub',
      { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }
    );

    if (!response.ok) {
      if (usdtRubCache.rate && Date.now() - usdtRubCache.updatedAt < 24 * 60 * 60_000) {
        return usdtRubCache.rate;
      }
      throw new Error(`CoinGecko ограничил запрос курса (HTTP ${response.status}). Задайте RUB_PER_USDT в Render Environment.`);
    }

    const body = await response.json();
    const rate = Number(body && body.tether && body.tether.rub);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('CoinGecko вернул некорректный курс USDT/RUB');

    usdtRubCache = { rate, updatedAt: Date.now() };
    return rate;
  } catch (error) {
    if (usdtRubCache.rate && Date.now() - usdtRubCache.updatedAt < 24 * 60 * 60_000) {
      return usdtRubCache.rate;
    }
    throw error;
  }
}

function rubToUsdt(rubles, rate) {
  return Number((rubles / rate).toFixed(2));
}

function sign(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('hex');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function getOrCreateUser(req, res) {
  const raw = req.cookies && req.cookies.nexus_sid;
  if (raw) {
    const split = raw.lastIndexOf('.');
    if (split > 0) {
      const id = raw.slice(0, split);
      const signature = raw.slice(split + 1);
      if (/^[0-9a-f-]{36}$/i.test(id) && safeEqual(signature, sign(id))) return id;
    }
  }

  const id = crypto.randomUUID();
  const token = `${id}.${sign(id)}`;
  res.append('Set-Cookie',
    `nexus_sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`
  );
  return id;
}

// Minimal cookie parser; no extra dependency required.
app.use((req, _res, next) => {
  req.cookies = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0) {
      const key = part.slice(0, index).trim();
      const value = part.slice(index + 1).trim();
      try { req.cookies[key] = decodeURIComponent(value); } catch { /* ignore malformed cookie */ }
    }
  }
  next();
});

// Keep webhook body raw if a future verified Grosh webhook integration is added.
// No webhook is allowed to activate paid plans in this version.
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  req.userId = getOrCreateUser(req, res);
  next();
});

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function getPaymentsSchema() {
  const result = await pool.query("SELECT column_name, data_type, udt_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='nexus_payments' ORDER BY ordinal_position");
  return result.rows;
}

async function initializeDatabase() {
  await pool.query(`CREATE TABLE IF NOT EXISTS nexus_users (id UUID PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'start' CHECK (plan IN ('start','go','max')), plan_expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS nexus_usage (user_id UUID NOT NULL REFERENCES nexus_users(id) ON DELETE CASCADE, usage_date DATE NOT NULL DEFAULT CURRENT_DATE, request_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, usage_date))`);
  // Migrate databases where nexus_usage already existed without request_count.
  await pool.query(`ALTER TABLE nexus_usage ADD COLUMN IF NOT EXISTS request_count INTEGER NOT NULL DEFAULT 0`);
  await pool.query(`CREATE TABLE IF NOT EXISTS nexus_projects (id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES nexus_users(id) ON DELETE CASCADE, name TEXT NOT NULL, files JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS nexus_payments (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID, plan TEXT, amount_rub INTEGER, amount_usd NUMERIC(18,2), amount_usdt NUMERIC(18,2), usdt_rub_rate NUMERIC(18,6), provider_payment_id TEXT, payment_url TEXT, status TEXT DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT NOW())`);
  const additions = [["id","UUID"],["payment_id","TEXT"],["user_id","UUID"],["plan","TEXT"],["amount_rub","INTEGER"],["amount_usd","NUMERIC(18,2)"],["amount_usdt","NUMERIC(18,2)"],["usdt_rub_rate","NUMERIC(18,6)"],["provider_payment_id","TEXT"],["payment_url","TEXT"],["status","TEXT DEFAULT 'pending'"],["created_at","TIMESTAMPTZ DEFAULT NOW()"]];
  for (const [name, definition] of additions) await pool.query(`ALTER TABLE nexus_payments ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
  let columns = await getPaymentsSchema();
  for (const name of ["id","payment_id"]) {
    const column = columns.find(item => item.column_name === name);
    if (!column) continue;
    const value = column.udt_name === "uuid" ? "gen_random_uuid()" : "gen_random_uuid()::text";
    await pool.query(`UPDATE nexus_payments SET ${name}=${value} WHERE ${name} IS NULL`);
    if (!column.column_default) await pool.query(`ALTER TABLE nexus_payments ALTER COLUMN ${name} SET DEFAULT ${value}`);
  }
  await pool.query("CREATE INDEX IF NOT EXISTS nexus_payments_user_created_idx ON nexus_payments(user_id, created_at DESC)");
}

async function insertCompatiblePayment(v) {
  const columns = await getPaymentsSchema();
  const values = { id:v.paymentId, payment_id:v.paymentId, user_id:v.userId, plan:v.plan, amount_rub:v.amountRub, amount_usd:v.amountUsdt, amount_usdt:v.amountUsdt, usdt_rub_rate:v.rate, provider_payment_id:v.providerPaymentId || v.paymentId, payment_url:v.paymentUrl, status:"pending", created_at:new Date() };
  const casts = { uuid:"uuid", text:"text", varchar:"text", bpchar:"text", int2:"smallint", int4:"integer", int8:"bigint", numeric:"numeric", float4:"real", float8:"double precision", timestamptz:"timestamptz", timestamp:"timestamp", date:"date", bool:"boolean" };
  const names=[], expressions=[], params=[], missing=[];
  for (const c of columns) {
    if (!Object.prototype.hasOwnProperty.call(values,c.column_name)) { if(c.is_nullable==="NO" && !c.column_default) missing.push(c.column_name); continue; }
    const value=values[c.column_name], cast=casts[c.udt_name];
    if(value===undefined || !cast) { if(c.is_nullable==="NO" && !c.column_default) missing.push(c.column_name); continue; }
    params.push(value); names.push(c.column_name); expressions.push(`$${params.length}::${cast}`);
  }
  if(missing.length) throw new Error(`Неизвестные обязательные поля nexus_payments: ${missing.join(", ")}. Включите DB_SCHEMA_DEBUG=true и откройте /api/debug/db-schema`);
  if(!names.includes("user_id") || !names.includes("plan")) throw new Error("В nexus_payments отсутствуют поля user_id или plan");
  await pool.query(`INSERT INTO nexus_payments (${names.join(",")}) VALUES (${expressions.join(",")})`,params);
}
async function ensureUser(userId) {
  await pool.query('INSERT INTO nexus_users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [userId]);
}

async function getUserPlan(userId) {
  const result = await pool.query(
    `SELECT plan, plan_expires_at FROM nexus_users WHERE id = $1`,
    [userId]
  );
  if (!result.rowCount) return 'start';
  const row = result.rows[0];
  if (row.plan !== 'start' && row.plan_expires_at && new Date(row.plan_expires_at) <= new Date()) {
    await pool.query(`UPDATE nexus_users SET plan='start', plan_expires_at=NULL WHERE id=$1`, [userId]);
    return 'start';
  }
  return PLANS[row.plan] ? row.plan : 'start';
}

async function callClodex(messages, options = {}) {
  const model = options.model || DEFAULT_MODEL;
  const startedAt = Date.now();
  console.log(`[CLODEx] request start model=${model} timeoutMs=${options.timeoutMs ?? 120_000}`);
  let response;
  try { response = await fetch(`${CLODEX_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${CLODEX_API_KEY}`,
      'content-type': 'application/json',
      accept: 'application/json'
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: options.temperature ?? 0.35,
      max_tokens: options.max_tokens ?? 7000
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000)
  }); } catch (error) {
    console.error(`[CLODEx] request failed model=${model} elapsedMs=${Date.now()-startedAt} error=${error.name}: ${error.message}`);
    throw error;
  }
  console.log(`[CLODEx] response model=${model} status=${response.status} elapsedMs=${Date.now()-startedAt}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error?.message || data.message || `CLODEx вернул HTTP ${response.status}`;
    throw new Error(message);
  }
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('CLODEx вернул пустой ответ');
  return content.trim();
}

async function testClodexOnStartup() {
  const startedAt = Date.now();
  console.log(`[CLODEx TEST] Запуск проверки модели ${DEFAULT_MODEL}...`);
  try {
    const answer = await callClodex(
      [
        { role: 'system', content: 'Ты проверяешь доступность модели. Ответь строго одним словом: NEXUS_OK' },
        { role: 'user', content: 'Проверка соединения. Ответь NEXUS_OK.' }
      ],
      { model: DEFAULT_MODEL, temperature: 0, max_tokens: 16, timeoutMs: 30000 }
    );
    const elapsed = Date.now() - startedAt;
    const passed = answer.trim().includes('NEXUS_OK');
    console.log(`[CLODEx TEST] ${passed ? 'PASS' : 'UNEXPECTED RESPONSE'} | model=${DEFAULT_MODEL} | HTTP=200 | ${elapsed}ms | ответ=${JSON.stringify(answer.slice(0, 160))}`);
  } catch (error) {
    const elapsed = Date.now() - startedAt;
    console.error(`[CLODEx TEST] FAIL | model=${DEFAULT_MODEL} | ${elapsed}ms | ${error.name}: ${error.message}`);
  }
}

function extractJson(text) {
  const cleaned = String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  try { return JSON.parse(cleaned); } catch { /* search for a JSON object inside the response */ }

  // Find balanced JSON objects without being confused by braces inside code strings.
  for (let start = cleaned.indexOf('{'); start >= 0; start = cleaned.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try {
          const parsed = JSON.parse(cleaned.slice(start, i + 1));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        } catch { /* try the next object */ }
        break;
      }
    }
  }
  throw new Error('Модель вернула некорректный или обрезанный JSON. Повторите запуск.');
}

function normalizeFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    throw new Error('В ответе проекта отсутствует объект files');
  }
  const output = {};
  for (const [filename, content] of Object.entries(files)) {
    if (typeof filename !== 'string' || typeof content !== 'string') continue;
    const cleanName = filename.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanName || cleanName.includes('..') || cleanName.length > 180) continue;
    output[cleanName] = content.slice(0, 500_000);
  }
  if (!Object.keys(output).length) throw new Error('Проект не содержит файлов');
  return output;
}

async function runAgent(agent, prompt, context, previous) {
  const isDirector = agent.id === 'director';
  const isProgrammer = agent.id === 'programmer';

  const system = [
    `Ты агент ${agent.name} (${agent.role}) в NEXUS AI STUDIO.`,
    agent.task,
    isDirector
      ? 'Ты только руководишь проектом: анализируй запрос и составляй конкретный технический план. НЕ пиши код и НЕ создавай файлы.'
      : 'Работай над общим веб-проектом. Создавай или изменяй файлы по плану Director и сохраняй полезные решения предыдущих агентов.',
    'Не выдумывай выполненные тесты.',
    'Твой ответ обязан быть одним корректным JSON-объектом. Никакого Markdown и текста до или после JSON.',
    'Все значения JSON должны быть корректно экранированы. Переводы строк внутри строк JSON записывай как \\n.',
    'Не обрывай JSON. Если ответ не помещается, сокращай комментарии и реализацию, но обязательно закрывай все строки, массивы и объекты.'
  ].join('\n');

  const schema = isDirector
    ? '{"summary":"краткое описание задачи","plan":"подробный технический план реализации","files":{}}'
    : '{"summary":"краткий итог работы","files":{"index.html":"полный код HTML","style.css":"полный код CSS","script.js":"полный код JavaScript"}}';

  const user = [
    `ИСХОДНЫЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ:\n${prompt}`,
    `ТЕХНИЧЕСКИЙ КОНТЕКСТ:\n${context}`,
    previous ? `ПРЕДЫДУЩИЙ КОНТЕКСТ КОМАНДЫ:\n${previous}` : '',
    isDirector
      ? 'Составь последовательный план: цель, структура страниц и файлов, функции, дизайн, логика, проверки. Не возвращай код. Поле files оставь пустым объектом.'
      : isProgrammer
        ? 'Ты главный разработчик. Создай рабочую основу проекта и обязательно верни index.html. При необходимости добавь style.css, script.js и другие файлы. Код должен быть полным, но без лишних комментариев и повторов. Все файлы передавай строковыми значениями внутри files.'
        : 'Реализуй свою часть проекта. Возвращай полный текст каждого созданного или изменённого файла. Если изменений не требуется, верни пустой объект files. Не удаляй нужные файлы предыдущих агентов.',
    `ФОРМАТ ОТВЕТА (строго JSON): ${schema}`,
    'Не используй Markdown fences. Не добавляй пояснения вне JSON.'
  ].filter(Boolean).join('\n\n');

  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];

  const validate = (raw) => {
    const parsed = extractJson(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Ответ не является JSON-объектом');
    }
    if (typeof parsed.summary !== 'string') parsed.summary = '';
    if (isDirector) {
      if (typeof parsed.plan !== 'string' || !parsed.plan.trim()) {
        throw new Error('Director не вернул технический план');
      }
      parsed.files = {};
      return parsed;
    }
    if (!parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) {
      throw new Error('В JSON отсутствует объект files');
    }

    const cleanFiles = {};
    for (const [filename, content] of Object.entries(parsed.files)) {
      if (typeof filename !== 'string' || typeof content !== 'string') continue;
      const cleanName = filename.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!cleanName || cleanName.includes('..') || cleanName.length > 180) continue;
      cleanFiles[cleanName] = content.slice(0, 500_000);
    }
    if (isProgrammer && !Object.keys(cleanFiles).length) {
      throw new Error('Programmer вернул пустой files или не вернул ни одного текстового файла');
    }
    parsed.files = cleanFiles;
    return parsed;
  };

  const maxTokens = isProgrammer ? 9000 : 2800;
  let raw = await callClodex(messages, {
    max_tokens: maxTokens,
    temperature: 0.15
  });

  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return validate(raw);
    } catch (error) {
      lastError = error;
      if (attempt === 1) break;

      const repairPrompt = [
        `ПРЕДЫДУЩИЙ ОТВЕТ НЕ ПРОШЁЛ ПРОВЕРКУ: ${error.message}`,
        isDirector
          ? 'Сгенерируй заново только валидный JSON вида {"summary":"...","plan":"подробный план","files":{}}. План обязателен. Не пиши код.'
          : isProgrammer
            ? 'Исправь ответ программиста. Верни только валидный JSON вида {"summary":"...","files":{"index.html":"полный код HTML","style.css":"полный код CSS","script.js":"полный код JavaScript"}}. Обязательно сохрани хотя бы один непустой файл и обязательно index.html. Не оборачивай JSON в Markdown. Все кавычки и переносы строк внутри кода корректно экранируй.'
            : 'Исправь ответ агента. Верни только валидный JSON вида {"summary":"...","files":{"путь/к/файлу":"полное содержимое"}}. Если изменений не нужно, используй "files":{}. Не добавляй текст вне JSON.',
        'Не объясняй ошибку и не пересказывай задачу. Верни исправленный JSON целиком.'
      ].join('\n');

      raw = await callClodex([
        ...messages,
        { role: 'assistant', content: raw.slice(0, 30000) },
        { role: 'user', content: repairPrompt }
      ], {
        max_tokens: maxTokens,
        temperature: 0.05
      });
    }
  }

  throw new Error(
    `Агент ${agent.name}: не удалось получить корректный JSON после 3 попыток. ${lastError?.message || 'Неизвестная ошибка'}. Попробуйте сократить запрос.`
  );
}
async function generateProject(prompt, allowedAgents) {
  let files = {};
  let summary = '';
  let plan = '';
  let previous = '';

  for (const agent of allowedAgents) {
    const result = await runAgent(
      agent,
      prompt,
      'Стек: адаптивный frontend HTML/CSS/JavaScript. Серверные API добавляй только если они прямо нужны запросу.',
      previous
    );

    if (agent.id === 'director') {
      plan = result.plan;
      summary = result.summary || summary;
    } else {
      if (result.files && Object.keys(result.files).length) {
        files = { ...files, ...normalizeFiles(result.files) };
      }
      summary = result.summary || summary;
    }

    previous = JSON.stringify({
      directorPlan: plan,
      summary,
      files: Object.fromEntries(Object.entries(files).map(([name, value]) => [name, value.slice(0, 12000)]))
    }).slice(0, 30000);
  }

  if (!files['index.html']) {
    throw new Error('Команда не создала index.html. Проверьте, что выбран PROGRAMMER, и попробуйте ещё раз.');
  }

  return { summary, plan, files };
}
function buildPreviewDocument(files) {
  const entries = Object.entries(files || {});
  const findFile = (name) => files[name] || entries.find(([key]) => key.split('/').pop() === name)?.[1] || '';
  let html = findFile('index.html');
  if (!html) throw new Error('В проекте отсутствует index.html');

  const css = findFile('style.css');
  const js = findFile('script.js');
  const styleTag = css ? `<style>\n${css.replace(/<\\/style/gi, '<\\\\/style')}\n</style>` : '';
  const scriptTag = js ? `<script>\n${js.replace(/<\\/script/gi, '<\\\\/script')}\n<\\/script>` : '';

  // Generated projects are stored as source files. Inline their main assets so
  // the preview works independently of relative paths and browser base URLs.
  html = html.replace(/<link\\b[^>]*href=["'][^"']*style\\.css[^"']*["'][^>]*>/gi, '');
  html = html.replace(/<script\\b[^>]*src=["'][^"']*script\\.js[^"']*["'][^>]*>\\s*<\\/script>/gi, '');
  if (styleTag) {
    if (/<\\/head>/i.test(html)) html = html.replace(/<\\/head>/i, `${styleTag}\\n</head>`);
    else html = `${styleTag}\\n${html}`;
  }
  if (scriptTag) {
    if (/<\\/body>/i.test(html)) html = html.replace(/<\\/body>/i, `${scriptTag}\\n</body>`);
    else html += scriptTag;
  }
  return html;
}

app.get('/preview/:id', asyncRoute(async (req, res) => {
  const result = await pool.query(
    'SELECT files FROM nexus_projects WHERE id=$1 AND user_id=$2',
    [req.params.id, req.userId]
  );
  if (!result.rowCount) return res.status(404).type('text').send('Проект не найден');
  res.set('Cache-Control', 'no-store');
  res.type('html').send(buildPreviewDocument(result.rows[0].files));
}));

async function reserveDailyRequest(userId, plan) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO nexus_users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [userId]);

    const planResult = await client.query(
      `SELECT plan, plan_expires_at FROM nexus_users WHERE id=$1 FOR UPDATE`,
      [userId]
    );
    let currentPlan = planResult.rows[0]?.plan || 'start';
    const expires = planResult.rows[0]?.plan_expires_at;
    if (currentPlan !== 'start' && expires && new Date(expires) <= new Date()) {
      currentPlan = 'start';
      await client.query(`UPDATE nexus_users SET plan='start', plan_expires_at=NULL WHERE id=$1`, [userId]);
    }

    const config = PLANS[currentPlan] || PLANS.start;
    const usage = await client.query(
      `INSERT INTO nexus_usage (user_id, usage_date, request_count)
       VALUES ($1, CURRENT_DATE, 0)
       ON CONFLICT (user_id, usage_date) DO UPDATE SET request_count=nexus_usage.request_count
       RETURNING request_count`,
      [userId]
    );

    if (usage.rows[0].request_count >= config.daily) {
      await client.query('ROLLBACK');
      return { ok: false, plan: currentPlan, used: usage.rows[0].request_count, limit: config.daily };
    }

    const updated = await client.query(
      `UPDATE nexus_usage SET request_count=request_count+1
       WHERE user_id=$1 AND usage_date=CURRENT_DATE
       RETURNING request_count`,
      [userId]
    );
    await client.query('COMMIT');
    return { ok: true, plan: currentPlan, used: updated.rows[0].request_count, limit: config.daily };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

app.get('/api/debug/db-schema', asyncRoute(async (_req, res) => {
  if (String(process.env.DB_SCHEMA_DEBUG || '').toLowerCase() !== 'true') return res.status(404).json({ error: 'Not found' });
  const columns = await getPaymentsSchema();
  res.set('Cache-Control', 'no-store');
  res.json({ table: 'public.nexus_payments', columns });
}));
app.get(['/health', '/api/health'], asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true, service: 'NEXUS AI STUDIO', timestamp: new Date().toISOString() });
}));

app.get('/api/billing/me', asyncRoute(async (req, res) => {
  await ensureUser(req.userId);
  const plan = await getUserPlan(req.userId);
  const usage = await pool.query(
    `SELECT request_count FROM nexus_usage WHERE user_id=$1 AND usage_date=CURRENT_DATE`,
    [req.userId]
  );
  res.json({
    plan,
    used: usage.rows[0]?.request_count || 0,
    dailyLimit: PLANS[plan].daily,
    agents: PLANS[plan].agents
  });
}));

app.get('/api/billing/rate', asyncRoute(async (_req, res) => {
  const rate = await getUsdtRubRate();
  res.json({
    base: 'USDT',
    quote: 'RUB',
    rate,
    source: 'Фиксированный курс (82.44 RUB за USDT), можно переопределить через Render Environment',
    updatedAt: new Date(usdtRubCache.updatedAt).toISOString()
  });
}));

app.post('/api/billing/checkout', asyncRoute(async (req, res) => {
  if (!GROSH_API_TOKEN) return res.status(503).json({ error: 'Оплата пока не настроена: отсутствует GROSH_API_TOKEN.' });

  const plan = String(req.body?.plan || '').toLowerCase();
  if (!['go', 'max'].includes(plan)) return res.status(400).json({ error: 'Неизвестный тариф.' });

  await ensureUser(req.userId);
  const currentPlan = await getUserPlan(req.userId);
  if (currentPlan === plan) return res.status(409).json({ error: 'Этот тариф уже активен.' });

  const amountRub = PLANS[plan].priceRub;
  const rate = await getUsdtRubRate();
  const amountUsdt = rubToUsdt(amountRub, rate);
  const paymentId = crypto.randomUUID();

  // Grosh's documented payment endpoint expects amount in USD. USDT is used
  // here as a USD-pegged conversion reference: RUB price / live USDT-RUB rate.
  // This is not a RUB-denominated charge; exchange/provider fees may apply.
  const payload = {
    amount: amountUsdt,
    description: `NEXUS AI STUDIO ${PLANS[plan].name} на 30 дней`,
    payload: paymentId,
    success_url: PUBLIC_URL ? `${PUBLIC_URL}/?payment=pending` : undefined
  };

  const response = await fetch(`${GROSH_API_URL}/payments`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${GROSH_API_TOKEN}`,
      'content-type': 'application/json',
      accept: 'application/json',
      'idempotency-key': paymentId
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Grosh checkout error:', response.status, JSON.stringify(data).slice(0, 1500));
    return res.status(502).json({ error: data.error || data.message || `Grosh отклонил платёж (HTTP ${response.status}).` });
  }

  const paymentUrl = data.url || data.paymentUrl || data.payment_url || data.checkout_url;
  const providerId = data.id || data.paymentId || data.payment_id || null;
  if (!paymentUrl) {
    console.error('Unexpected Grosh response:', JSON.stringify(data).slice(0, 1500));
    return res.status(502).json({ error: 'Grosh не вернул ссылку оплаты. Проверьте формат ответа API.' });
  }

  await insertCompatiblePayment({
    paymentId, userId: req.userId, plan, amountRub,
    amountUsdt, rate, providerPaymentId: providerId, paymentUrl
  });

  res.json({
    url: paymentUrl,
    paymentId,
    amountRub,
    estimatedUsdt: amountUsdt,
    usdtRubRate: rate,
    note: 'Сумма отправлена в USD-эквиваленте по курсу USDT/RUB. Тариф не активируется до подтверждения платежа сервером.'
  });
}));

app.post('/api/studio/run', asyncRoute(async (req, res) => {
  const requestStartedAt = Date.now();
  console.log(`[STUDIO] request received promptLength=${String(req.body?.prompt || '').length}`);
  const prompt = String(req.body?.prompt || '').trim();
  if (!prompt) return res.status(400).json({ error: 'Опишите проект перед запуском.' });
  if (prompt.length > 12000) return res.status(413).json({ error: 'Запрос слишком длинный (максимум 12 000 символов).' });

  await ensureUser(req.userId);
  const plan = await getUserPlan(req.userId);
  const config = PLANS[plan];
  const reservation = await reserveDailyRequest(req.userId, plan);

  if (!reservation.ok) {
    return res.status(429).json({
      error: `Дневной лимит тарифа ${PLANS[reservation.plan].name} исчерпан.`,
      used: reservation.used,
      limit: reservation.limit,
      plan: reservation.plan
    });
  }

  const requested = Array.isArray(req.body?.agents) ? req.body.agents : [];
  const allowedIds = new Set(AGENTS.slice(0, config.agents).map(agent => agent.id));
  const selectedIds = requested.filter(id => allowedIds.has(id));
  const selectedAgents = selectedIds.length
    ? AGENTS.filter(agent => selectedIds.includes(agent.id))
    : AGENTS.slice(0, config.agents);

  if (selectedAgents.length > config.agents) {
    return res.status(403).json({ error: 'Тариф не разрешает такое количество агентов.' });
  }

  try {
    console.log(`[STUDIO] generation started agents=${selectedAgents.map(a=>a.id).join(',')}`);
    const generated = await generateProject(prompt, selectedAgents);
    console.log(`[STUDIO] generation completed elapsedMs=${Date.now()-requestStartedAt} files=${Object.keys(generated.files).length}`);
    const projectId = crypto.randomUUID();
    const name = prompt.replace(/\s+/g, ' ').slice(0, 70) || 'Новый проект';

    await pool.query(
      `INSERT INTO nexus_projects (id,user_id,name,files)
       VALUES ($1,$2,$3,$4::jsonb)`,
      [projectId, req.userId, name, JSON.stringify(generated.files)]
    );

    res.json({
      ok: true,
      project: {
        id: projectId,
        name,
        summary: generated.summary,
        files: generated.files,
        filesCount: Object.keys(generated.files).length
      },
      usage: { used: reservation.used, limit: reservation.limit },
      agents: selectedAgents.map(agent => agent.id)
    });
  } catch (error) {
    // Refund the reserved quota if generation failed.
    await pool.query(
      `UPDATE nexus_usage SET request_count=GREATEST(request_count-1,0)
       WHERE user_id=$1 AND usage_date=CURRENT_DATE`,
      [req.userId]
    );
    throw error;
  }
}));

app.get('/api/projects', asyncRoute(async (req, res) => {
  await ensureUser(req.userId);
  const result = await pool.query(
    `SELECT id,name,files,created_at FROM nexus_projects
     WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`,
    [req.userId]
  );
  res.json({ projects: result.rows.map(row => ({
    id: row.id,
    name: row.name,
    files: row.files,
    createdAt: row.created_at
  })) });
}));

app.get('/api/projects/:id', asyncRoute(async (req, res) => {
  const result = await pool.query(
    `SELECT id,name,files,created_at FROM nexus_projects WHERE id=$1 AND user_id=$2`,
    [req.params.id, req.userId]
  );
  if (!result.rowCount) return res.status(404).json({ error: 'Проект не найден.' });
  const row = result.rows[0];
  res.json({ project: { id: row.id, name: row.name, files: row.files, createdAt: row.created_at } });
}));

app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  maxAge: 0,
  setHeaders(res) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, _next) => {
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}:`, err.message);
  if (res.headersSent) return;
  const status = err.name === 'AbortError' || err.name === 'TimeoutError' ? 504 : 500;
  res.status(status).json({
    error: status === 504 ? 'Внешний сервис не ответил вовремя. Попробуйте ещё раз.' : (err.message || 'Внутренняя ошибка сервера.')
  });
});

initializeDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`NEXUS AI STUDIO listening on ${PORT}`);
      void testClodexOnStartup();
    });
  })
  .catch(error => {
    console.error('Database initialization failed:', error);
    process.exit(1);
  });

process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing database pool...');
  await pool.end();
  process.exit(0);
});
