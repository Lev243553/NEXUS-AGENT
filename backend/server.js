import express from "express";
import helmet from "helmet";
import { randomBytes, createHash, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { StorageRepository } from "./storage.js";

const scrypt = promisify(scryptCallback);
let argon2ModulePromise;
async function optionalArgon2() {
  if (!argon2ModulePromise) argon2ModulePromise = import("argon2").then(module => module.default || module).catch(() => null);
  return argon2ModulePromise;
}
async function hashPassword(password) {
  const argon2 = await optionalArgon2();
  if (argon2) {
    try { return await argon2.hash(password, { type: argon2.argon2id }); } catch { /* Native bindings may be unavailable in serverless runtimes. */ }
  }
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return "scrypt$" + salt.toString("hex") + "$" + Buffer.from(key).toString("hex");
}
async function verifyPassword(encoded, password) {
  if (typeof encoded !== "string") return false;
  if (encoded.startsWith("scrypt$")) {
    const [, saltHex, keyHex] = encoded.split("$");
    if (!/^[a-f0-9]{32}$/i.test(saltHex || "") || !/^[a-f0-9]{128}$/i.test(keyHex || "")) return false;
    const expected = Buffer.from(keyHex, "hex");
    const actual = Buffer.from(await scrypt(password, Buffer.from(saltHex, "hex"), expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
    return timingSafeEqual(actual, expected);
  }
  if (encoded.startsWith("$argon2")) {
    const argon2 = await optionalArgon2();
    return argon2 ? argon2.verify(encoded, password) : false;
  }
  return false;
}

const app = express();
const store = new StorageRepository();
const PORT = Number(process.env.PORT || 10000);
const CLODEX_BASE = (process.env.CLODEX_BASE_URL || "https://clodex.xyz/v1").replace(/\/$/, "");
const MODEL = process.env.CLODEX_MODEL || "gemini-3.1-flash-lite";
const activeStreams = new Map();
const origins = new Set([
  "https://localhost",
  "http://localhost",
  "https://nexus-ai-pro-v1.vercel.app",
  "https://nexus-ai-pro-v1-lev243553.vercel.app",
  ...(process.env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim().replace(/\/+$/, "")).filter(Boolean)
]);
const terminal = new Set(["completed", "failed", "aborted", "RECONCILIATION_REQUIRED"]);
const appError = (code, message) => ({ code, message });
const hash = value => createHash("sha256").update(value).digest("hex");
const operationKey = (userId, operationId) => userId + ":" + operationId;
const publicUser = u => ({ id: u.id, email: u.email, createdAt: u.createdAt });
const lowerStatus = value => value === "RECONCILIATION_REQUIRED" ? "reconciliation_required" : ["CREATED", "RESERVED", "PREPARED", "DISPATCHING"].includes(value) ? "running" : String(value || "").toLowerCase();
function apiError(res, status, code, message) { return res.status(status).json({ code, httpStatus: status, message }); }
function cookie(req, key) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === key) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", "nexus_session=" + encodeURIComponent(token) + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800" + secure);
}
function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", "nexus_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" + secure);
}
async function auth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && !authHeader.startsWith("Bearer ")) return apiError(res, 400, "VALIDATION_ERROR", "Неподдерживаемый способ авторизации.");
    const bearer = authHeader?.slice(7) || null;
    const sessionCookie = cookie(req, "nexus_session");
    if (bearer && sessionCookie) return apiError(res, 400, "VALIDATION_ERROR", "Используй только один способ авторизации.");
    const token = bearer || sessionCookie;
    if (!token) return apiError(res, 401, "UNAUTHORIZED", "Требуется вход.");
    const sessions = await store.read("sessions");
    const session = sessions.find(x => x.tokenHash === hash(token) && !x.revokedAt);
    const now = Date.now();
    if (!session || Date.parse(session.expiresAt) <= now || Date.parse(session.idleExpiresAt) <= now) return apiError(res, 401, "UNAUTHORIZED", "Сессия истекла.");
    const user = (await store.read("users")).find(x => x.id === session.userId && x.status === "active");
    if (!user) return apiError(res, 401, "UNAUTHORIZED", "Сессия недействительна.");
    if (!bearer && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
      if (!req.headers.origin || !origins.has(req.headers.origin)) return apiError(res, 403, "FORBIDDEN", "Источник запроса не разрешён.");
      if (!req.headers["x-csrf-token"] || req.headers["x-csrf-token"] !== session.csrfToken) return apiError(res, 403, "FORBIDDEN", "Проверка CSRF не пройдена.");
    }
    session.idleExpiresAt = new Date(Math.min(now + 1800000, Date.parse(session.expiresAt))).toISOString();
    await store.update("sessions", "session:" + session.id, rows => {
      const i = rows.findIndex(x => x.id === session.id);
      if (i >= 0) rows[i] = session;
    });
    req.user = user; req.session = session; req.transport = bearer ? "bearer" : "cookie";
    next();
  } catch { apiError(res, 500, "INTERNAL_ERROR", "Внутренняя ошибка сервера."); }
}
async function createSession(user, req, res) {
  const token = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(24).toString("base64url");
  const now = Date.now();
  const session = {
    id: randomUUID(), userId: user.id, tokenHash: hash(token), csrfToken,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 604800000).toISOString(),
    idleExpiresAt: new Date(now + 1800000).toISOString()
  };
  await store.update("sessions", "sessions", rows => rows.push(session));
  if (req.body?.transport === "bearer") return res.json({ user: publicUser(user), accessToken: token, tokenType: "Bearer" });
  setSessionCookie(res, token);
  return res.json({ user: publicUser(user), csrfToken });
}
async function updateOperation(op, patch) {
  let updated;
  await store.update("operations", ["operation:" + op.operationId, "user:" + op.userId], rows => {
    const current = rows.find(x => x.userId === op.userId && x.operationId === op.operationId);
    if (!current) return;
    if (terminal.has(current.lifecycle)) { updated = current; return; }
    Object.assign(current, patch, { updatedAt: new Date().toISOString() });
    updated = current;
  });
  return updated || op;
}
function publicOperation(op) {
  return {
    operationId: op.operationId,
    conversationId: op.conversationId || null,
    status: lowerStatus(op.lifecycle),
    reconciliationStatus: op.reconciliationStatus || "none",
    deliveryUncertain: Boolean(op.deliveryUncertain),
    createdAt: op.createdAt,
    completedAt: op.completedAt || null,
    error: op.error ? appError(op.error.code, op.error.message) : null
  };
}
async function findOperation(userId, id) {
  return (await store.read("operations")).find(x => x.userId === userId && x.operationId === id);
}
function emit(res, event, data) {
  if (res.destroyed || res.writableEnded) return false;
  return res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
}
async function testDelay(variable) {
  if (process.env.NODE_ENV !== "test") return;
  const milliseconds = Number(process.env[variable] || 0);
  if (milliseconds > 0) await new Promise(resolve => setTimeout(resolve, milliseconds));
}
async function persistMessage(message) {
  await store.update("messages", ["conversation:" + message.conversationId, "user:" + message.userId], rows => {
    const duplicate = rows.find(x => x.userId === message.userId && x.operationId === message.operationId && x.role === message.role);
    if (duplicate) { Object.assign(duplicate, message, { id: duplicate.id, sequence: duplicate.sequence }); return; }
    const last = rows.reduce((max, x) => x.conversationId === message.conversationId ? Math.max(max, Number(x.sequence) || 0) : max, 0);
    message.sequence = last + 1;
    rows.push(message);
  });
  await store.update("conversations", ["conversation:" + message.conversationId, "user:" + message.userId], rows => {
    const c = rows.find(x => x.id === message.conversationId && x.userId === message.userId);
    if (c) c.updatedAt = new Date().toISOString();
  });
}

