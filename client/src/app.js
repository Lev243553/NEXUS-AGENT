import "./enhancements.js";
import { LocalMemory } from "./local-memory.js";

const localMemory = new LocalMemory();
import { Capacitor, registerPlugin } from "@capacitor/core";

const SecureToken = registerPlugin("SecureToken");

const state = {
  user: null, csrfToken: null, conversationId: null, operationId: null,
  streaming: false, completing: false, messages: [], history: [], pending: null,
  error: "", balance: 0, isAdmin: false, transport: (Capacitor.isNativePlatform() ? "bearer" : "cookie"), accessToken: null, streamAbortController: null
};
const app = document.querySelector("#app");
const PENDING_KEY = "nexus.pendingOperation.v1";
const GUEST_ID_KEY = "nexus.guestId.v1";
const GUEST_SECRET_KEY = "nexus.guestSecret.v1";
function randomGuestSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}
function getGuestIdentity() {
  let guestId, guestSecret;
  try {
    guestId = localStorage.getItem(GUEST_ID_KEY);
    guestSecret = localStorage.getItem(GUEST_SECRET_KEY);
    if (!guestId) { guestId = crypto.randomUUID(); localStorage.setItem(GUEST_ID_KEY, guestId); }
    if (!guestSecret) { guestSecret = randomGuestSecret(); localStorage.setItem(GUEST_SECRET_KEY, guestSecret); }
  } catch {
    guestId = guestId || crypto.randomUUID();
    guestSecret = guestSecret || randomGuestSecret();
  }
  return { guestId, guestSecret };
}
const el = (tag, attrs = {}, text = "") => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "className") node.className = value;
    else node.setAttribute(key, value);
  }
  if (text) node.textContent = text;
  return node;
};
const API_BASE_URL = String(import.meta.env?.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
function apiUrl(path) { return API_BASE_URL ? API_BASE_URL + (path.startsWith("/") ? path : "/" + path) : path; }
async function api(url, options = {}) {
  if (Capacitor.isNativePlatform() && !API_BASE_URL) {
    throw new Error("Не настроен адрес backend API. Добавьте VITE_API_BASE_URL в Variables репозитория GitHub и пересоберите APK.");
  }
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
  if (state.transport === "bearer" && state.accessToken) headers.Authorization = "Bearer " + state.accessToken;
  if (state.transport === "cookie" && state.csrfToken && ["POST", "PUT", "PATCH", "DELETE"].includes(String(options.method || "GET").toUpperCase())) headers["X-CSRF-Token"] = state.csrfToken;
  const response = await fetch(apiUrl(url), { ...options, headers, credentials: state.transport === "bearer" ? "omit" : "include" });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && state.transport === "bearer") {
    state.accessToken = null;
    state.user = null;
    await SecureToken.clear().catch(() => {});
    render();
  }
  if (!response.ok) throw Object.assign(new Error(data.message || "Ошибка запроса: " + response.status), { status: response.status, payload: data });
  return data;
}
function savePending(pending) {
  state.pending = pending;
  if (pending) localStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, userId: state.user?.id || pending.userId || null }));
  else localStorage.removeItem(PENDING_KEY);
}
function readPending() {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
    return value && typeof value.operationId === "string" ? value : null;
  } catch { return null; }
}
function bindPendingToUser() {
  const pending = readPending();
  if (pending?.userId && pending.userId !== state.user?.id) {
    savePending(null);
    return;
  }
  state.pending = pending;
  if (pending && !pending.userId) savePending(pending);
}
function render() {
  app.replaceChildren();
  const shell = el("section", { className: "shell" });
  const top = el("header", { className: "top" });
  top.append(el("div", { className: "brand" }, "NEXUS / AI PRO"));
  if (state.user) {
    const identity = el("span", { className: "muted nexus-account-id" }, "ID: " + String(state.user.id).slice(0, 8).toUpperCase());
    identity.title = "Полный ID: " + state.user.id;
    top.append(identity);
    const wallet = el("a", { className: "nexus-wallet-link", href: "./token-center.html" }, new Intl.NumberFormat("ru-RU").format(state.balance) + " CR");
    wallet.setAttribute("aria-label", "Открыть баланс и активацию ключа");
    top.append(wallet);
  }
  shell.append(top);
  if (!state.user) {
    const box = el("div", { className: "panel auth" });
    box.append(el("h1", {}, "Подключаем NEXUS…"));
    box.append(el("p", { className: "muted" }, state.error || "Запускаем гостевой режим без регистрации."));
    shell.append(box);
    app.append(shell);
    return;
  }
  const historyPanel = el("div", { className: "panel" });
  historyPanel.append(el("strong", {}, "Диалоги"));
  const historyRow = el("div", { className: "history" });
  for (const item of state.history) {
    const button = el("button", {}, item.title);
    button.onclick = () => loadConversation(item.id);
    historyRow.append(button);
  }
  const newChat = el("button", {}, "Новый диалог");
  newChat.onclick = () => { state.conversationId = null; state.messages = []; state.error = ""; render(); };
  historyPanel.append(historyRow, newChat);
  shell.append(historyPanel);

  const messagePanel = el("div", { className: "messages panel", id: "messages" });
  for (const message of state.messages) {
    messagePanel.append(el("article", { className: "message " + message.role }, message.content));
  }
  shell.append(messagePanel);

  const form = el("form", { className: "panel composer" });
  const input = el("textarea", { placeholder: "Напиши сообщение…", required: "" });
  const actions = el("div", { className: "actions" });
  const statusText = state.error || (state.completing ? "Сохранение ответа…" : state.streaming ? "Генерация…" : state.pending ? "Операция ожидает сверки" : "Готов к работе");
  const status = el("span", { className: "status" }, statusText);
  const send = el("button", { class: "primary", type: "submit" }, "Отправить");
  send.disabled = state.streaming || state.completing || Boolean(state.pending);
  const stop = el("button", { type: "button" }, "Stop");
  stop.disabled = !state.streaming || state.completing;
  stop.onclick = stopGeneration;
  actions.append(status, send, stop);
  form.append(input, actions);
  form.onsubmit = async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || state.streaming || state.completing || state.pending) return;
    input.value = "";
    await sendMessage(text);
  };
  shell.append(form);
  app.append(shell);
  messagePanel.scrollTop = messagePanel.scrollHeight;
}
async function authenticate(path, email, password) {
  const data = await api(path, { method: "POST", body: JSON.stringify({ email, password, ...(state.transport === "bearer" ? { transport: "bearer" } : {}) }) });
  state.accessToken = data.accessToken || state.accessToken;
  if (state.transport === "bearer") {
    if (!state.accessToken) throw new Error("Сервер не вернул Bearer-токен.");
    try { await SecureToken.save({ token: state.accessToken }); }
    catch (error) {
      state.accessToken = null;
      await SecureToken.clear().catch(() => {});
      throw new Error("Не удалось сохранить токен в защищённом хранилище Android: " + (error?.message || "ошибка хранилища"));
    }
  }
  state.user = data.user;
  state.csrfToken = data.csrfToken || null;
  bindPendingToUser();
  await localMemory.setAccount(state.user);
  await refreshHistory();
  render();
  await recoverPending();
}
async function restore() {
  state.pending = readPending();
  if (Capacitor.isNativePlatform() && !API_BASE_URL) {
    state.error = "Не настроен адрес backend API. Добавьте VITE_API_BASE_URL в Variables репозитория GitHub и пересоберите APK.";
    render();
    return;
  }
  if (state.transport === "bearer") {
    try {
      const stored = await SecureToken.get();
      state.accessToken = stored?.token || null;
    } catch (error) {
      state.error = "Защищённое хранилище Android недоступно: " + (error?.message || "ошибка чтения");
      render();
      return;
    }
  }
  try {
    let data = null;
    if (state.transport !== "bearer" || state.accessToken) {
      try { data = await api("/api/auth/session"); }
      catch (error) {
        if (error.status !== 401) throw error;
        state.accessToken = null;
        if (state.transport === "bearer") await SecureToken.clear().catch(() => {});
      }
    }
    if (!data) {
      const identity = getGuestIdentity();
      data = await api("/api/auth/guest", {
        method: "POST",
        body: JSON.stringify({ ...identity, ...(state.transport === "bearer" ? { transport: "bearer" } : {}) })
      });
      if (state.transport === "bearer") {
        if (!data.accessToken) throw new Error("Сервер не выдал защищённую гостевую сессию.");
        state.accessToken = data.accessToken;
        await SecureToken.save({ token: state.accessToken });
      }
    }
    state.user = data.user;
    state.csrfToken = data.csrfToken || null;
    bindPendingToUser();
    await localMemory.setAccount(state.user);
    await refreshHistory();
    await refreshWallet();
    if (state.pending?.conversationId) await loadConversation(state.pending.conversationId);
    await recoverPending();
  } catch (error) {
    state.error = "Не удалось запустить гостевой режим: " + error.message;
    console.warn("Guest session restore unavailable", error);
  }
  render();
}
async function refreshWallet() {
  try {
    const data = await api("/api/tokens/me");
    state.balance = Number(data.balance) || 0;
    state.isAdmin = Boolean(data.isAdmin);
  } catch (error) {
    state.balance = 0;
    if (error.status !== 404) console.warn("Token wallet unavailable", error);
  }
}
async function refreshHistory() {
  try {
    const data = await api("/api/conversations");
    state.history = data.conversations || [];
    await localMemory.setHistory(state.user?.id, state.history);
  } catch (error) {
    state.history = await localMemory.getHistory(state.user?.id);
    if (state.history.length) state.error = "Нет связи с облаком. Показана локальная копия диалогов.";
  }
}
async function loadConversation(id) {
  state.conversationId = id;
  try {
    const data = await api("/api/conversations/" + encodeURIComponent(id) + "/messages?afterSequence=0&limit=200");
    state.messages = data.messages || [];
    await localMemory.setMessages(state.user?.id, id, state.messages);
    state.error = "";
  } catch (error) {
    state.messages = await localMemory.getMessages(state.user?.id, id);
    state.error = state.messages.length
      ? "Нет связи с облаком. Показана локальная копия сообщений."
      : error.message;
  }
  render();
}
async function refreshOperation(operationId) {
  const data = await api("/api/operations/" + encodeURIComponent(operationId));
  return data.operation;
}
async function refreshMessages(conversationId) {
  if (!conversationId) return;
  const data = await api("/api/conversations/" + encodeURIComponent(conversationId) + "/messages?afterSequence=0&limit=200");
  state.conversationId = conversationId;
  state.messages = data.messages || [];
  await localMemory.setMessages(state.user?.id, conversationId, state.messages);
  await refreshHistory();
  render();
}
async function reconcile(operationId) {
  let operation;
  try { operation = await refreshOperation(operationId); }
  catch (error) {
    const pending = readPending();
    if (error.status === 404 && pending?.text && !pending.retryAttempted) {
      savePending({ ...pending, retryAttempted: true });
      await sendMessage(pending.text, operationId);
      return;
    }
    state.error = error.message;
    state.pending = pending;
    render();
    return;
  }
  if (operation.conversationId) state.conversationId = operation.conversationId;
  if (operation.status === "running" || operation.status === "created" || operation.status === "reserved" || operation.status === "prepared" || operation.status === "dispatching" || operation.status === "completing") {
    state.streaming = operation.status !== "completing";
    state.completing = operation.status === "completing";
    render();
    window.setTimeout(() => reconcile(operationId), 1500);
    return;
  }
  state.streaming = false;
  state.completing = false;
  if (operation.status === "completed" || operation.status === "failed" || operation.status === "aborted") {
    if (operation.reconciliationStatus === "pending") {
      state.pending = { ...(readPending() || {}), operationId, conversationId: operation.conversationId, status: operation.status };
      savePending(state.pending);
      state.error = "Операция завершена, но расход ожидает сверки. Новые генерации заблокированы.";
      if (operation.conversationId) await refreshMessages(operation.conversationId);
      else render();
      return;
    }
    savePending(null);
    state.error = "";
    await refreshMessages(operation.conversationId);
    return;
  }
  state.pending = { ...(readPending() || {}), operationId, conversationId: operation.conversationId, status: operation.status };
  savePending(state.pending);
  state.error = "Результат генерации неизвестен. Повторная отправка заблокирована до сверки.";
  render();
}
async function recoverPending() {
  const pending = state.pending || readPending();
  if (!pending || !state.user) return;
  state.pending = pending;
  state.operationId = pending.operationId;
  if (pending.conversationId) state.conversationId = pending.conversationId;
  await reconcile(pending.operationId);
}
async function sendMessage(text, existingOperationId = null) {
  const operationId = existingOperationId || crypto.randomUUID();
  state.operationId = operationId;
  state.streaming = true;
  state.completing = false;
  state.error = "";
  savePending({ operationId, conversationId: state.conversationId, text, retryAttempted: Boolean(readPending()?.retryAttempted), createdAt: readPending()?.createdAt || new Date().toISOString() });
  if (!state.messages.some(message => message.operationId === operationId && message.role === "user")) {
    state.messages.push({ role: "user", content: text, operationId });
    state.messages.push({ role: "assistant", content: "", operationId });
  }
  render();
  try {
    const controller = new AbortController();
    state.streamAbortController = controller;
    const streamHeaders = { "Content-Type": "application/json" };
    try { const providerKey = localStorage.getItem("nexus.clodexApiKey.v1"); if (providerKey) streamHeaders["X-CLODEX-API-Key"] = providerKey; } catch {}
    if (state.transport === "bearer" && state.accessToken) streamHeaders.Authorization = "Bearer " + state.accessToken;
    if (state.transport === "cookie" && state.csrfToken) streamHeaders["X-CSRF-Token"] = state.csrfToken;
    const response = await fetch(apiUrl("/api/chat"), {
      method: "POST", credentials: state.transport === "bearer" ? "omit" : "include", signal: controller.signal,
      headers: streamHeaders,
      body: JSON.stringify({ text, operationId, conversationId: state.conversationId })
    });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || "Ошибка генерации: " + response.status);
    }
    if (!contentType.includes("text/event-stream")) {
      const duplicate = await response.json();
      state.conversationId = duplicate.operation?.conversationId || state.conversationId;
      await reconcile(operationId);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || "";
      for (const frame of frames) {
        const event = frame.match(/^event:\s*(.+)$/m)?.[1];
        const dataLine = frame.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (!dataLine) continue;
        const data = JSON.parse(dataLine);
        if (event === "start") state.conversationId = data.conversationId;
        if (event === "completing") { state.completing = true; state.streaming = false; render(); }
        if (event === "delta") {
          const last = state.messages[state.messages.length - 1];
          if (last?.role === "assistant" && last.operationId === operationId) last.content += data.text;
          render();
        }
        if (event === "done") {
          state.completing = data.status === "completing";
          if (data.status === "aborted") state.error = "Генерация остановлена. Расход ожидает сверки.";
        }
        if (event === "error") state.error = data.message || "Поток прерван.";
      }
    }
    await reconcile(operationId);
  } catch (error) {
    state.streaming = false;
    state.completing = false;
    state.error = error.message + " Проверяю состояние операции…";
    render();
    await reconcile(operationId);
  } finally {
    if (state.streamAbortController?.signal.aborted || !state.streaming) state.streamAbortController = null;
  }
}
async function stopGeneration() {
  if (!state.operationId || !state.streaming || state.completing) return;
  const operationId = state.operationId;
  try {
    // Only abort the local SSE after the backend has accepted the Stop request.
    await api("/api/chat/stop", { method: "POST", body: JSON.stringify({ operationId }) });
    state.error = "Остановка подтверждена сервером. Сверяю состояние…";
    state.streamAbortController?.abort();
    state.streaming = false;
    render();
    await reconcile(operationId);
  } catch (error) {
    state.error = "Сервер не подтвердил Stop: " + error.message;
    render();
  }
}
async function logout() {
  try { await api("/api/auth/logout", { method: "POST", body: "{}" }); }
  finally {
    state.user = null; state.csrfToken = null; state.accessToken = null; state.messages = []; state.history = [];
    if (state.transport === "bearer") await SecureToken.clear().catch(() => {});
    state.streaming = false; state.completing = false;
    render();
  }
}
restore();
