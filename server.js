import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pg from "pg";
import crypto from "node:crypto";

const { Pool } = pg;
const app = express();
app.set("trust proxy", 1);

const PORT = Number(process.env.PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL;
const SESSION_SECRET = process.env.SESSION_SECRET;
const CLODEX_API_KEY = process.env.CLODEX_API_KEY;
const CLODEX_BASE_URL = (process.env.CLODEX_BASE_URL || "https://clodex.xyz/v1").replace(/\/+$/, "");
const CLODEX_MODEL = process.env.CLODEX_MODEL || "gemini-3.1-flash-lite";
const GROSH_API_TOKEN = process.env.GROSH_API_TOKEN;
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/+$/, "");
const RUB_PER_USD = Number(process.env.RUB_PER_USD || 0);

if (!DATABASE_URL) throw new Error("DATABASE_URL is required");
if (!SESSION_SECRET || SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined
});

const PLANS = {
  start: { price: 0, daily: 2, agents: 3, days: 0 },
  go: { price: 399, daily: 5, agents: 6, days: 30 },
  max: { price: 899, daily: 10, agents: 8, days: 30 }
};

const AGENTS = [
  { id: "director", title: "DIRECTOR", instruction: "Разбери запрос на этапы, составь план и критерии готовности. Не пиши итоговый код." },
  { id: "programmer", title: "PROGRAMMER", instruction: "Создай полный рабочий проект. Верни строго JSON-объект с полями name и files, где files содержит index.html, style.css и script.js. Не используй markdown вокруг JSON." },
  { id: "designer", title: "DESIGNER", instruction: "Определи визуальную систему, UX, адаптивность, доступность и микроанимации. Дай конкретные требования." },
  { id: "engineer", title: "ENGINEER", instruction: "Продумай структуру проекта, архитектуру клиентского кода, обработку ошибок и совместимость." },
  { id: "tester", title: "TESTER", instruction: "Проведи статический анализ требований и будущего кода, перечисли проверки и потенциальные ошибки." },
  { id: "security", title: "SECURITY AUDITOR", instruction: "Проверь требования на XSS, утечки секретов, небезопасные внешние зависимости и обработку пользовательского ввода." },
  { id: "performance", title: "PERFORMANCE ENGINEER", instruction: "Определи способы ускорить загрузку, уменьшить DOM и сетевые запросы, оптимизировать ресурсы." },
  { id: "analyst", title: "PRODUCT ANALYST", instruction: "Проверь полноту продукта, пользовательские сценарии, ясность интерфейса и соответствие исходному запросу." }
];

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public", { extensions: ["html"] }));
app.use(rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: "draft-7", legacyHeaders: false }));

function sign(value) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(value).digest("hex");
}
function getOrCreateUser(req, res) {
  const raw = req.headers.cookie || "";
  const match = raw.match(/(?:^|;\s*)nexus_uid=([a-f0-9-]+)\.([a-f0-9]+)/);
  if (match && sign(match[1]) === match[2]) return match[1];
  const id = crypto.randomUUID();
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append("Set-Cookie", `nexus_uid=${id}.${sign(id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`);
  return id;
}
app.use(async (req, res, next) => {
  try {
    req.userId = getOrCreateUser(req, res);
    await pool.query(
      `INSERT INTO nexus_users(id, plan, plan_expires_at) VALUES($1,'start',NULL)
       ON CONFLICT(id) DO NOTHING`, [req.userId]
    );
    next();
  } catch (e) {
    console.error("session/db error:", e.message);
    res.status(503).json({ error: "База данных временно недоступна." });
  }
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS nexus_users (
      id TEXT PRIMARY KEY,
      plan TEXT NOT NULL DEFAULT 'start',
      plan_expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS nexus_payments (
      payment_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES nexus_users(id),
      plan TEXT NOT NULL,
      amount_usd NUMERIC NOT NULL,
      amount_rub NUMERIC NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      paid_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS nexus_usage (
      user_id TEXT NOT NULL REFERENCES nexus_users(id),
      usage_date DATE NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(user_id, usage_date)
    );
    CREATE TABLE IF NOT EXISTS nexus_projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES nexus_users(id),
      name TEXT NOT NULL,
      files JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE nexus_payments ADD COLUMN IF NOT EXISTS amount_rub NUMERIC NOT NULL DEFAULT 0;
  `);
}

async function currentPlan(userId) {
  const { rows } = await pool.query("SELECT plan, plan_expires_at FROM nexus_users WHERE id=$1", [userId]);
  const user = rows[0];
  if (!user) return "start";
  if (user.plan !== "start" && (!user.plan_expires_at || new Date(user.plan_expires_at) <= new Date())) {
    await pool.query("UPDATE nexus_users SET plan='start', plan_expires_at=NULL WHERE id=$1", [userId]);
    return "start";
  }
  return user.plan;
}

async function callClodex(messages, agentId) {
  if (!CLODEX_API_KEY) throw new Error("На Render не задан CLODEX_API_KEY");
  const model = process.env[`CLODEX_MODEL_${agentId.toUpperCase()}`] || CLODEX_MODEL;
  const response = await fetch(`${CLODEX_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${CLODEX_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ model, messages, temperature: 0.35 })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || data.message || `CLODEx HTTP ${response.status}`);
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error(`Пустой ответ агента ${agentId}`);
  return content;
}

function extractJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("PROGRAMMER не вернул JSON с файлами");
  return JSON.parse(cleaned.slice(start, end + 1));
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "NEXUS AI Studio", time: new Date().toISOString() }));