app.disable("x-powered-by");
app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "256kb" }));

// Explicit CORS allowlist for browser clients and the Capacitor Android origin.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && origins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-CSRF-Token, X-CLODEX-API-Key");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") {
    if (!origin || !origins.has(origin)) return res.sendStatus(403);
    return res.sendStatus(204);
  }
  next();
});

app.post("/api/auth/guest", async (req, res) => {
  const guestId = String(req.body?.guestId || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(guestId)) {
    return apiError(res, 400, "VALIDATION_ERROR", "Некорректный идентификатор гостевого профиля.");
  }
  try {
    let user;
    await store.update("users", "guest:" + guestId, rows => {
      user = rows.find(x => x.id === guestId && x.guest === true && x.status === "active");
      if (!user) {
        user = {
          id: guestId, email: null, passwordHash: null, status: "active",
          guest: true, createdAt: new Date().toISOString()
        };
        rows.push(user);
      }
    });
    return createSession(user, req, res);
  } catch {
    return apiError(res, 500, "INTERNAL_ERROR", "Не удалось запустить гостевой режим.");
  }
});

app.post("/api/auth/register", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12) return apiError(res, 400, "VALIDATION_ERROR", "Укажи корректную почту и пароль не короче 12 символов.");
  try {
    const user = { id: randomUUID(), email, passwordHash: await hashPassword(password), status: "active", createdAt: new Date().toISOString() };
    let conflict = false;
    await store.update("users", "users", rows => { if (rows.some(x => x.email === email)) conflict = true; else rows.push(user); });
    if (conflict) return apiError(res, 409, "CONFLICT", "Не удалось создать аккаунт с этими данными.");
    return createSession(user, req, res);
  } catch { return apiError(res, 500, "INTERNAL_ERROR", "Не удалось создать аккаунт."); }
});
app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  try {
    const user = (await store.read("users")).find(x => x.email === email);
    if (!user || !(await verifyPassword(user.passwordHash, password))) return apiError(res, 401, "UNAUTHORIZED", "Неверные учётные данные.");
    return createSession(user, req, res);
  } catch { return apiError(res, 500, "INTERNAL_ERROR", "Не удалось выполнить вход."); }
});
app.get("/api/auth/session", auth, (req, res) => res.json({ user: publicUser(req.user), csrfToken: req.transport === "cookie" ? req.session.csrfToken : null }));
app.post("/api/auth/logout", auth, async (req, res) => {
  await store.update("sessions", "session:" + req.session.id, rows => {
    const s = rows.find(x => x.id === req.session.id);
    if (s) s.revokedAt = new Date().toISOString();
  });
  if (req.transport === "cookie") clearSessionCookie(res);
  res.json({ ok: true });
});
app.get("/api/health", (_req, res) => res.json({ ok: true, service: "nexus-api", version: "vertical-slice-2" }));


