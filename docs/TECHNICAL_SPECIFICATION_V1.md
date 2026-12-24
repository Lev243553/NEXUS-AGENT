# NEXUS AI PRO — Technical Specification v1.0

**Статус:** архитектурно согласована.  
**Объём:** разделы 01–10.  
**Важно:** документ фиксирует целевую архитектуру, а не утверждает, что описанная система уже реализована.

## 01. Назначение, архитектура и границы релизов

NEXUS AI PRO — модульная AI-платформа с собственным Model Router, каталогом моделей, серверными адаптерами провайдеров, чатом со streaming, хранением истории и последующим Site Builder.

Архитектурный стиль: modular monolith. Предпочтительный стек: TypeScript, React, Vite, Tailwind CSS; Node.js и Fastify на API; серверный AI Router с provider adapters; SSE для доставки потока. JSON Storage допускается только в single-process режиме; PostgreSQL — целевое хранилище следующего этапа. Android планируется позднее через Capacitor.

### Release boundaries

| Релиз | Состав |
|---|---|
| MVP 1.0 | Чат, SSE streaming, Stop, история, переключение моделей, Free-доступ, серверный Model Router, CLODEx Chat Completions adapter |
| 1.1 | Site Builder, безопасный preview, HTML export, управление проектами и неизменяемыми версиями |
| 1.2 | Pro-подписки, платежи, webhooks, расширенные квоты и биллинг |
| 2.0 | Android и расширенные возможности |
| Миграция | Переход JSON Storage на PostgreSQL после проверки целостности |

Функции более поздних релизов не активируются только потому, что для них уже описаны типы или интерфейсы.

## 02. Общие идентификаторы и типы

Единый словарь: `userId`, `publicId`, `requestId`, `messageId`, `conversationId`, `projectId`, `versionId`, `version`, `operationId`, `reservationId`, `subscriptionId`, `createdAt`, `updatedAt`. Временные метки — UTC ISO 8601 с суффиксом `Z`; формат валидируется на границах API и repository, поскольку тип `string` сам по себе формат не гарантирует.

### Публичный и внутренний каталог моделей

`PublicModelInfo` содержит только публичное представление NEXUS: публичный идентификатор, отображаемые название/описание и публично допустимые capability. Он не содержит `providerId`, `providerModelId`, секреты, внутренние тарифы и служебные сведения. `capabilities` означает потенциальную возможность, а не гарантию допуска к вызову в текущем релизе.

Публичный DTO и внутренняя запись каталога — независимые контракты. Внутренний `ModelCatalogEntry` **не наследует** `PublicModelInfo`. Публичный capability и внутренний capability имеют совместимые значения, но разделены именами типов. Внутренняя запись хранит provider mapping, биллинг и серверные флаги:

```ts
export type PublicModelCapability =
  | 'chat'
  | 'site-builder'
  | 'image-generation';

export type InternalModelCapability = PublicModelCapability;

export interface PublicModelInfo {
  publicId: string;
  name: string;
  description?: string;
  capabilities: PublicModelCapability[];
}

export interface ModelCatalogEntry {
  publicId: string;
  name: string;
  description?: string;
  capabilities: InternalModelCapability[];
  providerId: string;
  providerModelId: string;
  enabled: boolean;
  billingMode: 'token' | 'per_request';
  inputPricePer1M?: number;
  outputPricePer1M?: number;
  cachePricePer1M?: number;
  currency?: string;
  pricingSource?: string;
  lastSyncedAt?: string;
}
```

Публичный ответ строится через явный allowlist mapper `toPublicModelInfo(entry)`; запрещено использовать spread всей внутренней записи. В публичный DTO не попадают provider IDs, credentials, внутренние цены, currency, pricingSource, lastSyncedAt и enabled. `capabilities` описывает потенциальную способность, но не runtime-допуск. Допуск проверяется сервером до SSE start по enabled, доступности ключа/канала, capability, endpoint/protocol и release allowlist. Базовый DTO не содержит `releaseAvailable`: решение о допуске остаётся серверным.

