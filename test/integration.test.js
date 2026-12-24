import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";

const PASSWORD = "Nexus-Test-Password-2026!";
const ORIGIN = "http://localhost:5173";

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function readSse(response) {
  const text = await response.text();
  return text.split(/\r?\n\r?\n/).filter(Boolean).map(frame => {
    const event = frame.match(/^event:\s*(.+)$/m)?.[1];
    const data = frame.match(/^data:\s*(.+)$/m)?.[1];
    return { event, data: data ? JSON.parse(data) : null };
  });
}

async function createHarness(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "nexus-integration-"));
  let mode = "normal";
  let providerRequests = 0;
  let providerClosed = false;
  let preStreamDelayMs = 0;
  let completingDelayMs = 0;
  const provider = http.createServer((req, res) => {
    providerRequests++;
    req.resume();
    req.on("end", () => {
      if (mode === "reject") { res.writeHead(503); res.end("provider unavailable"); return; }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write('data: {"choices":[{"delta":{"content":"partial "}}]}\n\n');
      if (mode === "hang") return;
      res.write('data: {"choices":[{"delta":{"content":"answer"}}]}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise((resolve, reject) => provider.listen(0, "127.0.0.1", error => error ? reject(error) : resolve()));
  const providerUrl = `http://127.0.0.1:${provider.address().port}/v1`;
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  let child;
  async function start() {
    child = spawn(process.execPath, ["backend/server.js"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: directory,
        CLODEX_BASE_URL: providerUrl,
        CLODEX_API_KEY: "integration-test-provider-key",
        ALLOWED_ORIGINS: ORIGIN,
        NODE_ENV: "test",
        NEXUS_TEST_PRE_STREAM_DELAY_MS: String(preStreamDelayMs),
        NEXUS_TEST_COMPLETING_DELAY_MS: String(completingDelayMs)
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let logs = "";
    child.stdout.on("data", chunk => { logs += chunk.toString(); });
    child.stderr.on("data", chunk => { logs += chunk.toString(); });
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error("Backend exited during startup: " + logs);
      try {
        const response = await fetch(baseUrl + "/api/health");
        if (response.ok) return;
      } catch {}
      await wait(100);
    }
    throw new Error("Backend did not become ready: " + logs);
  }
  async function stop() {
    if (!child || child.exitCode !== null) return;
    child.kill("SIGTERM");
    await Promise.race([new Promise(resolve => child.once("exit", resolve)), wait(3000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  await start();

  const api = (route, options = {}) => fetch(baseUrl + route, options);
  async function register(email = "one@example.test", transport = "bearer") {
    const response = await api("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD, transport })
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return { ...body, cookie: response.headers.get("set-cookie") };
  }
  const authHeaders = token => ({ authorization: "Bearer " + token, "content-type": "application/json" });

  t.after(async () => {
    await stop();
    if (!providerClosed) {
      providerClosed = true;
      provider.closeAllConnections?.();
      await new Promise(resolve => provider.close(resolve));
    }
    await rm(directory, { recursive: true, force: true });
  });

  return {
    api, register, authHeaders, baseUrl, directory, port,
    setMode(value) { mode = value; },
    get providerRequests() { return providerRequests; },
    async restart() { await stop(); await start(); },
    async restartWithDelays(preStream, completing) {
      preStreamDelayMs = preStream;
      completingDelayMs = completing;
      await stop();
      await start();
    },
    async stopBackend() { await stop(); }
  };
}

let h;
beforeEach(async t => { h = await createHarness(t); });

test("auth lifecycle, cookie CSRF, mixed transports and public response secrecy", async () => {
  const account = await h.register();
  const session = await h.api("/api/auth/session", { headers: h.authHeaders(account.accessToken) });
  assert.equal(session.status, 200);
  const sessionBody = await session.text();
  for (const forbidden of ["tokenHash", "sessionId", "integration-test-provider-key", h.directory, "stack"]) {
    assert.equal(sessionBody.includes(forbidden), false, "public session leaked " + forbidden);
  }

  const login = await h.api("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "one@example.test", password: PASSWORD, transport: "bearer" })
  });
  assert.equal(login.status, 200);
  const loginBody = await login.json();
  assert.ok(loginBody.accessToken);

  const mixed = await h.api("/api/auth/session", {
    headers: { authorization: "Bearer " + account.accessToken, cookie: "nexus_session=fake" }
  });
  assert.equal(mixed.status, 400);

  const cookieAccount = await h.register("cookie@example.test", "cookie");
  assert.ok(cookieAccount.cookie?.includes("nexus_session="));
  const cookieOnly = { cookie: cookieAccount.cookie.split(";")[0] };
  const denied = await h.api("/api/auth/logout", { method: "POST", headers: { ...cookieOnly, "content-type": "application/json" }, body: "{}" });
  assert.equal(denied.status, 403);
  const allowed = await h.api("/api/auth/logout", {
    method: "POST",
    headers: { ...cookieOnly, origin: ORIGIN, "x-csrf-token": cookieAccount.csrfToken, "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(allowed.status, 200);

  const logout = await h.api("/api/auth/logout", { method: "POST", headers: h.authHeaders(account.accessToken), body: "{}" });
  assert.equal(logout.status, 200);
  const afterLogout = await h.api("/api/auth/session", { headers: h.authHeaders(account.accessToken) });
  assert.equal(afterLogout.status, 401);
});

test("normal SSE lifecycle, idempotent operation replay and ordered paginated history", async () => {
  const account = await h.register();
  const operationId = "operation-normal-0001";
  const response = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "hello integration", operationId })
  });
  assert.equal(response.status, 200);
  const events = await readSse(response);
  assert.deepEqual(events.map(x => x.event), ["start", "delta", "delta", "completing", "done"]);
  assert.deepEqual(events.filter(x => x.event === "delta").map(x => x.data.sequence), [1, 2]);
  const conversationId = events[0].data.conversationId;

  const replay = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "must not dispatch again", operationId })
  });
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).operation.status, "completed");
  assert.equal(h.providerRequests, 1);

  const firstPage = await h.api(`/api/conversations/${conversationId}/messages?limit=1`, { headers: h.authHeaders(account.accessToken) });
  const first = await firstPage.json();
  assert.equal(first.messages.length, 1);
  assert.equal(first.messages[0].role, "user");
  assert.equal(first.messages[0].sequence, 1);
  const secondPage = await h.api(`/api/conversations/${conversationId}/messages?afterSequence=1&limit=1`, { headers: h.authHeaders(account.accessToken) });
  const second = await secondPage.json();
  assert.equal(second.messages[0].role, "assistant");
  assert.equal(second.messages[0].sequence, 2);
  assert.equal(second.hasMore, false);
  const invalidLimit = await h.api(`/api/conversations/${conversationId}/messages?limit=201`, { headers: h.authHeaders(account.accessToken) });
  assert.equal(invalidLimit.status, 400);
});

test("conversation and operation ownership are enforced for reads and Stop", async () => {
  const owner = await h.register("owner@example.test");
  const other = await h.register("other@example.test");
  const operationId = "operation-owner-0001";
  const response = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(owner.accessToken),
    body: JSON.stringify({ text: "owner data", operationId })
  });
  const events = await readSse(response);
  const conversationId = events[0].data.conversationId;

  const чужойДиалог = await h.api(`/api/conversations/${conversationId}/messages`, { headers: h.authHeaders(other.accessToken) });
  assert.equal(чужойДиалог.status, 404);
  const чужаяОперация = await h.api(`/api/operations/${operationId}`, { headers: h.authHeaders(other.accessToken) });
  assert.equal(чужаяОперация.status, 404);
  const чужойStop = await h.api("/api/chat/stop", {
    method: "POST", headers: h.authHeaders(other.accessToken),
    body: JSON.stringify({ operationId })
  });
  assert.equal(чужойStop.status, 404);
});

