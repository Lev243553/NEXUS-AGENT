import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomInt, createHash, timingSafeEqual } from "node:crypto";
import plans from "./config/plans.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 10000);
const BASE = (process.env.CLODEX_BASE_URL || "https://clodex.xyz/v1").replace(/\/$/, "");
const DEFAULT_MODEL = process.env.CLODEX_MODEL || "gemini-3.1-flash-lite";

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
    imgSrc: ["'self'", "data:", "blob:", "https:"],
    connectSrc: ["'self'", "https://clodex.xyz"],
    mediaSrc: ["'self'", "blob:", "https:"],
    frameSrc: ["'self'", "https:"]
  }},
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: "8mb" }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 50, standardHeaders: "draft-7", legacyHeaders: false }));

const verificationCodes = new Map();
app.post("/api/auth/send-code", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Проверь адрес почты." });
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return res.status(503).json({ error: "Почта не настроена: добавь RESEND_API_KEY и EMAIL_FROM в Render." });
  const code = String(randomInt(100000, 1000000));
  try {
    const upstream = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [email], subject: "Код подтверждения NEXUS", text: `Код: ${code}. Действует 10 минут.` }),
      signal: AbortSignal.timeout(15000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return res.status(502).json({ error: data.message || "Не удалось отправить письмо." });
    verificationCodes.set(email, { hash: createHash("sha256").update(code).digest("hex"), expires: Date.now() + 600000 });
    res.json({ sent: true });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.post("/api/auth/verify-code", (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const code = String(req.body?.code || "").trim();
  const saved = verificationCodes.get(email);
  if (!saved || saved.expires < Date.now()) { verificationCodes.delete(email); return res.status(400).json({ verified: false, error: "Код истёк. Запроси новый." }); }
  const hash = createHash("sha256").update(code).digest();
  const expected = Buffer.from(saved.hash, "hex");
  if (hash.length !== expected.length || !timingSafeEqual(hash, expected)) return res.status(400).json({ verified: false, error: "Неверный код." });
  verificationCodes.delete(email);
  res.json({ verified: true });
});

app.get("/api/health", (_req, res) => res.json({
  ok: true, app: "NEXUS AI", version: "4.0.0",
  clodexConfigured: Boolean(process.env.CLODEX_API_KEY),
  groshConfigured: Boolean(process.env.GROSH_API_KEY),
  databaseConfigured: Boolean(process.env.DATABASE_URL)
}));
app.get("/api/plans", (_req, res) => res.json({ plans }));
app.get("/api/models", (_req, res) => res.json({
  object: "list",
  data: Object.entries(plans).flatMap(([plan, info]) => info.models.map(id => ({ id, plan })))
}));

app.post("/api/chat", async (req, res) => {
  if (!process.env.CLODEX_API_KEY) return res.status(503).json({ error: "Добавь CLODEX_API_KEY в Render Environment." });
  const { messages, model, stream = true, temperature = 0.7 } = req.body || {};
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 80) return res.status(400).json({ error: "Передай от 1 до 80 сообщений." });
  const requested = typeof model === "string" ? model : DEFAULT_MODEL;
  const allowed = Object.values(plans).some(p => p.models.includes(requested));
  const selectedModel = allowed ? requested : DEFAULT_MODEL;
  const safeMessages = messages.map(m => ({
    role: ["system", "user", "assistant"].includes(m?.role) ? m.role : "user",
    content: typeof m?.content === "string" ? m.content.slice(0, 30000) : m?.content
  }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  try {
    const upstream = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.CLODEX_API_KEY}`, "Content-Type": "application/json", Accept: stream ? "text/event-stream" : "application/json" },
      body: JSON.stringify({ model: selectedModel, messages: safeMessages, stream: Boolean(stream), temperature: Math.min(1.5, Math.max(0, Number(temperature) || 0.7)) }),
      signal: controller.signal
    });
    if (!upstream.ok) {
      const detail = await upstream.text();
      return res.status(upstream.status).json({ error: detail.slice(0, 1600) || "Ошибка CLODEX." });
    }
    if (!stream || !upstream.body) return res.status(200).json(await upstream.json());
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done || res.destroyed) break;
      res.write(value);
    }
    if (!res.destroyed) res.end();
  } catch (e) {
    if (!res.headersSent) res.status(502).json({ error: e.name === "AbortError" ? "Запрос отменён или истекло время ожидания." : e.message });
    else if (!res.destroyed) res.end();
  } finally { clearTimeout(timer); }
});

/*
 * GROSH ADAPTER PLACEHOLDER:
 * The supplied grosh.me integration page did not expose a verifiable API
 * specification during implementation. Do not guess payment endpoints,
 * request fields, or webhook signatures. These routes intentionally fail
 * closed until the provider's official API contract is added.
 */
app.get("/api/billing/status", (_req, res) => res.json({
  provider: "Grosh",
  configured: Boolean(process.env.GROSH_API_KEY && process.env.GROSH_API_URL),
  ready: false,
  reason: "Нужны официальные API docs Grosh: endpoint создания платежа, формат запроса и правила проверки webhook."
}));
app.post("/api/billing/checkout", (_req, res) => res.status(503).json({
  error: "Оплата пока не активирована: API Grosh не подключён без официальной схемы запросов. Это сделано специально, чтобы не принимать и не подтверждать фиктивные платежи."
}));
app.post("/api/webhooks/grosh", (_req, res) => res.status(503).json({
  error: "Webhook Grosh не активирован до настройки официальной проверки подписи и формата события."
}));

app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));
app.use((req, res, next) => {
  if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
app.listen(PORT, "0.0.0.0", () => console.log(`NEXUS AI listening on ${PORT}`));