Отсутствующее ценовое значение означает неизвестную цену, а не ноль.

### Основные сущности

Общие контракты включают `BaseEntity`, `UserOwnedEntity`, `ModelSelection`, `OperationContext`, `Conversation`, `Message`, `SiteProject`, `SiteVersion`, `UsageReservation`, `ActualUsage`, `Subscription`, `PaymentEvent`, `ActiveStream`, `ActiveStreamRuntime`, `APIError`.

`BaseEntity` применяется к изменяемым сущностям и может содержать `updatedAt`. `SiteVersion` — отдельная неизменяемая сущность без `updatedAt`; она не наследует мутабельную `BaseEntity` напрямую.

`ActiveStreamRuntime` существует только в памяти API-процесса и не сериализуется:

```ts
export interface ActiveStreamRuntime {
  requestId: string;
  userId: string;
  messageId: string;
  status: ActiveStreamStatus;
  abortController: AbortController;
}
```

`ActualUsage`:

```ts
export interface ActualUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  units?: number;
}
```

Все числовые значения usage должны быть конечными и неотрицательными; единицы измерения валидируются.

## 03. AI Router, SSE и отмена

Клиент передаёт `publicId` и требуемый capability (`chat` или `site-builder`), но не выбирает произвольные provider IDs. Provider credentials и внутренние model IDs доступны только серверу.

До открытия SSE и до вызова провайдера Router проверяет:
1. модель существует во внутреннем каталоге;
2. `enabled === true`;
3. модель актуально доступна для активного ключа и канала провайдера;
4. модель поддерживает требуемый capability;
5. endpoint и протокол совместимы с операцией;
6. модель разрешена границами текущего релиза.

Наличие модели в `GET /v1/models` и наличие capability сами по себе не гарантируют успешный вызов. Неявная подмена модели запрещена. Ошибки до начала SSE возвращаются обычным HTTP `APIError`.

### NEXUS SSE contract (AUD-04)

Поток NEXUS → клиент (`text/event-stream`) независим от upstream-потока provider → NEXUS. Для успешного HTTP SSE-ответа порядок событий: ровно один `start`, ноль или более `delta`, затем ровно одно терминальное событие — `done` либо `error`. После terminal event новые события запрещены. Ошибки до отправки `start` возвращаются обычным HTTP `APIError`; после `start` — только terminal SSE `error`, если клиентское соединение ещё открыто.

Нормативные payload-типы:

```ts
export interface SSEStartEvent {
  requestId: string;
  conversationId: string;
  publicId: string;
  timestamp: string; // UTC ISO 8601 ending in Z
}

export interface SSEDeltaEvent {
  requestId: string;
  conversationId: string;
  messageId: string;
  sequence: number; // integer >= 1, contiguous from 1
  content: string;
}

export interface SSEDoneEvent {
  requestId: string;
  conversationId: string;
  messageId: string;
  finishReason: string;
  timestamp: string; // UTC ISO 8601 ending in Z
}

export type SSEPublicErrorCode =
  | 'STREAM_ABORTED'
  | 'STREAM_TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'STORAGE_ERROR';

export interface SSEErrorEvent {
  requestId: string;
  conversationId: string;
  code: SSEPublicErrorCode;
  message: string; // safe public message; no upstream internals
}
```

Wire format: стандартные SSE frames `event: <name>\ndata: <JSON>\n\n`; payload — JSON object соответствующего типа. Heartbeat допускается только как SSE comment frame (`: ping\n\n`) и не является прикладным событием. Повторный/неизвестный/некорректный upstream terminal marker не считается успешным завершением; upstream EOF без валидного terminal marker/finish_reason — неполный ответ, `done` запрещён. Неизвестные или некорректные клиентские события игнорируются как невалидные; клиент не должен считать поток успешным без `done`.