const modelCatalogCache = new Map();
app.get("/api/models", async (req, res) => {
  const apiKey = String(req.headers["x-clodex-api-key"] || process.env.CLODEX_API_KEY || "").trim();
  if (!apiKey) return apiError(res, 401, "CLODEX_KEY_REQUIRED", "Добавь CLODEX API key в настройках подключений.");
  const cacheKey = hash(apiKey);
  const cached = modelCatalogCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return res.json({ models: cached.models, source: "clodex", cached: true });
  try {
    const upstream = await fetch(CLODEX_BASE + "/models", { headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (!upstream.ok) return apiError(res, 502, "MODEL_CATALOG_UNAVAILABLE", "CLODEX не вернул каталог моделей.");
    const payload = await upstream.json();
    const raw = Array.isArray(payload) ? payload : Array.isArray(payload.data) ? payload.data : Array.isArray(payload.models) ? payload.models : [];
    const models = raw.filter(item => item && typeof item.id === "string" && /^[a-zA-Z0-9._:/-]{1,160}$/.test(item.id))
      .map(item => ({ id: item.id, name: typeof item.name === "string" ? item.name : item.id, provider: typeof item.owned_by === "string" ? item.owned_by : typeof item.provider === "string" ? item.provider : "CLODEX" }))
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name));
    modelCatalogCache.set(cacheKey, { models, expiresAt: Date.now() + 300000 });
    return res.json({ models, source: "clodex", cached: false });
  } catch { return apiError(res, 502, "MODEL_CATALOG_UNAVAILABLE", "Не удалось получить каталог моделей CLODEX."); }
});

