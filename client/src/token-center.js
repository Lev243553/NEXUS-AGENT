const app = document.querySelector("#token-app");
const state = { user: null, csrf: null, balance: 0, ledger: [], isAdmin: false, keys: [], createdKeys: [], busy: false, notice: "", error: "" };
const fmt = value => new Intl.NumberFormat("ru-RU").format(Number(value) || 0);
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]);
async function api(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = { ...(options.body ? { "Content-Type":"application/json" } : {}), ...(options.headers || {}) };
  if (state.csrf && ["POST","PUT","PATCH","DELETE"].includes(method)) headers["X-CSRF-Token"] = state.csrf;
  const response = await fetch(path, { ...options, headers, credentials:"include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Ошибка запроса: " + response.status);
  return data;
}
function setMessage(message = "", error = false) {
  state.notice = error ? "" : message;
  state.error = error ? message : "";
}
function shell(content) {
  app.innerHTML = `<header class="top"><a class="brand" href="./index.html"><span class="brand-mark">N</span><span>NEXUS <b>ULTRA</b></span></a><span class="top-label">TOKEN CENTER <i></i></span></header><section class="wrap">${content}</section><footer>SECURE CREDIT LEDGER <span>·</span> NEXUS AI PRO</footer>`;
}
function renderAuth() {
  shell(`<section class="auth-card">
    <div class="eyebrow">ACCOUNT ACCESS</div><h1>Твой баланс.<br><span>Твои правила.</span></h1>
    <p class="muted">Войди или создай аккаунт, чтобы ключи и баланс сохранялись между устройствами.</p>
    <div class="tabs"><button class="tab active" data-mode="login">Войти</button><button class="tab" data-mode="register">Создать аккаунт</button></div>
    <form id="auth-form"><label>Email<input name="email" type="email" autocomplete="email" placeholder="you@example.com" required></label><label>Пароль<input name="password" type="password" minlength="12" autocomplete="current-password" placeholder="Минимум 12 символов" required></label><button class="primary full" type="submit">Продолжить <span>↗</span></button></form>
    <p class="hint">Пароль хранится в виде стойкого хеша. Не используй пароль от других сервисов.</p>
    <p class="message ${state.error ? "error" : ""}">${esc(state.error || state.notice)}</p>
  </section>`);
  let mode = "login";
  app.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => {
    mode = button.dataset.mode;
    app.querySelectorAll("[data-mode]").forEach(item => item.classList.toggle("active", item === button));
    const password = app.querySelector('[name="password"]');
    password.autocomplete = mode === "register" ? "new-password" : "current-password";
    app.querySelector("#auth-form .primary").innerHTML = mode === "register" ? "Создать аккаунт <span>↗</span>" : "Войти <span>↗</span>";
  }));
  app.querySelector("#auth-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (state.busy) return;
    state.busy = true;
    const form = new FormData(event.currentTarget);
    try {
      const data = await api("/api/auth/" + mode, { method:"POST", body:JSON.stringify({ email:form.get("email"), password:form.get("password") }) });
      state.user = data.user; state.csrf = data.csrfToken || null;
      await loadDashboard();
    } catch (error) { setMessage(error.message, true); renderAuth(); }
    finally { state.busy = false; }
  });
}
function renderDashboard() {
  const admin = state.isAdmin ? `<section class="panel admin-panel">
    <div class="panel-head"><div><div class="eyebrow">ADMIN CONSOLE</div><h2>Создать ключи</h2></div><span class="admin-pill">ADMIN</span></div>
    <form id="create-form" class="create-grid">
      <label>Кредитов на ключ<input name="amount" type="number" min="1" max="1000000000" value="1000000" required></label>
      <label>Количество<input name="count" type="number" min="1" max="100" value="1" required></label>
      <label>Срок, дней<input name="expiryDays" type="number" min="0" max="3650" value="0"><small>0 = без срока</small></label>
      <button class="primary create-button" type="submit">Сгенерировать <span>＋</span></button>
    </form>
    ${state.createdKeys.length ? `<div class="generated"><div class="generated-head"><b>Новые ключи · показываются один раз</b><button id="copy-all" class="quiet" type="button">Копировать все</button></div>${state.createdKeys.map(item => `<div class="key-row"><code>${esc(item.code)}</code><button class="copy-one" data-code="${esc(item.code)}" type="button" aria-label="Копировать ключ">⧉</button></div>`).join("")}</div>` : ""}
    <div class="keys-head"><b>Последние ключи</b><span>${state.keys.length} записей</span></div>
    <div class="key-list">${state.keys.length ? state.keys.map(key => `<div class="stored-key"><div><b>${fmt(key.amount)} кредитов</b><small>${new Date(key.createdAt).toLocaleString("ru-RU")} · ${key.expiresAt ? "до " + new Date(key.expiresAt).toLocaleDateString("ru-RU") : "без срока"}</small></div><span class="status ${esc(key.status)}">${key.status === "active" ? "Активен" : key.status === "redeemed" ? "Использован" : key.status === "revoked" ? "Отозван" : "Истёк"}</span>${key.status === "active" ? `<button class="revoke" data-id="${esc(key.id)}" type="button">Отозвать</button>` : ""}</div>`).join("") : '<p class="muted empty">Пока нет созданных ключей.</p>'}</div>
  </section>` : "";
  shell(`<section class="hero"><div><div class="eyebrow">PERSONAL TOKEN WALLET</div><h1>Твой ресурс.<br><span>Под твоим контролем.</span></h1><p class="muted">${esc(state.user.email || "Аккаунт NEXUS")}</p></div><button id="logout" class="quiet" type="button">Выйти ↗</button></section>
  <section class="balance-card"><div class="balance-top"><span>ДОСТУПНЫЙ БАЛАНС</span><span class="live"><i></i> SYNCED</span></div><div class="balance-number">${fmt(state.balance)}<small> CR</small></div><div class="balance-bottom"><span>NEXUS CREDITS</span><span>Пополнение через одноразовый ключ</span></div></section>
  <section class="panel redeem-panel"><div><div class="eyebrow">REDEEM CODE</div><h2>Есть ключ пополнения?</h2><p class="muted">Введи одноразовый код. После успешной активации он больше не сработает.</p></div><form id="redeem-form" class="redeem-form"><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="NEXUS-XXXXXX-XXXXXX-XXXXXX" required><button class="primary" type="submit">Активировать <span>↗</span></button></form></section>
  ${admin}
  <section class="panel history-panel"><div class="panel-head"><div><div class="eyebrow">ACTIVITY</div><h2>История баланса</h2></div><span class="count">${state.ledger.length} операций</span></div>${state.ledger.length ? state.ledger.map(item => `<div class="ledger-row"><div><b>${esc(item.description)}</b><small>${new Date(item.createdAt).toLocaleString("ru-RU")}</small></div><strong>+${fmt(item.amount)} CR</strong></div>`).join("") : '<p class="muted empty">Пополнения появятся здесь после активации первого ключа.</p>'}</section>
  <p class="message ${state.error ? "error" : ""}">${esc(state.error || state.notice)}</p>
  <p class="fineprint">Кредиты отражают пополнения кошелька. Автоматическое списание по фактическому использованию AI-моделей подключается отдельно после настройки тарификации провайдера.</p>`);
  app.querySelector("#logout").addEventListener("click", async () => {
    try { await api("/api/auth/logout", { method:"POST", body:"{}" }); } catch {}
    state.user = null; state.csrf = null; state.isAdmin = false; setMessage("Сессия завершена."); renderAuth();
  });
  app.querySelector("#redeem-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    try {
      const code = new FormData(event.currentTarget).get("code");
      const result = await api("/api/tokens/redeem", { method:"POST", body:JSON.stringify({ code }) });
      setMessage("Начислено " + fmt(result.added) + " кредитов.");
      await loadDashboard();
    } catch (error) { setMessage(error.message, true); renderDashboard(); }
    finally { button.disabled = false; }
  });
  if (state.isAdmin) {
    app.querySelector("#create-form").addEventListener("submit", async event => {
      event.preventDefault();
      const button = event.currentTarget.querySelector("button");
      button.disabled = true;
      const data = new FormData(event.currentTarget);
      try {
        const result = await api("/api/tokens/admin/keys", { method:"POST", body:JSON.stringify({ amount:Number(data.get("amount")), count:Number(data.get("count")), expiryDays:Number(data.get("expiryDays")) }) });
        state.createdKeys = result.keys || [];
        setMessage("Создано ключей: " + state.createdKeys.length);
        await loadDashboard();
      } catch (error) { setMessage(error.message, true); renderDashboard(); }
      finally { button.disabled = false; }
    });
    app.querySelectorAll(".revoke").forEach(button => button.addEventListener("click", async () => {
      if (!confirm("Отозвать этот ключ?")) return;
      try { await api("/api/tokens/admin/keys/" + encodeURIComponent(button.dataset.id) + "/revoke", { method:"POST", body:"{}" }); setMessage("Ключ отозван."); await loadDashboard(); }
      catch (error) { setMessage(error.message, true); renderDashboard(); }
    }));
    app.querySelectorAll(".copy-one").forEach(button => button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(button.dataset.code);
      button.textContent = "✓";
    }));
    app.querySelector("#copy-all")?.addEventListener("click", async () => {
      await navigator.clipboard.writeText(state.createdKeys.map(item => item.code).join("\n"));
      app.querySelector("#copy-all").textContent = "Скопировано ✓";
    });
  }
}
async function loadDashboard() {
  const data = await api("/api/tokens/me");
  state.balance = data.balance || 0; state.ledger = data.ledger || []; state.isAdmin = Boolean(data.isAdmin);
  if (state.isAdmin) {
    try { state.keys = (await api("/api/tokens/admin/keys")).keys || []; }
    catch { state.keys = []; }
  } else { state.keys = []; state.createdKeys = []; }
  renderDashboard();
}
async function boot() {
  try {
    const data = await api("/api/auth/session");
    state.user = data.user; state.csrf = data.csrfToken || null;
    await loadDashboard();
  } catch { renderAuth(); }
}
boot().catch(error => { setMessage(error.message, true); renderAuth(); });