`delta.sequence` начинается с 1 и увеличивается ровно на 1 без пропусков. `done` отправляется только после валидного upstream completion и успешного сохранения итогового assistant message. При ошибке после start отправляется ровно один `error`, если соединение открыто. Частичный текст после Stop, timeout или upstream failure не сохраняется как завершённое сообщение.

User Stop (`POST /api/chat/stop`) проверяет владельца запроса и при открытом соединении завершает поток событием `error` с кодом `STREAM_ABORTED`. Client Disconnect отменяет upstream и очищает ресурсы без записи в закрытый сокет.

### Retry boundary

- До отправки клиенту `start`: допускается ограниченный retry с exponential backoff только для классифицированных временных ошибок.
- После отправки `start` (включая случай после любого `delta`): прозрачный автоматический повтор генерации запрещён.
- Ошибка после `start`: ровно одно терминальное SSE `error`, если соединение открыто.
- Новая генерация после ошибки возможна только по новому запросу пользователя.

### Stop и disconnect

`POST /api/chat/stop` принимает `requestId`; сервер проверяет, что запрос принадлежит текущему `userId`. Stop идемпотентен и не изменяет уже завершённый результат.

Состояния: `running`, `completing`, `completed`, `aborted`, `failed`. Допустимые переходы:
- `running -> aborted` — Stop выиграл гонку;
- `running -> completing` — завершение выиграло гонку, последующий Stop уже не прерывает commit;
- `completing -> completed` — сообщение сохранено, затем отправляется `done`;
- `completing -> failed` — ошибка хранилища, затем `STORAGE_ERROR`, если поток открыт.

Переходы синхронизируются lock/атомарным механизмом. При User Stop upstream отменяется через AbortSignal, а открытый SSE получает ровно один `STREAM_ABORTED`. Client Disconnect — закрытие клиентского соединения: upstream отменяется, запись в закрытый сокет запрещена. Таймеры и listeners очищаются в `finally`.

## 04. Site Builder Security (релиз 1.1)

Сгенерированный HTML считается недоверенным. Preview iframe использует `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`, без `allow-same-origin`. Запрещаются доступ к parent DOM, формы, top navigation, popups, camera/microphone/location, cookies и host storage.

CSP различается по способу доставки:
- `srcdoc`: CSP meta внутри документа; директивы, требующие HTTP response headers (в частности `frame-ancestors`), через meta не обеспечиваются;
- серверный HTML: CSP response headers, включая `frame-ancestors`, и `X-Content-Type-Options: nosniff`;
- `blob:`: отдельное тестирование наследования origin и поведения браузеров.

По умолчанию внешние сетевые подключения запрещаются (`connect-src 'none'`); также ограничиваются object, frame, form и base URI. Сервер проверяет непустое содержимое, кодировку/структуру, UTF-8 byte limit и внутренние маркеры. Секреты не включаются в generation context.

SiteVersion неизменяема; уникальность `(projectId, version)`; rollback создаёт новую версию. Лимит — 50 версий. Удаление — только отдельной явной операцией. Создание версии выполняется атомарно под project lock: получить lock, вычислить следующий номер, проверить лимит, создать запись, атомарно сохранить, освободить lock в finally.

Для Free допускается не более одной активной генерации на `(userId, projectId)`; повторный запрос возвращает HTTP 409 `GENERATION_ALREADY_RUNNING`. Неограниченная очередь запрещена. HTML export сопровождается предупреждением: экспортированный HTML является активным недоверенным контентом вне preview sandbox; безопасность preview не гарантирует безопасность экспортированного файла.

## 05. Storage, квоты и биллинг

Архитектурные сервисы: `StorageRepository`, Entitlement Service, Usage Ledger / `UsageReservation`, Billing Service и Webhook Handler.

`UsageReservation` имеет статусы `reserved`, `committed`, `released`; разрешены только переходы `reserved -> committed` и `reserved -> released`. Используется TTL `expiresAt`; очистка допускается lazy или background. `operationId` уникален в пределах `userId`; повтор операции возвращает существующий результат и не списывает повторно.