test("client disconnect becomes reconciliation and remains pending after backend restart", async () => {
  const account = await h.register();
  h.setMode("hang");
  const controller = new AbortController();
  const operationId = "operation-disconnect-0001";
  const response = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "disconnect me", operationId }),
    signal: controller.signal
  }).catch(error => { if (error.name !== "AbortError") throw error; return null; });

  // If the request has not returned headers yet, wait for the provider dispatch and abort it.
  if (response) {
    const reader = response.body.getReader();
    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => {});
  } else {
    controller.abort();
  }

  let operation;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const status = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
    if (status.ok) {
      operation = (await status.json()).operation;
      if (operation.reconciliationStatus === "pending") break;
    }
    await wait(100);
  }
  assert.equal(operation?.reconciliationStatus, "pending");
  assert.equal(operation?.status, "reconciliation_required");

  const blocked = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "must wait for reconciliation", operationId: "operation-blocked-0001" })
  });
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).code, "RECONCILIATION_REQUIRED");

  await h.restart();
  const recovered = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).operation.reconciliationStatus, "pending");
});

test("Stop preserves partial assistant output and is idempotent", async () => {
  const account = await h.register();
  h.setMode("hang");
  const operationId = "operation-stop-0001";
  const response = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "stop me", operationId })
  });
  const reader = response.body.getReader();
  let received = "";
  while (!received.includes("event: delta")) {
    const part = await reader.read();
    if (part.done) break;
    received += new TextDecoder().decode(part.value);
  }
  const conversationId = received.match(/"conversationId":"([^"]+)"/)?.[1];
  assert.ok(conversationId, "SSE start event must include conversationId");

  const stop = await h.api("/api/chat/stop", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ operationId })
  });
  assert.equal(stop.status, 202);
  await reader.cancel().catch(() => {});

  let operation;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const status = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
    operation = (await status.json()).operation;
    if (operation.status === "aborted" || operation.status === "reconciliation_required") break;
    await wait(100);
  }
  assert.equal(operation.status, "aborted");
  assert.equal(operation.reconciliationStatus, "pending");
  const historyResponse = await h.api(`/api/conversations/${conversationId}/messages`, { headers: h.authHeaders(account.accessToken) });
  const history = await historyResponse.json();
  const partialAssistant = history.messages.find(message => message.role === "assistant");
  assert.equal(partialAssistant?.content, "partial ");
  assert.equal(partialAssistant?.partial, true);

  const replayStop = await h.api("/api/chat/stop", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ operationId })
  });
  assert.equal(replayStop.status, 200);
  const status = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
  assert.equal((await status.json()).operation.status, "aborted");
});