app.post("/api/chat", auth, async (req, res) => {
  const text = String(req.body?.text || "").trim();
  const operationId = String(req.body?.operationId || "");
  const requestedConversationId = String(req.body?.conversationId || "");
  const modelId = String(req.body?.modelId || MODEL).trim();
  if (!text || text.length > 30000 || !/^[\w-]{8,100}$/.test(operationId) || !/^[a-zA-Z0-9._:/-]{1,160}$/.test(modelId)) return apiError(res, 400, "VALIDATION_ERROR", "Проверь текст, модель и operationId.");
  let conversation = null;
  if (requestedConversationId) {
    conversation = (await store.read("conversations")).find(x => x.id === requestedConversationId && x.userId === req.user.id && x.status !== "deleted");
    if (!conversation) return apiError(res, 404, "NOT_FOUND", "Диалог не найден.");
  }
  const key = operationKey(req.user.id, operationId);
  let op, duplicate = false, blockedByReconciliation = false;
  await store.update("operations", ["operation:" + key, "user:" + req.user.id], rows => {
    const existing = rows.find(x => x.userId === req.user.id && x.operationId === operationId);
    if (existing) { op = existing; duplicate = true; return; }
    if (rows.some(x => x.userId === req.user.id && x.reconciliationStatus === "pending")) {
      blockedByReconciliation = true;
      return;
    }
    op = {
      id: randomUUID(), operationId, userId: req.user.id, conversationId: conversation?.id || null,
      lifecycle: "CREATED", reconciliationStatus: "none", deliveryUncertain: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    rows.push(op);
  });
  if (duplicate) {
    const running = activeStreams.has(key);
    return res.status(running ? 202 : 200).json({ operation: publicOperation(op), active: running });
  }
  if (blockedByReconciliation) return apiError(res, 409, "RECONCILIATION_REQUIRED", "Сначала требуется сверка предыдущей операции.");
  if (!conversation) {
    conversation = { id: randomUUID(), userId: req.user.id, title: text.slice(0, 80), status: "active", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await store.update("conversations", "conversation:" + conversation.id, rows => rows.push(conversation));
    op = await updateOperation(op, { conversationId: conversation.id });
  }
  const providerApiKey = String(req.headers["x-clodex-api-key"] || process.env.CLODEX_API_KEY || "").trim();
  if (!providerApiKey) {
    await updateOperation(op, { lifecycle: "failed", completedAt: new Date().toISOString(), error: appError("PROVIDER_UNAVAILABLE", "Провайдер временно недоступен.") });
    return apiError(res, 503, "PROVIDER_UNAVAILABLE", "Провайдер временно недоступен.");
  }
  await persistMessage({ id: randomUUID(), conversationId: conversation.id, userId: req.user.id, operationId, role: "user", content: text, createdAt: new Date().toISOString() });
  op = await updateOperation(op, { lifecycle: "RESERVED" });
  op = await updateOperation(op, { lifecycle: "PREPARED" });
  op = await updateOperation(op, { lifecycle: "DISPATCHING" });
  const controller = new AbortController();
  let partialAnswer = "";
  const streamState = { controller, userId: req.user.id, stopRequested: false, accepted: false, completing: false };
  await testDelay("NEXUS_TEST_PRE_STREAM_DELAY_MS");
  activeStreams.set(key, streamState);
  res.on("close", () => {
    if (!res.writableEnded && !streamState.completing) controller.abort(new Error("CLIENT_DISCONNECTED"));
  });
  const latestOperation = await findOperation(req.user.id, operationId);
  if (latestOperation?.stopRequestedAt) {
    await updateOperation(op, { lifecycle: "aborted", completedAt: new Date().toISOString(), deliveryUncertain: false, reconciliationStatus: "none" });
    activeStreams.delete(key);
    return res.json({ operation: publicOperation(await findOperation(req.user.id, operationId)) });
  }
  try {
    const upstream = await fetch(CLODEX_BASE + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + providerApiKey, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ model: modelId, stream: true, messages: [{ role: "user", content: text }] }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(180000)])
    });
    if (!upstream.ok) {
      await updateOperation(op, { lifecycle: "failed", completedAt: new Date().toISOString(), deliveryUncertain: false, error: appError("PROVIDER_UNAVAILABLE", "Провайдер отклонил запрос.") });
      return apiError(res, 503, "PROVIDER_UNAVAILABLE", "Провайдер отклонил запрос.");
    }
    streamState.accepted = true;
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    emit(res, "start", { operationId, conversationId: conversation.id, modelId });
    if (!upstream.body) throw new Error("PROVIDER_EMPTY_STREAM");
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", answer = "", deltaSequence = 0, streamDone = false;
    const consumeFrame = frame => {
      if (streamDone) return;
      const lines = frame.split(/\r?\n/);
      const data = lines.filter(x => x.startsWith("data:")).map(x => x.slice(5).trimStart()).join("\n");
      if (!data || data === "[DONE]") { if (data === "[DONE]") streamDone = true; return; }
      let payload;
      try { payload = JSON.parse(data); } catch { return; }
      const delta = payload.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta && !streamState.completing) {
        answer += delta;
        partialAnswer = answer;
        emit(res, "delta", { sequence: ++deltaSequence, text: delta });
      }
    };
    while (!streamDone) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || "";
      for (const frame of frames) consumeFrame(frame);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeFrame(buffer);
    if (!streamDone) throw new Error("PROVIDER_STREAM_INCOMPLETE");
    if (streamState.stopRequested || controller.signal.aborted) {
      await updateOperation(op, {
        lifecycle: "aborted", completedAt: new Date().toISOString(),
        deliveryUncertain: true, reconciliationStatus: "pending"
      });
      if (!res.destroyed) { emit(res, "done", { operationId, status: "aborted", reconciliationStatus: "pending" }); res.end(); }
      return;
    }
    streamState.completing = true;
    op = await updateOperation(op, { lifecycle: "completing" });
    emit(res, "completing", { operationId });
    await testDelay("NEXUS_TEST_COMPLETING_DELAY_MS");
    const assistant = { id: randomUUID(), conversationId: conversation.id, userId: req.user.id, operationId, role: "assistant", content: answer, createdAt: new Date().toISOString() };
    await persistMessage(assistant);
    op = await updateOperation(op, { lifecycle: "completed", completedAt: new Date().toISOString(), reconciliationStatus: "none", deliveryUncertain: false });
    if (!res.destroyed) { emit(res, "done", { operationId, messageId: assistant.id, status: "completed" }); res.end(); }
  } catch (error) {
    const aborted = streamState.stopRequested;
    const lifecycle = aborted ? "aborted" : "RECONCILIATION_REQUIRED";
    if (aborted && partialAnswer) {
      try {
        await persistMessage({
          id: randomUUID(), conversationId: conversation.id, userId: req.user.id,
          operationId, role: "assistant", content: partialAnswer, createdAt: new Date().toISOString(),
          partial: true
        });
      } catch { /* The operation remains visible for reconciliation if partial persistence fails. */ }
    }
    await updateOperation(op, {
      lifecycle, completedAt: aborted ? new Date().toISOString() : null,
      deliveryUncertain: true, reconciliationStatus: "pending",
      error: appError(aborted ? "ABORTED" : "DELIVERY_UNCERTAIN", aborted ? "Генерация остановлена; расход требует сверки." : "Результат запроса требует сверки.")
    });
    if (!res.headersSent) apiError(res, 503, "DELIVERY_UNCERTAIN", "Результат запроса требует сверки.");
    else if (!res.destroyed && !res.writableEnded) { emit(res, "error", appError(aborted ? "ABORTED" : "DELIVERY_UNCERTAIN", aborted ? "Генерация остановлена." : "Поток прерван; проверь статус операции.")); res.end(); }
  } finally {
    if (activeStreams.get(key) === streamState) activeStreams.delete(key);
  }
});

