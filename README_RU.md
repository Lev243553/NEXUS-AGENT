# NEXUS STUDIO v1.0

NEXUS STUDIO превращает текстовое описание идеи в готовый веб-проект с помощью пяти последовательных AI-агентов.

## Команда

1. **Director** — анализирует запрос и формирует план.
2. **Architect** — проектирует структуру и создаёт описание архитектуры.
3. **Designer** — формирует визуальную систему и интерфейс.
4. **Programmer** — пишет код и создаёт файлы приложения.
5. **Tester** — проверяет результат и вносит исправления в файлы.

Все пять агентов доступны на START, GO и MAX. Тарифы различаются дневными лимитами: START — 2 запуска, GO — 5, MAX — 10.

## Стек

- Node.js 20+
- Express 5
- PostgreSQL
- CLODEx API, OpenAI-compatible endpoint
- Модель по умолчанию: `gemini-3.1-flash-lite`
- Frontend: HTML, CSS и JavaScript в `public/`
- Хостинг: Render Web Service

## Переменные Render

Обязательные:
- `DATABASE_URL` — PostgreSQL connection string.
- `SESSION_SECRET` — случайная строка минимум 32 символа.
- `CLODEX_API_KEY` — ключ CLODEx.

Рекомендуемые:
- `CLODEX_BASE_URL=https://clodex.xyz/v1`
- `CLODEX_MODEL=gemini-3.1-flash-lite`
- `PUBLIC_URL=https://ИМЯ-СЕРВИСА.onrender.com`

Для платежей:
- `GROSH_API_TOKEN`

## Render

В репозитории есть `render.yaml`. Можно создать сервис через Blueprint. При ручном создании укажи:

- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Health check: `/api/health`

## API

- `GET /api/health` — состояние сервера и PostgreSQL.
- `GET /api/billing/me` — текущий тариф и дневной лимит.
- `POST /api/studio/run` — запуск команды агентов и генерация файлов.
- `GET /api/projects` — список сохранённых проектов.
- `GET /api/projects/:id` — загрузка проекта.

Ключ CLODEx хранится только на сервере. Браузер получает только готовые файлы проекта.

## Текущие ограничения v1.0

- Генерируются веб-проекты HTML/CSS/JavaScript. Полноценная генерация нативных Android-проектов пока не включена.
- Предпросмотр использует sandboxed iframe.
- APK-экспорт будет отдельным следующим этапом через Capacitor.
- Вход выполняется по анонимной подписанной HttpOnly cookie. Регистрация и восстановление аккаунта ещё не реализованы.
- Агент-тестер выполняет AI-ревью и может исправлять файлы, но это не заменяет запуск реальных браузерных автотестов.
- Бесплатный Render может усыплять сервис после периода бездействия.

## Безопасность

Не добавляй `CLODEX_API_KEY`, `GROSH_API_TOKEN` или `SESSION_SECRET` в GitHub. Все секреты должны находиться только в Render Environment.