test("provider rejection before SSE start is a safe terminal failure", async () => {
  const account = await h.register();
  h.setMode("reject");
  const operationId = "operation-provider-error-0001";
  const response = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "provider rejects", operationId })
  });
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.code, "PROVIDER_UNAVAILABLE");
  const publicText = JSON.stringify(payload);
  for (const forbidden of ["integration-test-provider-key", h.directory, "tokenHash", "stack"]) {
    assert.equal(publicText.includes(forbidden), false, "error response leaked " + forbidden);
  }
  const status = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
  assert.equal((await status.json()).operation.status, "failed");
  assert.equal(h.providerRequests, 1);
});

test("Stop arriving before active stream registration prevents provider dispatch", async () => {
  const account = await h.register();
  await h.restartWithDelays(500, 0);
  const operationId = "operation-stop-before-stream-0001";
  const chatPromise = h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "stop before provider dispatch", operationId })
  });

  let found = false;
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const status = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
    if (status.ok) { found = true; break; }
    await wait(10);
  }
  assert.equal(found, true, "operation must be persisted before the Stop race");
  const stop = await h.api("/api/chat/stop", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ operationId })
  });
  assert.equal(stop.status, 202);

  const chat = await chatPromise;
  assert.equal(chat.status, 200);
  assert.equal((await chat.json()).operation.status, "aborted");
  assert.equal(h.providerRequests, 0, "provider must not receive a stopped pre-dispatch operation");
  const repeatedStop = await h.api("/api/chat/stop", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ operationId })
  });
  assert.equal(repeatedStop.status, 200);
});

test("Stop during completing is idempotent and cannot interrupt finalization", async () => {
  const account = await h.register();
  await h.restartWithDelays(0, 500);
  const operationId = "operation-stop-completing-0001";
  const response = await h.api("/api/chat", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ text: "complete normally", operationId })
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let wire = "";
  while (!wire.includes("event: completing")) {
    const part = await reader.read();
    assert.equal(part.done, false, "stream ended before completing");
    wire += decoder.decode(part.value);
  }

  const stop = await h.api("/api/chat/stop", {
    method: "POST", headers: h.authHeaders(account.accessToken),
    body: JSON.stringify({ operationId })
  });
  assert.equal(stop.status, 200);
  const stopBody = await stop.json();
  assert.equal(stopBody.idempotent, true);
  assert.equal(stopBody.operation.status, "completing");

  while (true) {
    const part = await reader.read();
    if (part.done) break;
  }
  const status = await h.api("/api/operations/" + operationId, { headers: h.authHeaders(account.accessToken) });
  assert.equal((await status.json()).operation.status, "completed");
});