app.post("/api/chat/stop", auth, async (req, res) => {
  const id = String(req.body?.operationId || "");
  if (!id) return apiError(res, 400, "VALIDATION_ERROR", "Нужен operationId.");
  const key = operationKey(req.user.id, id);
  const op = await findOperation(req.user.id, id);
  if (!op) return apiError(res, 404, "NOT_FOUND", "Операция не найдена.");
  if (["completed", "failed", "aborted", "RECONCILIATION_REQUIRED", "completing"].includes(op.lifecycle)) {
    return res.json({ ok: true, operation: publicOperation(op), idempotent: true });
  }
  const stream = activeStreams.get(key);
  if (!stream) {
    await updateOperation(op, { stopRequestedAt: new Date().toISOString() });
    return res.status(202).json({ ok: true, status: "aborting", operationId: id });
  }
  if (stream.completing) return res.json({ ok: true, operation: publicOperation(op), idempotent: true });
  stream.stopRequested = true;
  stream.controller.abort(new Error("STOP_REQUESTED"));
  return res.status(202).json({ ok: true, status: "aborting", operationId: id });
});

app.get("/api/operations/:id", auth, async (req, res) => {
  const op = await findOperation(req.user.id, req.params.id);
  if (!op) return apiError(res, 404, "NOT_FOUND", "Операция не найдена.");
  res.json({ operation: publicOperation(op) });
});
app.get("/api/conversations", auth, async (req, res) => {
  const conversations = (await store.read("conversations"))
    .filter(x => x.userId === req.user.id && x.status !== "deleted")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  res.json({ conversations: conversations.slice(0, 20), nextCursor: null, hasMore: false });
});
app.get("/api/conversations/:id/messages", auth, async (req, res) => {
  const conversation = (await store.read("conversations")).find(x => x.id === req.params.id && x.userId === req.user.id && x.status !== "deleted");
  if (!conversation) return apiError(res, 404, "NOT_FOUND", "Диалог не найден.");
  const afterRaw = req.query.afterSequence === undefined ? "0" : String(req.query.afterSequence);
  const afterSequence = Number(afterRaw);
  const limitRaw = req.query.limit === undefined ? "50" : String(req.query.limit);
  const limit = Number(limitRaw);
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) return apiError(res, 400, "VALIDATION_ERROR", "Некорректные параметры пагинации.");
  const all = (await store.read("messages"))
    .filter(x => x.conversationId === conversation.id && x.userId === req.user.id && x.sequence > afterSequence)
    .sort((a, b) => a.sequence - b.sequence);
  const messages = all.slice(0, limit);
  const nextAfterSequence = messages.length ? messages[messages.length - 1].sequence : afterSequence;
  res.json({ messages, afterSequence, nextAfterSequence, hasMore: all.length > messages.length });
});

let storeInitialization;
export function initializeStore() {
  if (!storeInitialization) storeInitialization = store.init();
  return storeInitialization;
}

if (!process.env.VERCEL) {
  initializeStore()
    .then(() => app.listen(PORT, "0.0.0.0", () => console.log("NEXUS API listening on " + PORT)))
    .catch(error => {
      console.error("NEXUS_STORAGE_INIT_FAILED", {
        name: error?.name,
        code: error?.code,
        message: error?.message
      });
      process.exitCode = 1;
    });
}

export { app };
