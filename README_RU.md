# NEXUS AI Studio 2.1 · Render backend

## Важно про Grosh (проверено по https://grosh.me/integration)

Текущая документация Grosh описывает:
- `POST https://pay.grosh.me/api/payments`
- поле `amount` в USD, а не `amountRub`
- webhook с `paymentId` и `status: "paid"`
- проверку через `GET /api/payments/:paymentId`
- одноразовый платёж.

В открытой документации нет `POST /api/subscriptions` и нет документированного автопродления. Поэтому этот backend после оплаты выдаёт GO/MAX на 30 дней, но автоматическое списание не заявляет. Пользователю потребуется продлевать тариф вручную. Текущие подписи «399 ₽/месяц · автопродление» во frontend нужно изменить на «на 30 дней · ручное продление», пока Grosh не подтвердит рекуррентные платежи отдельно.

Grosh API принимает USD. Сервер намеренно не переводит 399/899 RUB в USD по выдуманному курсу. Для включения checkout задайте `GO_PRICE_USD` и `MAX_PRICE_USD` в Render после выбора точных сумм в долларах. Пока переменные пустые, сервер не создаст платёж.

## Что реализовано

- Express backend, совместимый с Render Web Service.
- PostgreSQL: пользователи (анонимная подписанная браузерная сессия), тарифы, платежи, дневные лимиты, проекты.
- CLODEx OpenAI-compatible `/chat/completions`.
- Команда из 3/6/8 агентов по тарифу.
- `POST /api/studio/run`, `GET /api/projects`, `GET /api/projects/:id`.
- Grosh checkout и webhook с повторной проверкой статуса у Grosh.
- Повторные webhook-события не активируют период повторно.
- Секреты остаются на сервере.

## Ограничение аккаунтов

В текущем frontend нет регистрации/входа. Поэтому MVP использует подписанную HttpOnly cookie как анонимный идентификатор браузера. Это годится для тестирования и привязки тарифа к тому же браузеру, но это ещё не полноценная система аккаунтов: при очистке cookie пользователь потеряет доступ к своему профилю/подписке. Перед публичным запуском нужно добавить регистрацию и вход.

## Развёртывание

1. Создай PostgreSQL database (например, Render PostgreSQL или Neon).
2. Скопируй `DATABASE_URL` из базы.
3. Загрузи содержимое папки в GitHub repository.
4. В Render выбери New → Blueprint и подключи репозиторий с `render.yaml`, либо создай Web Service вручную:
   - Build: `npm install`
   - Start: `npm start`
   - Runtime: Node
5. В Environment добавь:
   - `DATABASE_URL`
   - `SESSION_SECRET` (длинная случайная строка минимум 32 символа)
   - `CLODEX_API_KEY`
   - `CLODEX_BASE_URL=https://clodex.xyz/v1`
   - `CLODEX_MODEL=gemini-3.1-flash-lite`
   - `GROSH_API_TOKEN`
   - `PUBLIC_URL=https://ИМЯ-СЕРВИСА.onrender.com`
   - `GO_PRICE_USD` и `MAX_PRICE_USD` после определения USD цен.
6. В Grosh укажи webhook:
   `https://ИМЯ-СЕРВИСА.onrender.com/api/webhooks/grosh`
7. Проверка:
   `https://ИМЯ-СЕРВИСА.onrender.com/api/health`

## Frontend

Положи текущие `index.html`, `style.css`, `script.js` в папку `public/`.
Текущий `script.js` уже вызывает:
- `POST /api/studio/run`
- `POST /api/billing/checkout`
- `GET /api/billing/me`

Для правильного обновления проектов после перезагрузки фронтенд позже нужно подключить к `GET /api/projects`. Сейчас клиентский список проектов пока локальный.

## Лимиты и модели

Сервер сам определяет тариф, количество агентов и дневной лимит. Значения `plan` и `agents`, присланные браузером, не используются как источник прав доступа.
По умолчанию все агенты используют `CLODEX_MODEL`. Можно задать отдельные модели:
`CLODEX_MODEL_DIRECTOR`, `CLODEX_MODEL_PROGRAMMER`, `CLODEX_MODEL_DESIGNER`,
`CLODEX_MODEL_ENGINEER`, `CLODEX_MODEL_TESTER`, `CLODEX_MODEL_SECURITY`,
`CLODEX_MODEL_PERFORMANCE`, `CLODEX_MODEL_ANALYST`.

## Важное для Render Free

Бесплатный веб-сервис может засыпать после периода бездействия, поэтому первый запрос после сна иногда медленный. Не используй временную файловую систему сервиса для хранения данных: проекты и платежи хранятся в PostgreSQL.