JSON Storage: проверка квоты, резервирование и изменение статуса выполняются под общим user/quota lock в одном процессе и одном каталоге данных. Несколько API-инстансов с одним JSON-каталогом запрещены. Для PostgreSQL предусматриваются уникальный индекс `(userId, operationId)` и транзакционные переходы.

Фактическое usage записывается при commit, если провайдер предоставляет достоверные данные. Тарифная политика определяет обработку неудачных попыток. Цены не зашиваются во frontend или общую бизнес-логику; актуальная стоимость сверяется по request ID, usage logs и правилам тарифа. Неизвестные цены/usage нельзя подменять выдуманными нулями.

Subscription statuses: `active`, `past_due`, `canceled`, `expired`; grace period фиксируется отдельным необязательным `gracePeriodEndsAt: ISODateString`, а не отдельным статусом. `PaymentEvent` дедуплицируется по `(provider, providerEventId)` и хранит `providerOccurredAt`.

PaymentEvent уникален по `(provider, providerEventId)`, содержит `providerOccurredAt` для защиты от событий не по порядку. Повторные `processed`/`ignored` возвращают 200 без повторного применения; `received` безопасно продолжает обработку с защитой от гонок; `failed` проходит контролируемый retry/reconciliation после сверки актуального состояния. Обновление события и подписки транзакционно; JSON требует общего lock/recovery. Подпись webhook проверяется.

## 06. Матрица ошибок

| Код | HTTP / канал | Смысл |
|---|---|---|
| `VALIDATION_ERROR` | 400 HTTP | Невалидный запрос |
| `UNAUTHORIZED` | 401 HTTP | Нет аутентификации |
| `FORBIDDEN` | 403 HTTP | Нет прав |
| `NOT_FOUND` | 404 HTTP | Сущность не найдена |
| `CONFLICT` | 409 HTTP | Конфликт состояния |
| `GENERATION_ALREADY_RUNNING` | 409 HTTP | Уже выполняется генерация Site Builder |
| `VERSION_LIMIT_REACHED` | 409 HTTP | Достигнут лимит версий |
| `STREAM_ABORTED` | terminal SSE error | Отмена пользователем |
| `STREAM_TIMEOUT` | terminal SSE error | Превышен timeout |
| `UPSTREAM_ERROR` | terminal SSE error | Ошибка провайдера/неполный поток |
| `STORAGE_ERROR` | terminal SSE error | Ошибка сохранения после start |
| `INTERNAL_SERVER_ERROR` | 500 HTTP | Непредвиденная серверная ошибка |

До SSE start используется HTTP APIError. После start — ровно одно terminal SSE error, если соединение открыто. Публичные сообщения безопасны; внутренние детали остаются в логах.

## 07. Безопасность

- Provider keys и секреты хранятся только на сервере; не отправляются клиенту, не включаются в generated context и не логируются.
- Все user-owned сущности проверяются по `userId`.
- Клиент не может подменить внутренние provider IDs, тарифы, ownership или статус entitlement.
- Ограничиваются размер запроса, список моделей, бюджет, время операции и частота запросов.
- Upstream errors нормализуются; чувствительные сведения провайдера не раскрываются.
- Preview и экспортированный HTML считаются недоверенными.
- Webhook signature проверяется до применения события.
- JSON Storage допускает только один API process и один data directory.

## 08. Критерии приёмки

MVP 1.0:
- клиент получает только PublicModelInfo;
- невалидная, отключённая, недоступная, несовместимая или неразрешённая текущим релизом модель отклоняется до SSE start;
- нет скрытой замены модели;
- delta sequence строго 1, 2, 3...;
- upstream EOF без корректного terminal marker не порождает NEXUS done;
- done отправляется только после сохранения сообщения;
- retry возможен только до start; после start/delta прозрачный retry запрещён;
- Stop проверяет владельца, идемпотентен и корректно разрешает гонку с completion;
- Client Disconnect не приводит к записи в закрытый сокет;
- секреты и providerModelId отсутствуют в публичных ответах и ошибках;
- владение всеми пользовательскими данными проверяется сервером.

