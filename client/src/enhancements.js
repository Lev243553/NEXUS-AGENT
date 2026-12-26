const appRoot = document.querySelector("#app");
const THEME_KEY = "nexus.theme";
let currentTheme = "dark";
try { currentTheme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"; } catch {}

function applyTheme() {
  document.documentElement.dataset.theme = currentTheme;
}
function fallbackCopy(text, done) {
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  try { document.execCommand("copy"); done(); } finally { field.remove(); }
}
function copyText(text, button) {
  const label = button.textContent;
  const done = () => {
    button.textContent = "✓  Скопировано";
    window.setTimeout(() => { button.textContent = label; }, 1300);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function makeWorkspace(shell, historyPanel, messagePanel, form) {
  let workspace = shell.querySelector(":scope > .nexus-workspace");
  if (!workspace) {
    workspace = document.createElement("div");
    workspace.className = "nexus-workspace";
    const sidebar = document.createElement("aside");
    sidebar.className = "nexus-sidebar";
    sidebar.setAttribute("aria-label", "История диалогов");
    const chat = document.createElement("section");
    chat.className = "nexus-chat-column";
    chat.setAttribute("aria-label", "Окно чата");
    shell.insertBefore(workspace, historyPanel);
    workspace.append(sidebar, chat);
  }
  const sidebar = workspace.querySelector(".nexus-sidebar");
  const chat = workspace.querySelector(".nexus-chat-column");
  if (historyPanel && historyPanel.parentElement !== sidebar) sidebar.append(historyPanel);
  if (messagePanel && messagePanel.parentElement !== chat) chat.append(messagePanel);
  if (form && form.parentElement !== chat) chat.append(form);
  return { workspace, sidebar, chat };
}
function addEmptyState(messagePanel) {
  const hasMessages = Boolean(messagePanel.querySelector(".message"));
  let empty = messagePanel.querySelector(".nexus-empty-state");
  if (hasMessages) {
    empty?.remove();
    return;
  }
  if (empty) return;
  empty = document.createElement("div");
  empty.className = "nexus-empty-state";
  const mark = document.createElement("div");
  mark.className = "nexus-empty-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "✳";
  const title = document.createElement("h1");
  title.textContent = "С чего начнём?";
  const description = document.createElement("p");
  description.textContent = "Исследуй идеи, разбирайся в сложных задачах и создавай проекты вместе с NEXUS AI PRO.";
  const note = document.createElement("span");
  note.className = "nexus-empty-note";
  note.textContent = "CLODEX · AI workspace";
  empty.append(mark, title, description, note);
  messagePanel.append(empty);
}
function enhance() {
  if (!appRoot) return;
  applyTheme();
  const shell = appRoot.querySelector(".shell");
  if (!shell) return;
  shell.classList.add("nexus-shell");
  const top = shell.querySelector(":scope > .top");
  if (top) {
    const brand = top.querySelector(".brand");
    if (brand && !brand.querySelector(".nexus-brand-mark")) {
      const mark = document.createElement("span");
      mark.className = "nexus-brand-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = "✳";
      brand.prepend(mark);
    }
    const email = top.querySelector(".muted");
    if (email) email.title = email.textContent;
    if (!top.querySelector("[data-nexus-theme]")) {
      const group = document.createElement("div");
      group.className = "nexus-top-actions";
      const engine = document.createElement("span");
      engine.className = "nexus-engine";
      engine.textContent = "● CLODEX ENGINE";
      const theme = document.createElement("button");
      theme.type = "button";
      theme.className = "nexus-theme-toggle";
      theme.dataset.nexusTheme = "1";
      theme.setAttribute("aria-label", "Переключить тему");
      theme.title = "Переключить тему";
      theme.textContent = currentTheme === "dark" ? "☼" : "☾";
      theme.addEventListener("click", () => {
        currentTheme = currentTheme === "dark" ? "light" : "dark";
        try { localStorage.setItem(THEME_KEY, currentTheme); } catch {}
        applyTheme();
        theme.textContent = currentTheme === "dark" ? "☼" : "☾";
      });
      group.append(engine, theme);
      top.append(group);
    }
  }

  const historyPanel = [...shell.querySelectorAll(".panel")].find(panel => panel.querySelector(":scope > strong")?.textContent?.trim() === "Диалоги");
  const messagePanel = shell.querySelector(".messages");
  const form = shell.querySelector("form.composer");
  if (historyPanel && messagePanel && form) {
    const { sidebar } = makeWorkspace(shell, historyPanel, messagePanel, form);
    historyPanel.classList.add("nexus-history-panel");
    const historyRow = historyPanel.querySelector(".history");
    if (historyRow) {
      historyRow.setAttribute("aria-label", "Список диалогов");
      if (!historyPanel.querySelector("[data-nexus-search]")) {
        const search = document.createElement("input");
        search.type = "search";
        search.placeholder = "Поиск по диалогам…";
        search.className = "nexus-history-search";
        search.dataset.nexusSearch = "1";
        search.setAttribute("aria-label", "Поиск по диалогам");
        search.addEventListener("input", () => {
          const query = search.value.trim().toLocaleLowerCase();
          for (const button of historyRow.querySelectorAll("button")) {
            button.hidden = !button.textContent.toLocaleLowerCase().includes(query);
          }
        });
        historyRow.before(search);
      }
    }
    const newChat = [...historyPanel.querySelectorAll("button")].find(button => button.textContent.trim() === "Новый диалог");
    if (newChat) {
      newChat.classList.add("nexus-new-chat");
      if (!newChat.dataset.nexusDecorated) {
        newChat.dataset.nexusDecorated = "1";
        const mark = document.createElement("span");
        mark.setAttribute("aria-hidden", "true");
        mark.textContent = "+";
        mark.style.fontSize = "18px";
        newChat.prepend(mark);
      }
    }
    addEmptyState(messagePanel);
    const input = form.querySelector("textarea");
    if (input) {
      input.setAttribute("aria-label", "Сообщение для NEXUS AI");
      input.setAttribute("maxlength", "30000");
      input.rows = 1;
      input.placeholder = "Спроси о чём угодно…";
      if (!form.querySelector("[data-nexus-prompts]")) {
        const prompts = document.createElement("div");
        prompts.className = "nexus-quick-prompts";
        prompts.dataset.nexusPrompts = "1";
        for (const value of ["Помоги с кодом", "Составь план проекта", "Объясни сложную тему", "Улучши мой текст"]) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "nexus-prompt";
          button.textContent = value;
          button.addEventListener("click", () => {
            input.value = value;
            input.focus();
            input.dispatchEvent(new Event("input", { bubbles: true }));
          });
          prompts.append(button);
        }
        input.before(prompts);
      }
      if (!input.dataset.nexusAutosize) {
        input.dataset.nexusAutosize = "1";
        const resize = () => {
          input.style.height = "auto";
          input.style.height = Math.min(input.scrollHeight, 220) + "px";
        };
        input.addEventListener("input", resize);
        resize();
      }
      if (!input.dataset.nexusShortcut) {
        input.dataset.nexusShortcut = "1";
        input.addEventListener("keydown", event => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            form.requestSubmit();
          }
        });
      }
    }
    if (!form.querySelector("[data-nexus-counter]")) {
      const counter = document.createElement("div");
      counter.className = "nexus-composer-meta";
      counter.dataset.nexusCounter = "1";
      counter.textContent = "Enter — новая строка · Ctrl + Enter — отправить";
      input?.addEventListener("input", () => {
        counter.textContent = input.value.length.toLocaleString("ru-RU") + " / 30 000 символов";
      });
      form.append(counter);
    }
    for (const message of messagePanel.querySelectorAll(".message.assistant")) {
      if (!message.dataset.nexusCopy && message.textContent.trim()) {
        message.dataset.nexusCopy = "1";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "nexus-copy";
        copy.textContent = "▢  Копировать ответ";
        copy.setAttribute("aria-label", "Скопировать ответ");
        copy.addEventListener("click", () => copyText(message.textContent, copy));
        message.insertAdjacentElement("afterend", copy);
      }
    }
  }

  if (top && !top.querySelector("[data-nexus-settings]")) {
    const settingsButton = document.createElement("button");
    settingsButton.type = "button";
    settingsButton.className = "nexus-theme-toggle";
    settingsButton.dataset.nexusSettings = "1";
    settingsButton.textContent = "⚙";
    settingsButton.setAttribute("aria-label", "Настройки подключений");
    settingsButton.title = "Настройки подключений";
    top.querySelector(".nexus-top-actions")?.append(settingsButton);
    settingsButton.addEventListener("click", () => {
      let dialog = shell.querySelector("[data-nexus-settings-dialog]");
      if (!dialog) {
        dialog = document.createElement("section");
        dialog.dataset.nexusSettingsDialog = "1";
        dialog.className = "panel";
        dialog.style.cssText = "position:fixed;z-index:1000;inset:50% auto auto 50%;transform:translate(-50%,-50%);width:min(92vw,520px);padding:24px;box-shadow:0 24px 80px #000b;border:1px solid var(--line,#303746);background:var(--panel,#11151d);";
        const title = document.createElement("h2"); title.textContent = "Подключения";
        const description = document.createElement("p"); description.textContent = "Ключ CLODEX API хранится только в этом браузере и отправляется серверу по HTTPS при генерации.";
        const label = document.createElement("label"); label.textContent = "CLODEX API key"; label.style.display = "block";
        const field = document.createElement("input"); field.type = "password"; field.autocomplete = "off"; field.placeholder = "Вставь API-ключ"; field.style.cssText = "width:100%;margin:10px 0;padding:14px;border-radius:12px;";
        try { field.value = localStorage.getItem("nexus.clodexApiKey.v1") || ""; } catch {}
        const status = document.createElement("p"); status.className = "muted"; status.textContent = field.value ? "Ключ сохранён на этом устройстве." : "Ключ пока не добавлен.";
        const actions = document.createElement("div"); actions.className = "actions";
        const save = document.createElement("button"); save.type = "button"; save.className = "primary"; save.textContent = "Сохранить";
        const clear = document.createElement("button"); clear.type = "button"; clear.textContent = "Удалить ключ";
        const close = document.createElement("button"); close.type = "button"; close.textContent = "Закрыть";
        save.addEventListener("click", () => { const value = field.value.trim(); if (!value) { status.textContent = "Введи ключ или нажми «Удалить ключ»."; return; } localStorage.setItem("nexus.clodexApiKey.v1", value); status.textContent = "Ключ сохранён на этом устройстве."; });
        clear.addEventListener("click", () => { localStorage.removeItem("nexus.clodexApiKey.v1"); field.value = ""; status.textContent = "Ключ удалён с этого устройства."; });
        close.addEventListener("click", () => dialog.remove());
        actions.append(save, clear, close); label.append(field); dialog.append(title, description, label, status, actions); shell.append(dialog);
      }
    });
  }

  const auth = shell.querySelector(".auth");
  if (auth && !auth.querySelector(".nexus-auth-note")) {
    const note = document.createElement("div");
    note.className = "nexus-auth-note";
    note.textContent = "Защищённая сессия · CLODEX API остаётся на сервере";
    auth.append(note);
  }
}
if (appRoot) {
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      enhance();
    });
  });
  observer.observe(appRoot, { childList: true, subtree: true });
  enhance();
}