app.get("/api/billing/me", async (req, res) => {
  const plan = await currentPlan(req.userId);
  const { rows } = await pool.query("SELECT plan_expires_at FROM nexus_users WHERE id=$1", [req.userId]);
  res.json({ plan, expiresAt: rows[0]?.plan_expires_at || null, plans: PLANS });
});

/*
  Grosh's published API accepts `amount` in USD. We keep customer-facing
  plan prices in RUB, then convert using the explicitly configured
  RUB_PER_USD rate. This is not a native fixed-RUB charge; verify the
  provider's displayed/settled RUB amount before enabling live sales.
*/
app.post("/api/billing/checkout", async (req, res) => {
  try {
    if (!GROSH_API_TOKEN) return res.status(503).json({ error: "На Render не задан GROSH_API_TOKEN" });
    const plan = String(req.body?.plan || "").toLowerCase();
    if (!["go", "max"].includes(plan)) return res.status(400).json({ error: "Неизвестный тариф." });
    const amountRub = Number(process.env[`${plan.toUpperCase()}_PRICE_RUB`]);
    if (!Number.isSafeInteger(amountRub) || amountRub <= 0) {
      return res.status(503).json({ error: `Укажи ${plan.toUpperCase()}_PRICE_RUB в рублях в настройках Render.` });
    }
    if (!Number.isFinite(RUB_PER_USD) || RUB_PER_USD <= 0) {
      return res.status(503).json({ error: "Укажи RUB_PER_USD: количество рублей за 1 USD. Grosh принимает сумму в USD." });
    }
    const amount = Math.round((amountRub / RUB_PER_USD) * 100) / 100;
    if (amount <= 0) return res.status(400).json({ error: "После конвертации сумма платежа слишком мала." });
    if (!PUBLIC_URL) return res.status(503).json({ error: "На Render не задан PUBLIC_URL" });

    const payload = `${req.userId}:${plan}:${crypto.randomUUID()}`;
    const groshResponse = await fetch("https://pay.grosh.me/api/payments", {
      method: "POST",
      headers: { "Authorization": `Bearer ${GROSH_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        amount,
        label: `NEXUS AI Studio ${plan.toUpperCase()} · 30 дней`,
        payload,
        webhook: `${PUBLIC_URL}/api/webhooks/grosh`,
        success_url: `${PUBLIC_URL}/?payment=return`
      })
    });
    const payment = await groshResponse.json().catch(() => ({}));
    if (!groshResponse.ok) {
      console.error("Grosh create payment error:", groshResponse.status, payment);
      return res.status(502).json({ error: payment.message || payment.error || `Grosh вернул HTTP ${groshResponse.status}` });
    }
    if (!payment.paymentId || !payment.url) return res.status(502).json({ error: "Grosh не вернул paymentId/url." });
    await pool.query(
      "INSERT INTO nexus_payments(payment_id,user_id,plan,amount_usd,amount_rub,status) VALUES($1,$2,$3,$4,$5,'open')",
      [payment.paymentId, req.userId, plan, amount, amountRub]
    );
    res.json({ url: payment.websiteUrl || payment.url, paymentId: payment.paymentId });
  } catch (e) {
    console.error("checkout error:", e);
    res.status(500).json({ error: "Не удалось создать платёж." });
  }
});

app.post("/api/webhooks/grosh", async (req, res) => {
  try {
    const { paymentId, status } = req.body || {};
    if (!paymentId || status !== "paid") return res.status(200).json({ received: true, ignored: true });

    // Never trust the webhook body alone: confirm status with Grosh API.
    const check = await fetch(`https://pay.grosh.me/api/payments/${encodeURIComponent(paymentId)}`);
    const verified = await check.json().catch(() => ({}));
    if (!check.ok || verified.status !== "paid") return res.status(400).json({ error: "Платёж не подтверждён Grosh." });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT * FROM nexus_payments WHERE payment_id=$1 FOR UPDATE", [paymentId]
      );
      const payment = rows[0];
      if (!payment) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Платёж не найден." });
      }
      if (Number(verified.targetUsd) !== Number(payment.amount_usd)) {
        await client.query("ROLLBACK");
        return res.status(400).json({ error: "Сумма подтверждённого платежа не совпадает с записью." });
      }
      if (payment.status !== "paid") {
        await client.query(
          "UPDATE nexus_payments SET status='paid', paid_at=NOW() WHERE payment_id=$1", [paymentId]
        );
        await client.query(
          `UPDATE nexus_users SET plan=$2, plan_expires_at=NOW()+INTERVAL '30 days' WHERE id=$1`,
          [payment.user_id, payment.plan]
        );
      }
      await client.query("COMMIT");
      res.status(200).json({ received: true });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    console.error("Grosh webhook error:", e);
    res.status(500).json({ error: "Webhook processing failed." });
  }
});

app.post("/api/studio/run", async (req, res) => {
  try {
    const plan = await currentPlan(req.userId);
    const config = PLANS[plan];
    const prompt = String(req.body?.prompt || "").trim();
    if (!prompt) return res.status(400).json({ error: "Пустое описание проекта." });
    if (prompt.length > 12000) return res.status(413).json({ error: "Описание слишком длинное." });

    const today = new Date().toISOString().slice(0, 10);
    const client = await pool.connect();
    let used;
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO nexus_usage(user_id,usage_date,used) VALUES($1,$2,0)
         ON CONFLICT(user_id,usage_date) DO UPDATE SET used=nexus_usage.used
         RETURNING used`, [req.userId, today]
      );
      used = Number(rows[0].used);
      if (used >= config.daily) {
        await client.query("ROLLBACK");
        return res.status(429).json({ error: `Лимит ${config.daily} запросов в день исчерпан.` });
      }
      await client.query("UPDATE nexus_usage SET used=used+1 WHERE user_id=$1 AND usage_date=$2", [req.userId, today]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    const enabled = AGENTS.slice(0, config.agents);
    const logs = [];
    let context = "";
    let finalProject = null;

    for (const agent of enabled) {
      const isProgrammer = agent.id === "programmer";
      const messages = [
        { role: "system", content: `Ты агент ${agent.title} команды NEXUS AI Studio. ${agent.instruction}
Отвечай на русском. Работай только в рамках запроса пользователя. Не выдумывай выполненные тесты.` },
        { role: "user", content: `ЗАПРОС ПОЛЬЗОВАТЕЛЯ:\n${prompt}\n\nКОНТЕКСТ ПРЕДЫДУЩИХ АГЕНТОВ:\n${context.slice(-18000)}\n\n${isProgrammer ? "Верни JSON: {\"name\":\"Название\",\"files\":{\"index.html\":\"...\",\"style.css\":\"...\",\"script.js\":\"...\"}}. Все три файла должны быть полноценными. Экранируй переносы строк корректно." : "Дай конкретный краткий рабочий результат для следующего агента."}` }
      ];
      const output = await callClodex(messages, agent.id);
      logs.push({ agent: agent.id, name: agent.title, status: "completed", output: output.slice(0, 5000) });
      context += `\n\n[${agent.title}]\n${output}`;
      if (isProgrammer) finalProject = extractJson(output);
    }

    if (!finalProject?.files || typeof finalProject.files !== "object") {
      return res.status(502).json({ error: "Команда не вернула файлы проекта.", logs });
    }
    const files = {};
    for (const key of ["index.html", "style.css", "script.js"]) {
      if (typeof finalProject.files[key] === "string") files[key] = finalProject.files[key];
    }
    if (!files["index.html"]) return res.status(502).json({ error: "В результате отсутствует index.html.", logs });
    const id = crypto.randomUUID();
    const name = String(finalProject.name || prompt.slice(0, 60)).slice(0, 100);
    await pool.query(
      "INSERT INTO nexus_projects(id,user_id,name,files) VALUES($1,$2,$3,$4::jsonb)",
      [id, req.userId, name, JSON.stringify(files)]
    );
    res.json({ ok: true, project: { id, name, files }, logs });
  } catch (e) {
    console.error("studio run error:", e);
    res.status(500).json({ error: e.message || "Ошибка генерации проекта." });
  }
});

app.get("/api/projects", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id,name,files,created_at FROM nexus_projects WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50",
    [req.userId]
  );
  res.json({ projects: rows.map(p => ({ id: p.id, name: p.name, files: p.files, createdAt: p.created_at })) });
});

app.get("/api/projects/:id", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id,name,files,created_at FROM nexus_projects WHERE id=$1 AND user_id=$2",
    [req.params.id, req.userId]
  );
  if (!rows[0]) return res.status(404).json({ error: "Проект не найден." });
  res.json({ project: { id: rows[0].id, name: rows[0].name, files: rows[0].files, createdAt: rows[0].created_at } });
});

app.get("/api/billing/return", async (req, res) => {
  res.json({ message: "Вернулись после оплаты. Статус тарифа обновится после подтверждения Grosh webhook.", plan: await currentPlan(req.userId) });
});

app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "API route not found" });
  res.sendFile("index.html", { root: "public" }, err => err && next(err));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Внутренняя ошибка сервера." });
});

await initDb();
app.listen(PORT, "0.0.0.0", () => console.log(`NEXUS Render server listening on ${PORT}`));