Релизы 1.1, 1.2 и 2.0 принимаются по отдельным критериям соответствующих этапов и не считаются частью MVP 1.0.

## 09. Реализация и миграция

Реализация идёт по зависимостям: общие типы и публичный каталог; JSON Storage и ownership; Model Router и CLODEx adapter; SSE/Stop/disconnect; тесты и критерии приёмки. Site Builder, production billing/webhooks и Android остаются за пределами MVP 1.0.

PostgreSQL migration: остановить записи, сделать snapshot, перенести данные, сохранить IDs/ownership/order/immutable versions/subscription states/PaymentEvents/current usage window/active reservations, проверить counts/checksums/quotas/reservations, переключить хранилище и сохранить backup. PostgreSQL не обязателен для MVP, если JSON ограничения соблюдаются. Redis/BullMQ отложены.

## 10. Free Model Catalog & Routing

### 10.1. Server-side model mapping
Каждая доступная клиенту модель получает отдельный уникальный `publicId`. `providerId`, `providerModelId` и служебные сведения провайдера остаются только на сервере. Клиент не передаёт произвольный `providerModelId`. Публичный каталог формируется из проверенных `ModelCatalogEntry`.

### 10.2. Free model classification
Модели с `billing_mode = token` и `endpoints = openai` рассматриваются как кандидаты для текстового Chat Completions. Модели с `billing_mode = per_request` и `image-generation` идут через отдельный Image Generation Adapter. Нулевая цена не гарантирует доступность, отсутствие квот или поддержку всех возможностей. Отсутствующая цена означает unknown, не 0.

### 10.3. Capability validation
До генерации проверяются доступность под активным ключом и каналом, требуемый capability, endpoint/протокол и enabled. Дополнительно проверяется граница текущего релиза. При неуспешной проверке возвращается явная ошибка; неявная подмена запрещена. Capability описывает потенциальную возможность, но не гарантирует допуск.

### 10.4. Pricing and synchronization
Сервер хранит billingMode, доступные тарифные значения, валюту и время последней синхронизации. Тарифы не зашиваются во frontend. Изменения стоимости обновляют серверный каталог. Без достоверных данных об использовании/стоимости значения списаний не выдумываются. Фактические расходы сверяются по request ID и данным провайдера.

### 10.5. Release boundaries
Текстовые бесплатные модели могут использоваться в MVP 1.0 только после проверки доступности и совместимости. Image Generation Adapter не входит в текстовый Chat Completions pipeline. Подключение генерации изображений требует отдельного этапа и критериев приёмки.

### CLODEx Provider Integration Contract

- Сервер синхронизирует модели через авторизованный `GET https://clodex.xyz/v1/models`; фактическая доступность оценивается для конкретного ключа/канала и capability. Одного присутствия ID в списке недостаточно.
- Публичный `PublicModelInfo` отделён от внутреннего `ModelCatalogEntry`.
- Потоки CLODEx → NEXUS и NEXUS → клиент разделены. Adapter проверяет `finish_reason` и корректное терминальное событие upstream. EOF без корректного завершения — неполный ответ; NEXUS `done` запрещён.
- Три отдельных таймаута: connect timeout, response timeout и общий operation deadline.
- Ограниченный exponential backoff разрешён только для классифицированных временных ошибок и только до SSE `start`. Нельзя автоматически повторять 401/403, quota/balance, validation 400 и policy errors. После start/delta прозрачный повтор запрещён.
- Все попытки связаны с исходным `requestId`; `operationId` обеспечивает отсутствие повторного списания/операции.
- `ActualUsage` включает input/output/cache read/cache write tokens и units.
- Цены не зашиваются в клиент; usage сверяется по request ID и актуальным тарифам/логам.
- Для MVP 1.0 используется OpenAI-compatible Chat Completions: `https://clodex.xyz/v1/chat/completions`. `AIProviderAdapter` остаётся протоколонезависимым для возможного Responses API: `https://clodex.xyz/v1/responses`.

