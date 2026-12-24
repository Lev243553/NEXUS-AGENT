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
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  try { document.execCommand("copy"); done(); } finally { field.remove(); }
}
function copyText(text, button) {
  const label = button.textContent;
  const done = () => {
    button.textContent = "Скопировано";
    window.setTimeout(() => { button.textContent = label; }, 1300);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function enhance() {
  if (!appRoot) return;
  applyTheme();
  const top = appRoot.querySelector(".top");
  if (top && !top.querySelector("[data-nexus-theme]")) {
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
  const historyPanel = [...appRoot.querySelectorAll(".shell > .panel")].find(panel => panel.querySelector("strong")?.textContent === "Диалоги");
  if (historyPanel && !historyPanel.querySelector("[data-nexus-search]")) {
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Поиск по диалогам…";
    search.className = "nexus-history-search";
    search.dataset.nexusSearch = "1";
    search.addEventListener("input", () => {
      const query = search.value.trim().toLocaleLowerCase();
      for (const button of historyPanel.querySelectorAll(".history button")) {
        button.hidden = !button.textContent.toLocaleLowerCase().includes(query);
      }
    });
    historyPanel.insertBefore(search, historyPanel.querySelector(".history"));
  }
  const form = appRoot.querySelector("form.composer");
  if (form) {
    const input = form.querySelector("textarea");
    if (input && !form.querySelector("[data-nexus-prompts]")) {
      const prompts = document.createElement("div");
      prompts.className = "nexus-quick-prompts";
      prompts.dataset.nexusPrompts = "1";
      for (const value of ["Помоги разобраться с кодом","Составь план проекта","Объясни сложную тему","Улучши мой текст"]) {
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
      form.insertBefore(prompts, input);
    }
    if (input && !form.querySelector("[data-nexus-counter]")) {
      const counter = document.createElement("div");
      counter.className = "nexus-composer-meta";
      counter.dataset.nexusCounter = "1";
      counter.textContent = "Enter — новая строка · Ctrl + Enter — отправить";
      input.addEventListener("input", () => {
        counter.textContent = input.value.length.toLocaleString("ru-RU") + " / 30 000 символов";
      });
      input.addEventListener("keydown", event => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          form.requestSubmit();
        }
      });
      form.append(counter);
    }
  }
  for (const message of appRoot.querySelectorAll(".message.assistant")) {
    if (!message.dataset.nexusCopy && message.textContent.trim()) {
      message.dataset.nexusCopy = "1";
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "nexus-copy";
      copy.textContent = "▢  Копировать ответ";
      copy.addEventListener("click", () => copyText(message.textContent, copy));
      message.insertAdjacentElement("afterend", copy);
    }
  }
  const auth = appRoot.querySelector(".auth");
  if (auth && !auth.querySelector(".nexus-auth-note")) {
    const note = document.createElement("div");
    note.className = "nexus-auth-note";
    note.textContent = "Защищённая сессия · CLODEX API остаётся на сервере";
    auth.append(note);
  }
}
if (appRoot) {
  const observer = new MutationObserver(() => enhance());
  observer.observe(appRoot, { childList: true, subtree: true });
  enhance();
}
