import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const BASE = (process.env.CLODEX_BASE_URL || "https://clodex.xyz/v1").replace(/\/$/, "");
const MODEL = process.env.CLODEX_MODEL || "gemini-3.1-flash-lite";

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: ["'self'", "https://clodex.xyz"],
      mediaSrc: ["'self'", "blob:", "https:"],
      frameSrc: ["'self'", "https:"]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: "8mb" }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 45, standardHeaders: "draft-7", legacyHeaders: false }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, app: "NEXUS", version: "3.0.0", providerConfigured: Boolean(process.env.CLODEX_API_KEY),
    oauth: { google: Boolean(process.env.GOOGLE_CLIENT_ID), yandex: Boolean(process.env.YANDEX_CLIENT_ID) } });
});

app.get("/api/models", async (_req, res) => {
  if (!process.env.CLODEX_API_KEY) return res.status(503).json({ error: "Добавь CLODEX_API_KEY в переменные окружения сервера." });
  try {
    const upstream = await fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${process.env.CLODEX_API_KEY}` }, signal: AbortSignal.timeout(15000) });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return res.status(upstream.status).json({ error: data.error?.message || "Не удалось получить список моделей." });
    res.json(data);
  } catch (error) { res.status(502).json({ error: "CLODEx недоступен: " + error.message }); }
});

app.post("/api/chat", async (req, res) => {
  if (!process.env.CLODEX_API_KEY) return res.status(503).json({ error: "Сервер не настроен: добавь CLODEX_API_KEY." });
  const { messages, model, stream = true, temperature = 0.7 } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 80) return res.status(400).json({ error: "Передай от 1 до 80 сообщений." });
  const safeMessages = messages.map(m => ({
    role: ["system", "user", "assistant"].includes(m?.role) ? m.role : "user",
    content: typeof m?.content === "string" ? m.content.slice(0, 30000) : m?.content
  }));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  try {
    const upstream = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.CLODEX_API_KEY}`, "Content-Type": "application/json", Accept: stream ? "text/event-stream" : "application/json" },
      body: JSON.stringify({ model: typeof model === "string" && model.length < 120 ? model : MODEL, messages: safeMessages, stream: Boolean(stream), temperature: Math.min(1.5, Math.max(0, Number(temperature) || 0.7)) }),
      signal: controller.signal
    });
    if (!upstream.ok) {
      const detail = await upstream.text();
      return res.status(upstream.status).json({ error: detail.slice(0, 1500) || "Ошибка провайдера." });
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
  } catch (error) {
    if (!res.headersSent) res.status(502).json({ error: error.name === "AbortError" ? "Запрос отменён или превышено время ожидания." : error.message });
    else if (!res.destroyed) res.end();
  } finally { clearTimeout(timeout); }
});

app.get("/api/auth/providers", (_req, res) => res.json({
  google: { enabled: Boolean(process.env.GOOGLE_CLIENT_ID) },
  yandex: { enabled: Boolean(process.env.YANDEX_CLIENT_ID) },
  note: "Для входа нужен полноценный OAuth callback flow и настройки провайдера."
}));

app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));
app.use((req, res, next) => {
  if (req.method !== "GET") return next();
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
app.listen(PORT, "0.0.0.0", () => console.log(`NEXUS running on http://0.0.0.0:${PORT}`));
