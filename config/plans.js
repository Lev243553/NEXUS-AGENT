const plans = {
  FREE: { price: 0, period: "month", requests: null, agents: 0, priority: "low", models: [
    "glm-5.3:free", "deepseek-v4-flash-0731:free", "deepseek-v4.1-flash-1017:free",
    "deepseek-v4.1-flash-1214:free", "deepseek-v4.1-flash:free", "muse-ember-1.0:free",
    "muse-ember-1.1:free", "muse-spark-1.3:free", "nemotron-3.5-lightning:free",
    "sensenova-6.8-flash-lite:free"
  ], features: ["Текстовый чат", "История", "Копирование", "Базовое программирование"] },
  START: { price: 99, period: "month", requests: 300, agents: 0, priority: "normal", models: [
    "muse-ember", "muse-ember-1.0", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite",
    "glm-5.3-flash", "gpt-6-luna", "muse-spark-1.1", "deepseek-v4-flash",
    "gemini-3-flash", "nemotron-3-ultra"
  ], features: ["300 запросов в месяц", "Быстрая очередь", "Текстовые файлы", "Помощь с кодом"] },
  PLUS: { price: 249, period: "month", requests: 1000, agents: 0, priority: "high", models: [
    "gemini-3.8-flash", "gemini-3.8-flash-high", "deepseek-v4.1-flash-1214",
    "deepseek-v4.1-flash-1017", "step-5", "muse-web", "gemini-4-hydrogen",
    "gemini-4-helium", "qwen4-35b-a3b", "deepseek-v4-pro"
  ], features: ["1 000 запросов в месяц", "Создание файлов", "Генерация изображений с отдельным бюджетом", "Большие проекты"] },
  PRO: { price: 499, period: "month", requests: 2500, agents: 2, priority: "priority", models: [
    "claude-haiku-5.5", "grok-4.7", "minimax-m2.7", "gpt-6-sol", "gpt-6.2-sol",
    "gpt-6.1-sol", "gpt-5.6-sol", "kimi-k3", "kimi-k3.1-pro", "glm-5.4"
  ], features: ["2 500 запросов в месяц", "GitHub-интеграция", "2 AI-агента", "Создание сайтов и приложений"] },
  MAX: { price: 1999, period: "month", requests: 15000, agents: 5, priority: "maximum", models: [
    "gpt-6.3-astra", "gpt-6.3-astra-fast", "gpt-6.2-astra", "gpt-6.2-astra-fast",
    "gpt-6.2-astra-ultrafast", "gpt-6-astra", "gpt-6-astra-fast",
    "claude-opus-5.6", "gemini-4-neon", "gemini-4-neon-xhigh"
  ], features: ["15 000 запросов в месяц", "5 AI-агентов", "Максимальный приоритет", "Максимальные контексты"] }
};
export default plans;
