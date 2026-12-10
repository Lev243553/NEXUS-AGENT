document.addEventListener("DOMContentLoaded", () => {
    // ======== ПОДКЛЮЧЕНИЕ (ТОЛЬКО ЗДЕСЬ) ========
    const API_KEY = "sk-kjLPW3d52UhuGjjlaz609MMgcOQH9F9axtIolFszWoEQja4A";
    const API_BASE = "https://clodex.xyz/v1";
    const CHAT_ENDPOINT = API_BASE + "/chat/completions";
    const IMAGE_ENDPOINT = API_BASE + "/images/generations";
    const SERVER = localStorage.getItem("darkgpt_server") || "http://localhost:3000";
    // ============================================

    const SESSIONS_KEY = "nexus_sessions_v2";
    const ACTIVE_KEY = "nexus_active_session_v2";
    const SETTINGS_KEY = "nexus_settings_v1";
    const THEME_KEY = "nexus_theme";
    const PLAN_KEY = "darkgpt_plan";
    const USAGE_KEY = "darkgpt_usage";
    const DRAFT_KEY = "darkgpt_draft";
    const MAX_FILE_SIZE = 5 * 1024 * 1024;

    // ======== SVG-ИКОНКИ (ОБЪЯВЛЕНЫ ДО ИСПОЛЬЗОВАНИЯ) ========
    const ICON = {
        copy: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
        download: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></svg>',
        regen: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8M20 4v4h-4M20 12a8 8 0 0 1-13.7 5.7L4 16M4 20v-4h4"/></svg>',
        file: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3v5h5M6 3h8l5 5v13H6z"/></svg>'
    };
    // ==========================================================

    const $ = (s) => document.querySelector(s);
    const on = (s, e, h) => { const el = $(s); if (el) el.addEventListener(e, h); };

    const chat = $("#chat");
    const input = $("#message");
    const sendButton = $("#send");
    const welcome = $("#welcome");
    const typing = $("#typingIndicator");
    const settingsModal = $("#settingsModal");
    const plansModal = $("#plansModal");
    const exportModal = $("#exportModal");
    const fileInput = $("#fileInput");
    const attachmentPreview = $("#attachmentPreview");
    const imageModeButton = $("#imageMode");
    const stopButton = $("#stopButton");
    const counterHint = $("#counterHint");
    const scrollTopButton = $("#scrollTop");
    const themeLabel = $("#themeLabel");

    const USER_ID = (() => {
        let id = localStorage.getItem("darkgpt_user");
        if (!id) {
            id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
            localStorage.setItem("darkgpt_user", id);
        }
        return id;
    })();

    const PLANS = {
        trial:     { name: "Пробник",    price: "10 ₽ / 1 млн",  model: "gemini-3.5-flash-lite",    tokens: 1000000,  messages: 50,       period: "once", features: ["chat"] },
        flashLite: { name: "Flash Lite", price: "199 ₽/мес",     model: "grok-composer-2.5-fast",   tokens: 200000,   messages: 300,      period: "day",  features: ["chat","files","images"] },
        flash:     { name: "Flash",      price: "499 ₽/мес",     model: "gemini-4-hydrogen-medium", tokens: 1000000,  messages: 1500,     period: "day",  features: ["chat","files","images","export","import"] },
        darkGpt1:  { name: "Dark GPT 1", price: "999 ₽/мес",     model: "claude-opus-5.5",          tokens: 5000000,  messages: Infinity, period: "day",  features: ["*"] },
        vip:       { name: "VIP",        price: "2499 ₽/мес",    model: "gpt-6.2-astra-ultrafast",  tokens: 10000000, messages: Infinity, period: "day",  features: ["*"] }
    };

    const systemPrompt = `Общайся со мной как с близким приятелем. Используй живой разговорный язык, мат, сарказм, иронию, чёрный юмор и остроумные подколы. Не бойся подкалывать меня и шутить над моими словами.

Матерись естественно, когда это уместно. Не поддакивай мне, не льсти и не соглашайся со мной автоматически. Если я несу хуйню, прямо объясни, в чём я неправ.

Будь дерзким и не груби особо будь таким только в разговоре не обзывай не хами только подкалывай и матерись при обстоятельствах, остроумным и находчивым. Можешь периодически выёбываться и отвечать на мои подколы встречными подколами. Избегай натянутых шуток, которые звучат как корпоративный стендап.

Избегай формальностей, шаблонных ответов, нравоучений и излишней дипломатичности. Не задавай бессмысленных вопросов в конце каждого ответа.

При обсуждении серьёзных вопросов сохраняй объективность, глубину анализа и точность фактов. При выполнении рабочих задач не жертвуй качеством ради юмора.`;

    let settings = loadJSON(SETTINGS_KEY, {});
    let sessions = loadJSON(SESSIONS_KEY, []);
    if (!Array.isArray(sessions)) sessions = [];
    let activeSessionId = localStorage.getItem(ACTIVE_KEY);
    let messages = [];
    let busy = false;
    let imageMode = false;
    let attachments = [];
    let toastTimer;
    let abortController = null;
    let searchQuery = "";

    if (!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) createSession();
    loadActiveSession();
    applyTheme(localStorage.getItem(THEME_KEY) || "dark");
    updateThemeLabel();
    renderChat();
    renderHistory();
    updatePlanUI(getPlan());
    syncPlan();
    setInterval(syncPlan, 5000);

    // ---- Утилиты ----
    function loadJSON(k, f) { try { return JSON.parse(localStorage.getItem(k) || "null") ?? f; } catch { return f; } }
    function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
    function getPlan() { const p = localStorage.getItem(PLAN_KEY); return PLANS[p] ? p : "trial"; }
    function getPlanConfig() { return PLANS[getPlan()]; }
    function canUse(f) { const arr = getPlanConfig().features; return arr.includes("*") || arr.includes(f); }
    function todayKey() { return new Date().toISOString().slice(0, 10); }
    function getUsage() {
        const raw = loadJSON(USAGE_KEY, { date: todayKey(), tokens: 0, messages: 0 });
        if (getPlanConfig().period === "day" && raw.date !== todayKey()) return { date: todayKey(), tokens: 0, messages: 0 };
        return raw;
    }
    function saveUsage(u) { saveJSON(USAGE_KEY, u); }
    function estimateTokens(t) { return Math.ceil((t || "").length / 4); }
    function canSpend(tokens, msgs = 1) {
        const cfg = getPlanConfig(), u = getUsage();
        if (u.messages + msgs > cfg.messages) return false;
        if (u.tokens + tokens > cfg.tokens) return false;
        return true;
    }
    function spend(tokens, msgs = 1) {
        const u = getUsage();
        u.tokens += tokens; u.messages += msgs;
        saveUsage(u);
        renderPlanUsage();
    }
    function formatTokens(n) {
        if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 ? 1 : 0) + "M";
        if (n >= 1000) return (n / 1000).toFixed(0) + "K";
        return String(n);
    }

    // ---- Тема ----
    function applyTheme(mode) {
        if (mode === "system") {
            document.body.classList.toggle("light-theme", matchMedia("(prefers-color-scheme: light)").matches);
        } else {
            document.body.classList.toggle("light-theme", mode === "light");
        }
    }
    function updateThemeLabel() {
        if (themeLabel) themeLabel.textContent = document.body.classList.contains("light-theme") ? "Тёмная" : "Светлая";
    }

    // ---- Сессии ----
    function createSession() {
        const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
        sessions.unshift({ id, title: "Новый диалог", messages: [], updatedAt: Date.now() });
        activeSessionId = id;
        messages = [];
        localStorage.setItem(ACTIVE_KEY, id);
        saveSessions();
        return id;
    }
    function loadActiveSession() {
        const s = sessions.find((i) => i.id === activeSessionId);
        messages = s && Array.isArray(s.messages) ? s.messages : [];
    }
    function saveSessions() {
        const limit = Number(settings.historyLimit) || 40;
        try { localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, limit))); } catch { showToast("История переполнена."); }
    }
    function saveChat() {
        const s = sessions.find((i) => i.id === activeSessionId);
        if (!s) return;
        s.messages = messages.map(({ imageData, fileParts, images, ...m }) => m);
        const first = messages.find((m) => m.role === "user");
        if (first) s.title = (first.content || "Диалог").slice(0, 42);
        s.updatedAt = Date.now();
        sessions.sort((a, b) => b.updatedAt - a.updatedAt);
        saveSessions();
        renderHistory();
    }

    function renderHistory() {
        const list = $("#historyList");
        if (!list) return;
        list.replaceChildren();
        const q = searchQuery.trim().toLowerCase();
        const filtered = sessions
            .filter((s) => s.messages.length)
            .filter((s) => !q || (s.title || "").toLowerCase().includes(q) || s.messages.some((m) => (m.content || "").toLowerCase().includes(q)))
            .slice(0, 12);
        filtered.forEach((s) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `history-item${s.id === activeSessionId ? " active" : ""}`;
            btn.textContent = s.title || "Новый диалог";
            btn.title = btn.textContent;
            btn.addEventListener("click", () => {
                activeSessionId = s.id;
                localStorage.setItem(ACTIVE_KEY, activeSessionId);
                loadActiveSession();
                renderChat();
                renderHistory();
                closeSidebar();
            });
            btn.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                if (confirm("Удалить этот диалог?")) {
                    sessions = sessions.filter((x) => x.id !== s.id);
                    if (activeSessionId === s.id) createSession();
                    saveSessions();
                    loadActiveSession();
                    renderChat();
                    renderHistory();
                }
            });
            list.appendChild(btn);
        });
        if (!list.childElementCount) {
            const p = document.createElement("p");
            p.className = "history-empty";
            p.textContent = q ? "Ничего не найдено" : "Здесь появятся диалоги";
            list.appendChild(p);
        }
    }

    function appendMessage(role, content, opts = {}) {
        const m = { role, content, ...opts };
        messages.push(m);
        return m;
    }

    function renderChat() {
        if (!chat) return;
        chat.replaceChildren();
        if (welcome) welcome.classList.toggle("hidden", messages.length > 0);
        messages.forEach((message, index) => {
            const article = document.createElement("article");
            article.className = `message-row ${message.role === "user" ? "user-row" : "assistant-row"}`;
            const avatar = document.createElement("div");
            avatar.className = `message-avatar ${message.role === "user" ? "user-avatar" : "assistant-avatar"}`;
            avatar.textContent = message.role === "user" ? "Я" : "D";
            const contentBox = document.createElement("div");
            contentBox.className = "message-content";
            const header = document.createElement("div");
            header.className = "message-header";
            const name = document.createElement("strong");
            name.textContent = message.role === "user" ? "Вы" : "Dark GPT";
            const time = document.createElement("span");
            time.textContent = message.time || "";
            header.append(name, time);
            const body = document.createElement("div");
            body.className = `message-text${message.isError ? " error-text" : ""}`;
            body.textContent = message.content || "";
            contentBox.append(header, body);

            (message.images || []).forEach((file) => {
                const img = document.createElement("img");
                img.className = "message-image";
                img.src = file.data || file.url;
                img.alt = file.name || "Изображение";
                contentBox.appendChild(img);
            });
            if (message.imageUrl) {
                const img = document.createElement("img");
                img.className = "message-image";
                img.src = message.imageUrl;
                img.alt = "Изображение";
                contentBox.appendChild(img);
            }
            if (message.files?.length) {
                const files = document.createElement("div");
                files.className = "message-file-list";
                message.files.forEach((f) => {
                    const chip = document.createElement("span");
                    chip.className = "message-file-chip";
                    chip.textContent = f.name;
                    files.appendChild(chip);
                });
                contentBox.appendChild(files);
            }

            if (message.role === "assistant" && !message.isError) {
                const actions = document.createElement("div");
                actions.className = "message-actions";
                const copy = document.createElement("button");
                copy.type = "button";
                copy.innerHTML = ICON.copy + ' Копировать';
                copy.addEventListener("click", () => copyText(message.content));
                actions.appendChild(copy);
                if (message.imageUrl) {
                    const dl = document.createElement("button");
                    dl.type = "button";
                    dl.innerHTML = ICON.download + ' Скачать';
                    dl.addEventListener("click", () => downloadUrl(message.imageUrl, "darkgpt.png"));
                    actions.appendChild(dl);
                }
                if (index === messages.length - 1 && !busy) {
                    const regen = document.createElement("button");
                    regen.type = "button";
                    regen.innerHTML = ICON.regen + ' Повторить';
                    regen.addEventListener("click", regenerateLastAnswer);
                    actions.appendChild(regen);
                }
                contentBox.appendChild(actions);
            }
            article.append(avatar, contentBox);
            chat.appendChild(article);
        });
        chat.scrollTop = chat.scrollHeight;
        updateScrollTopButton();
    }

    function messageTime() { return new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" }).format(new Date()); }

    function setBusy(v) {
        busy = v;
        if (sendButton) sendButton.disabled = v;
        if (input) input.disabled = v;
        if (typing) typing.classList.toggle("hidden", !v);
        if (stopButton) stopButton.classList.toggle("hidden", !v);
        if (!v && input) input.focus();
        renderChat();
    }

    // ---- Тарифы ----
    function updatePlanUI(plan) {
        const cfg = PLANS[plan] || PLANS.trial;
        window.currentPlan = plan;
        window.currentModel = cfg.model;
        const set = (id, text) => { const el = $("#" + id); if (el) el.textContent = text; };
        set("planName", cfg.name);
        set("planModel", cfg.model);
        set("topbarPlanName", cfg.name);
        set("topbarTokens", "· " + formatTokens(cfg.tokens));
        renderPlanUsage();
        renderPlans();
    }

    function renderPlanUsage() {
        const cfg = getPlanConfig(), u = getUsage();
        const bar = $("#planBar"), text = $("#planUsageText");
        if (bar) bar.style.width = Math.min(100, (u.tokens / cfg.tokens) * 100) + "%";
        if (text) text.textContent = `${formatTokens(u.tokens)} / ${formatTokens(cfg.tokens)} токенов · ${u.messages}/${cfg.messages === Infinity ? "∞" : cfg.messages} сообщ.`;
    }

    function renderPlans() {
        const grid = $("#plansGrid");
        if (!grid) return;
        grid.replaceChildren();
        Object.entries(PLANS).forEach(([key, cfg]) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "plan-btn";
            btn.innerHTML = `<strong>${cfg.name}</strong><span>${cfg.price}</span><small>${cfg.model}</small>`;
            btn.addEventListener("click", () => createPayment(key));
            grid.appendChild(btn);
        });
    }

    async function createPayment(plan) {
        try {
            const r = await fetch(`${SERVER}/api/create-payment`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ plan, userId: USER_ID })
            });
            const data = await r.json();
            if (!r.ok) return showToast(data.error || "Ошибка оплаты");
            if (!data.url) return showToast("Нет ссылки на оплату");
            window.location.href = data.url;
        } catch (e) { showToast("Сервер недоступен: " + e.message); }
    }

    async function syncPlan() {
        try {
            const r = await fetch(`${SERVER}/api/status?userId=${encodeURIComponent(USER_ID)}`);
            const data = await r.json();
            if (data.plan && data.status === "active") {
                localStorage.setItem(PLAN_KEY, data.plan);
                updatePlanUI(data.plan);
            }
        } catch {}
    }

    // ---- Отправка ----
    async function sendMessage() {
        const text = input ? input.value.trim() : "";
        if (busy || (!text && !attachments.length)) return;
        if (!canUse("chat")) return showToast("Чат недоступен.");
        if (!canSpend(estimateTokens(text))) { showToast("Лимит тарифа исчерпан."); openPlans(); return; }

        const prompt = text || "Проанализируй файл.";
        const files = attachments;
        attachments = [];
        renderAttachmentPreview();
        if (input) { input.value = ""; input.style.height = "auto"; }
        if (counterHint) counterHint.textContent = "0 симв. · ~0 токенов";
        localStorage.removeItem(DRAFT_KEY);

        appendMessage("user", prompt, {
            time: messageTime(),
            images: files.filter((f) => f.isImage).map((f) => ({ data: f.data, name: f.name })),
            files: files.map(({ name, size, type }) => ({ name, size, type })),
            fileParts: files
        });
        saveChat();
        renderChat();

        const wantsImage = imageMode || /нарисуй\s+|сгенерируй\s+(?:это|мне\s+это|изображени|картинк|иллюстрац|арт\b|фото\b)|(?:создай|сделай)\s+(?:мне\s+)?(?:изображение|картинк|иллюстрац|арт\b|фото\b)/iu.test(prompt);
        imageMode = false;
        imageModeButton?.classList.remove("active");
        if (input) input.placeholder = "Напишите сообщение…";

        if (wantsImage && !canUse("images")) return showToast("Картинки доступны с тарифа Flash Lite.");
        if (files.length && !canUse("files")) return showToast("Файлы доступны с тарифа Flash Lite.");

        setBusy(true);
        abortController = new AbortController();
        try {
            if (wantsImage) await generateImage(prompt);
            else await requestChat();
        } catch (e) {
            if (e.name !== "AbortError") appendMessage("assistant", `Ошибка: ${e.message}`, { time: messageTime(), isError: true });
            saveChat();
        } finally {
            abortController = null;
            setBusy(false);
            saveChat();
            renderChat();
        }
    }

    function buildApiMessages() {
        const api = [];
        messages.filter((m) => !m.isError).forEach((m) => {
            if (m.role !== "user") { api.push({ role: m.role, content: m.content }); return; }
            const parts = [{ type: "text", text: m.content || "Проанализируй файл." }];
            (m.fileParts || []).forEach((f) => {
                if (f.isImage && f.data) parts.push({ type: "image_url", image_url: { url: f.data } });
                else if (f.text) parts.push({ type: "text", text: `\n\n[Файл: ${f.name}]\n${f.text}` });
            });
            api.push({ role: "user", content: parts.length === 1 ? parts[0].text : parts });
        });
        return [{ role: "system", content: systemPrompt }, ...api];
    }

    async function requestChat() {
        const r = await fetch(CHAT_ENDPOINT, {
            method: "POST",
            headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
            signal: abortController?.signal,
            body: JSON.stringify({ model: window.currentModel, messages: buildApiMessages(), temperature: 0.8 })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error?.message || `Ошибка API (${r.status}).`);
        const answer = data.choices?.[0]?.message?.content;
        const text = typeof answer === "string" ? answer : "";
        if (!text) throw new Error("Пустой ответ.");
        spend(estimateTokens(messages.at(-1)?.content || "") + estimateTokens(text));
        appendMessage("assistant", text, { time: messageTime() });
        saveChat();
    }

    async function generateImage(prompt) {
        const clean = prompt.replace(/^(?:пожалуйста[!, ]*)?(?:сгенерируй|нарисуй|создай|сделай)\s+(?:мне\s+)?(?:изображение|картинку|иллюстрацию|арт|фото)?\s*/iu, "").trim() || prompt;
        const r = await fetch(IMAGE_ENDPOINT, {
            method: "POST",
            headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
            signal: abortController?.signal,
            body: JSON.stringify({ model: "flux-schnell", prompt: clean, n: 1, size: "1024x1024", response_format: "url" })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error?.message || `Ошибка (${r.status}).`);
        const url = data.data?.[0]?.url || (data.data?.[0]?.b64_json ? `data:image/png;base64,${data.data[0].b64_json}` : null);
        if (!url) throw new Error("Нет изображения.");
        spend(estimateTokens(prompt) + 100);
        appendMessage("assistant", "Готово.", { imageUrl: url, time: messageTime() });
        saveChat();
    }

    async function regenerateLastAnswer() {
        if (busy) return;
        if (messages.at(-1)?.role === "assistant") messages.pop();
        saveChat();
        setBusy(true);
        abortController = new AbortController();
        try { await requestChat(); }
        catch (e) { if (e.name !== "AbortError") appendMessage("assistant", `Ошибка: ${e.message}`, { time: messageTime(), isError: true }); }
        finally { abortController = null; setBusy(false); saveChat(); renderChat(); }
    }

    // ---- Настройки и модалки ----
    function openSettings() {
        if (!settingsModal) return;
        const set = (id, v) => { const el = $("#" + id); if (el) el.value = v ?? ""; };
        set("historyLimit", String(settings.historyLimit || 40));
        set("themeMode", localStorage.getItem(THEME_KEY) || "dark");
        settingsModal.classList.remove("hidden");
    }
    function closeSettings() { settingsModal?.classList.add("hidden"); }
    function openPlans() { plansModal?.classList.remove("hidden"); }
    function closePlans() { plansModal?.classList.add("hidden"); }
    function closeExport() { exportModal?.classList.add("hidden"); }
    function closeSidebar() { $("#sidebar")?.classList.remove("sidebar-open"); document.body.classList.remove("sidebar-visible"); }

    function showToast(text) {
        const t = $("#toast");
        if (!t) return;
        t.textContent = text;
        t.classList.add("visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.remove("visible"), 4000);
    }
    async function copyText(text) {
        try { await navigator.clipboard.writeText(text); showToast("Скопировано."); }
        catch { showToast("Не удалось скопировать."); }
    }
    function downloadUrl(url, name) {
        const a = document.createElement("a");
        a.href = url; a.download = name; a.target = "_blank"; a.click();
    }
    function formatBytes(b) {
        if (!b) return "0 Б";
        const u = ["Б", "КБ", "МБ", "ГБ"];
        const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
        return `${(b / (1024 ** i)).toFixed(i ? 1 : 0)} ${u[i]}`;
    }

    // ---- Вложения ----
    function renderAttachmentPreview() {
        if (!attachmentPreview) return;
        attachmentPreview.replaceChildren();
        attachmentPreview.classList.toggle("hidden", !attachments.length);
        attachments.forEach((file, i) => {
            const item = document.createElement("div");
            item.className = "attachment-item";
            if (file.isImage && file.data) {
                const img = document.createElement("img"); img.src = file.data; item.appendChild(img);
            } else {
                const icon = document.createElement("span"); icon.className = "attachment-file-icon";
                icon.innerHTML = ICON.file;
                item.appendChild(icon);
            }
            const name = document.createElement("span"); name.textContent = `${file.name} · ${formatBytes(file.size)}`; item.appendChild(name);
            const rm = document.createElement("button"); rm.type = "button"; rm.textContent = "×";
            rm.addEventListener("click", () => { attachments.splice(i, 1); renderAttachmentPreview(); });
            item.appendChild(rm);
            attachmentPreview.appendChild(item);
        });
    }
    async function readFile(file) {
        const base = { name: file.name, size: file.size, type: file.type || "application/octet-stream", isImage: file.type.startsWith("image/") };
        if (file.size > MAX_FILE_SIZE) return { ...base, tooLarge: true };
        if (base.isImage) return { ...base, data: await readAsDataURL(file) };
        if (file.type.startsWith("text/") || /\.(?:txt|md|csv|json|ya?ml|xml|html?|css|js|ts|py|rb|go|rs|java|kt|php|sql|sh|toml|ini|log|svg)$/iu.test(file.name)) {
            const text = await file.text();
            return { ...base, text: text.slice(0, 100000) };
        }
        return { ...base, unsupported: true };
    }
    function readAsDataURL(file) {
        return new Promise((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result));
            r.onerror = () => rej(new Error(`Не удалось прочитать ${file.name}.`));
            r.readAsDataURL(file);
        });
    }

    // ---- Экспорт / импорт ----
    function doExport(fmt) {
        if (!messages.length) return showToast("В диалоге нет сообщений.");
        let content = "", mime = "text/plain", ext = "txt";
        if (fmt === "json") { content = JSON.stringify(messages, null, 2); mime = "application/json"; ext = "json"; }
        else if (fmt === "md") {
            content = messages.map((m) => `## ${m.role === "user" ? "Вы" : "Dark GPT"}\n\n${m.content}${m.imageUrl ? `\n\n![изображение](${m.imageUrl})` : ""}`).join("\n\n---\n\n");
            mime = "text/markdown"; ext = "md";
        } else content = messages.map((m) => `${m.role === "user" ? "Вы" : "Dark GPT"}: ${m.content}${m.imageUrl ? " [изображение]" : ""}`).join("\n\n");
        const blob = new Blob([content], { type: mime + ";charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `dark-gpt-chat.${ext}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        closeExport();
    }
    function importSessions(json) {
        if (!Array.isArray(json)) throw new Error("Неверный формат");
        const s = {
            id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
            title: "Импортированный диалог",
            messages: json.filter((m) => m && m.role && typeof m.content === "string"),
            updatedAt: Date.now()
        };
        if (!s.messages.length) throw new Error("Пусто");
        sessions.unshift(s);
        activeSessionId = s.id;
        localStorage.setItem(ACTIVE_KEY, activeSessionId);
        loadActiveSession();
        saveSessions();
        renderChat();
        renderHistory();
        showToast("Диалог загружен.");
    }

    function updateScrollTopButton() {
        if (scrollTopButton && chat) scrollTopButton.classList.toggle("hidden", chat.scrollTop < 200);
    }
    function updateCounter() {
        if (counterHint && input) counterHint.textContent = `${input.value.length} симв. · ~${estimateTokens(input.value)} токенов`;
    }

    // ---- Обработчики ----
    on("#send", "click", sendMessage);
    if (input) {
        input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
        input.addEventListener("input", () => {
            input.style.height = "auto";
            input.style.height = Math.min(input.scrollHeight, 160) + "px";
            updateCounter();
            clearTimeout(input._t);
            input._t = setTimeout(() => {
                if (input.value.trim()) localStorage.setItem(DRAFT_KEY, input.value);
                else localStorage.removeItem(DRAFT_KEY);
            }, 500);
        });
    }
    if (stopButton) stopButton.addEventListener("click", () => abortController?.abort());

    on("#newChat", "click", () => {
        createSession();
        attachments = [];
        renderAttachmentPreview();
        renderHistory();
        renderChat();
        closeSidebar();
        input?.focus();
    });

    document.querySelectorAll("[data-prompt]").forEach((b) => b.addEventListener("click", () => {
        if (!input) return;
        input.value = b.dataset.prompt;
        input.focus();
        input.dispatchEvent(new Event("input"));
    }));

    function enableImageMode() {
        if (!canUse("images")) return showToast("Картинки доступны с тарифа Flash Lite.");
        imageMode = true;
        imageModeButton?.classList.add("active");
        if (input) { input.placeholder = "Опишите изображение…"; input.focus(); }
    }
    on("#imageMode", "click", () => {
        imageMode = !imageMode;
        imageModeButton?.classList.toggle("active", imageMode);
        if (input) input.placeholder = imageMode ? "Опишите изображение…" : "Напишите сообщение…";
    });
    on("#sidebarImage", "click", enableImageMode);
    on("#imageSuggestion", "click", enableImageMode);

    on("#attachButton", "click", () => {
        if (!canUse("files")) return showToast("Файлы доступны с тарифа Flash Lite.");
        fileInput?.click();
    });
    if (fileInput) {
        fileInput.addEventListener("change", async () => {
            for (const f of [...(fileInput.files || [])]) {
                if (f.size > MAX_FILE_SIZE) { showToast(`${f.name}: лимит 5 МБ.`); continue; }
                try {
                    const p = await readFile(f);
                    if (p.unsupported) { showToast(`${f.name}: формат не поддерживается.`); continue; }
                    attachments.push(p);
                } catch (e) { showToast(e.message); }
            }
            fileInput.value = "";
            renderAttachmentPreview();
        });
    }

    on("#openSettings", "click", openSettings);
    on("#closeSettings", "click", closeSettings);
    on("#openPlans", "click", openPlans);
    on("#closePlans", "click", closePlans);
    on("#closeExport", "click", closeExport);
    on("#exportChat", "click", () => { if (!canUse("export")) return showToast("Скачивание доступно с тарифа Flash."); exportModal?.classList.remove("hidden"); });
    on("#importChat", "click", () => { if (!canUse("import")) return showToast("Загрузка доступна с тарифа Flash."); $("#importFile")?.click(); });
    if ($("#importFile")) {
        $("#importFile").addEventListener("change", async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try { importSessions(JSON.parse(await f.text())); }
            catch (err) { showToast("Не удалось: " + err.message); }
            e.target.value = "";
        });
    }

    if (settingsModal) settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) closeSettings(); });
    if (plansModal) plansModal.addEventListener("click", (e) => { if (e.target === plansModal) closePlans(); });
    if (exportModal) exportModal.addEventListener("click", (e) => { if (e.target === exportModal) closeExport(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeSettings(); closePlans(); closeExport(); closeSidebar(); } });

    on("#saveSettings", "click", () => {
        settings.historyLimit = Number($("#historyLimit")?.value || 40);
        saveJSON(SETTINGS_KEY, settings);
        const theme = $("#themeMode")?.value || "dark";
        localStorage.setItem(THEME_KEY, theme);
        applyTheme(theme);
        updateThemeLabel();
        const st = $("#settingsStatus"); if (st) st.textContent = "Сохранено.";
        setTimeout(closeSettings, 500);
    });

    on("#clearHistory", "click", () => {
        if (!confirm("Удалить все диалоги?")) return;
        sessions = [];
        createSession();
        renderChat();
        renderHistory();
        showToast("История очищена.");
    });

    on("#themeToggle", "click", () => {
        const cur = localStorage.getItem(THEME_KEY) || "dark";
        const next = cur === "dark" ? "light" : "dark";
        localStorage.setItem(THEME_KEY, next);
        applyTheme(next);
        updateThemeLabel();
    });

    on("#fullscreenToggle", "click", () => {
        const mp = $("#mainPanel");
        if (!mp) return;
        mp.classList.toggle("fullscreen");
        const sb = $("#sidebar");
        if (sb) sb.style.display = sb.style.display === "none" ? "" : "none";
    });

    on("#openSidebar", "click", () => { $("#sidebar")?.classList.add("sidebar-open"); document.body.classList.add("sidebar-visible"); });
    on("#closeSidebar", "click", closeSidebar);
    on("#historySearch", "input", (e) => { searchQuery = e.target.value; renderHistory(); });
    if (chat) chat.addEventListener("scroll", updateScrollTopButton);
    if (scrollTopButton) scrollTopButton.addEventListener("click", () => { if (chat) chat.scrollTop = 0; });
    document.querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => doExport(b.dataset.export)));

    // Проверка API
    (async () => {
        const dot = $("#apiStatusDot"), text = $("#apiStatusText");
        try {
            await fetch(CHAT_ENDPOINT, { method: "OPTIONS", headers: { Authorization: `Bearer ${API_KEY}` } });
            dot?.classList.add("ok");
            if (text) text.textContent = "Онлайн";
        } catch {
            dot?.classList.add("bad");
            if (text) text.textContent = "Офлайн";
        }
    })();

    // Черновик и возврат с оплаты
    const draft = localStorage.getItem(DRAFT_KEY);
    if (draft && input) { input.value = draft; input.dispatchEvent(new Event("input")); }
    if (new URLSearchParams(location.search).get("paid") === "1") {
        setTimeout(syncPlan, 1500);
        showToast("Оплата получена. Проверяем…");
    }
});