## Приложение: классификация CSV от 2026-12-23

По предоставленному и сверяемому в рамках проекта прайс-листу указаны 16 моделей с input price 0.0 RUB: 15 текстовых моделей (`token`, `openai`, input/output 0.0) и одна image-generation модель (`per_request`). У четырёх текстовых моделей cache price пустой/NaN; это unknown, не zero. Прайс-лист является снимком на указанную дату, а не гарантией текущей доступности/цены.


## 11. Session Authentication & Lifecycle (AUD-06)

### 11.1. Session ownership and trust boundary
A server-validated session is the sole source of the authenticated `userId`. For every create/read/update/stop operation involving user-owned data, the API derives `userId` from the validated session; a client-supplied `userId` in a request body, query, or other untrusted input is never authoritative. The server maintains the binding `sessionId -> userId`. Ownership checks are performed before exposing or mutating an entity. Invalid or expired authentication returns HTTP 401 with the standard `APIError`; an authenticated session attempting to access another user's entity returns HTTP 403 with `APIError`.

Session timestamps, including creation, last activity, idle expiry, and absolute expiry, use validated UTC ISO 8601 strings ending in `Z`, consistent with AUD-01.

### 11.2. Lifetime and renewal
- Idle timeout: 30 minutes.
- Absolute lifetime: 7 days from session creation; activity never extends this absolute deadline.
- Sliding expiration is enabled: a successfully authenticated HTTP request may advance the idle-expiry timestamp, bounded by the absolute expiry.
- SSE heartbeat comment frames are transport keepalives only. They are not authenticated application requests and never renew a session.
- Opening an SSE request is authenticated at the API boundary. The session's absolute and idle deadlines remain enforceable while the stream is active; expiry during an active stream is handled under 11.4.
- Expired sessions are rejected for all new requests with HTTP 401 and are treated as revoked for active-stream cancellation.

### 11.3. Browser transport and request protection
The browser client transports the opaque session credential in a cookie configured with `HttpOnly`, `Secure`, and `SameSite=Lax`. State-changing cookie-authenticated requests require CSRF protection and same-origin/Origin validation. Authentication and Origin/CSRF validation occur before any SSE response is started. A failed authentication check returns HTTP 401; a failed Origin/CSRF check returns HTTP 403, both using the standard HTTP `APIError` envelope and never an SSE event.

A future native client may use a separately specified Bearer transport, but it must resolve through the same server-side session validation and ownership rules. Bearer transport is not part of the browser cookie contract and does not change entity ownership semantics.

### 11.4. Revocation/expiry and active SSE
Session revocation or expiry signals cancellation to each active stream associated with that session through the same internal cancellation mechanism used by User Stop and `ActiveStreamRuntime.abortController`. If the stream is still in `running`, cancellation wins the transition to `aborted`; while the client connection remains open, the server emits exactly one terminal SSE `error` with public code `STREAM_ABORTED`, emits no further `delta` or `done`, and closes the stream. If the client connection is already closed, the server performs cancellation and cleanup without writing to the socket.

The `completing` state is a commit boundary. If the stream has already transitioned from `running` to `completing`, revocation/expiry must not roll it back to `aborted` or discard an answer whose persistence is in progress. The operation proceeds to `completed` after successful persistence or `failed` if persistence/completion fails, according to the existing ActiveStreamStatus rules. The terminal SSE outcome follows that winning completion result, provided the connection remains open. All cancellation and terminal-event paths remain idempotent; completed, aborted, and failed streams are not transitioned again.

A new `POST /api/chat/stop` request is authenticated independently. If its session is revoked or expired, it returns HTTP 401 with `APIError`; it does not bypass authentication. Any cancellation signal already issued internally remains safe and idempotent.
