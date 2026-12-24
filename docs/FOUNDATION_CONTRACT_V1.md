# NEXUS AI PRO v1.0 — Foundation Contract

**Статус:** согласованный нормативный документационный контракт Этапа 1 (Foundation).  
**Область:** общие идентификаторы и даты, базовые контракты и ошибки, модельный каталог, Free-доступ и учёт операций, Runtime Config, матрица валидации.  
**Важно:** документ определяет требования для последующей реализации. Он не означает, что исходный код написан, собран или проверен.

## 1. Границы и приоритет

1. Контракт применяется к MVP 1.0 и уточняет `TECHNICAL_SPECIFICATION_V1.md` и `SHARED_CONTRACTS_V1.md`.
2. Уже принятые правила AUD-01–AUD-07, SSE, retry/idempotency и JSON Storage сохраняют силу. Этот документ не ослабляет их.
3. `PublicModelInfo` и `ModelCatalogEntry` остаются независимыми контрактами. Публичный DTO создаётся только через `toPublicModelInfo()` с явным allowlist.
4. Site Builder сущности и ограничения относятся к 1.1; подписки, платежи, webhooks и финансовый billing ledger — к 1.2; Android — к 2.0.
5. MVP 1.0 включает базовую проверку Free-доступа и минимальный идемпотентный учёт логических операций/фактического usage. Этот учёт не является платёжным или финансовым биллингом 1.2.
6. Документационные статусы не являются доказательством реализации или прохождения тестов.

## 2. Идентификаторы

### 2.1. Единый wire format

Все NEXUS-owned идентификаторы передаются и хранятся как строки канонического UUIDv7 в нижнем регистре:

`xxxxxxxx-xxxx-7xxx-yxxx-xxxxxxxxxxxx`, где `y` — один из символов `8`, `9`, `a`, `b`.

Нормативная проверка формата:

```regex
^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$
```

- Генерация выполняется сервером криптографически стойким UUIDv7 генератором.
- Проверка формата обязательна на внешних API-границах и при чтении/записи repository.
- Невалидный формат отклоняется как `VALIDATION_ERROR`; невалидные persisted данные приводят к `STORAGE_ERROR`.
- Клиентский ID не подтверждает ownership, entitlement или право доступа.
- Идентификаторы сохраняются при обновлении/синхронизации сущности; повторная синхронизация каталога не генерирует новый `publicId` для уже известной модели.
- Provider IDs, provider model IDs, provider event IDs и иные внешние идентификаторы не являются NEXUS EntityId. Они хранятся как непрозрачные server-only строки и валидируются по отдельным правилам адаптера.
- ID не являются credentials и не должны использоваться как секреты авторизации.

### 2.2. Типовые алиасы

```ts
export type EntityId = string;
export type UserId = EntityId;
export type RequestId = EntityId;
export type MessageId = EntityId;
export type ConversationId = EntityId;
export type PublicModelId = EntityId;
export type OperationId = EntityId;
export type ReservationId = EntityId;
export type ProjectId = EntityId;
export type VersionId = EntityId;
export type SubscriptionId = EntityId;
```

Специализированные типы сохраняют общий UUIDv7 wire format. Внутри TypeScript допускаются branded aliases для предотвращения случайной передачи ID одного домена вместо другого; runtime-валидация всё равно обязательна.

## 3. Даты и время

- Внутренний и persisted формат — UTC ISO 8601 с суффиксом `Z`.
- Парсер принимает только корректную ISO 8601 дату-время с явной временной зоной: `Z` либо явное числовое смещение. Строки без timezone, локальные даты и локальное системное смещение запрещены.
- Значения с явным числовым смещением сразу нормализуются в UTC; после нормализации они не сохраняются с исходным смещением.
- Сериализатор всегда выдаёт канонический UTC формат с миллисекундами: `YYYY-MM-DDTHH:mm:ss.sssZ`.
- Проверяется не только regex, но и реальность календарной даты/времени; невозможные даты и неподдерживаемые значения отклоняются.
- Нельзя неявно интерпретировать строку без timezone как локальное время устройства или сервера.
- Сравнение сроков, timeout и TTL выполняется по абсолютному времени, а не по локальным строковым представлениям.

## 4. Базовые сущности и ownership

```ts
export type ISODateString = string;

export interface BaseEntity {
  id: EntityId;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface UserOwnedEntity extends BaseEntity {
  userId: UserId;
}
```

- Все изменяемые сущности, использующие `BaseEntity`, обязаны иметь валидные `id`, `createdAt` и `updatedAt`; `updatedAt >= createdAt`.
- Неизменяемые сущности не получают искусственный `updatedAt`. В частности, `SiteVersion` остаётся отдельной неизменяемой сущностью релиза 1.1 и не наследует `BaseEntity`.
- `userId` — каноническое поле владельца для `UserOwnedEntity`. Если в отдельном внешнем контракте встречается термин `ownerId`, он не становится альтернативным источником доверия.
- Ownership определяется только сравнением `entity.userId` с `userId` из проверенной серверной сессии. Клиентский `userId`/`ownerId` игнорируется как источник полномочий.
- Проверка ownership выполняется до чтения или изменения защищённого содержимого/состояния. Неаутентифицированный доступ возвращает 401; аутентифицированный доступ к чужой сущности — 403 без раскрытия её содержимого.

## 5. OperationContext

```ts
export type AuthTransport = 'cookie' | 'bearer';

export interface OperationContext {
  userId: UserId;
  requestId: RequestId;
  operationId: OperationId;
  authTransport: AuthTransport;
  sessionRef: string;
  receivedAt: ISODateString;
  startedAt: ISODateString;
}
```

- `userId` берётся только из проверенной серверной сессии.
- `requestId` и `operationId` создаются/контролируются сервером; повтор одной логической операции сохраняет тот же `operationId`.
- `authTransport` фиксирует только тип транспорта. `sessionRef` — безопасная односторонняя производная ссылка для корреляции (например, keyed hash), а не raw Session ID.
- Cookie, Bearer token, CSRF token, session secret, provider key и другие credentials запрещены в OperationContext, логах и сериализуемых DTO.
- `receivedAt` и `startedAt` — нормализованные UTC timestamps.
- Контекст внутренний; он не возвращается клиенту целиком.

## 6. Каталог моделей и публичный DTO

`ModelCatalogEntry` хранит внутренние данные маршрутизации: provider mapping, ключ/каналные ссылки, enabled state, billing metadata и служебные поля. Секреты провайдера не хранятся в самом DTO открытым текстом и никогда не попадают в клиентский ответ.

`PublicModelInfo` — независимый публичный DTO с публичным ID, отображаемым названием/описанием и разрешёнными capability. Он не наследует `ModelCatalogEntry` и не содержит provider IDs, provider model IDs, credentials, channel/key metadata, enabled state, внутренних цен, валюты, pricing source или timestamps синхронизации.

Единственный способ построения публичной проекции — `toPublicModelInfo(entry)` с явным allowlist. Object spread внутренней записи запрещён. Capability не означает runtime authorization: enabled, live key/channel availability, capability, endpoint/protocol и release allowlist проверяются сервером до SSE start. Неявная подмена модели запрещена.

## 7. Free-доступ и учёт операций MVP 1.0

### 7.1. Free access gate

MVP 1.0 проверяет на сервере:
1. действующую аутентифицированную сессию и ownership;
2. доступность Free-доступа для аккаунта в текущем релизе;
3. разрешение выбранной модели и capability;
4. runtime-доступность модели/ключа/канала и release allowlist;
5. общие rate/concurrency limits AUD-07.

Клиент не может назначить себе уровень доступа, изменить quota, подменить владельца или обойти повторную проверку при повторном HTTP-запросе. Конкретные дневные/месячные Free quotas остаются TBD и не должны угадываться. Их отсутствие в конфигурации не означает фиктивного unlimited entitlement; действуют явно заданные общие ограничения и серверная политика доступа.

### 7.2. MVP operation usage record

Для MVP 1.0 допускается минимальный `UsageReservation` как идемпотентная запись логической генерации и её фактического usage. Это не финансовая резервация средств и не полноценный billing ledger 1.2.

```ts
export type UsageReservationStatus =
  | 'reserved'
  | 'committed'
  | 'released';

export interface ActualUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  units?: number;
}

export interface UsageReservation extends UserOwnedEntity {
  operationId: OperationId;
  requestId: RequestId;
  publicId: PublicModelId;
  status: UsageReservationStatus;
  expiresAt: ISODateString;
  actualUsage?: ActualUsage;
}
```

Нормативные правила:
- Уникальность логической операции — `(userId, operationId)`; повтор с тем же ключом возвращает/продолжает исходную операцию и не запускает вторую генерацию.
- Одна логическая операция имеет одну reservation; все upstream attempts сохраняют общий `requestId` и `operationId`.
- Допустимы только переходы `reserved -> committed` и `reserved -> released`; переходы и запись `ActualUsage` идемпотентны.
- `committed` фиксирует завершённую операцию и доступные достоверные данные usage. `released` допускается, когда достоверно установлено, что операция не была обработана провайдером и usage не возник.
- Неоднозначный исход после передачи запроса провайдеру нельзя автоматически считать неиспользованным: reservation остаётся доступной для безопасной сверки/reconciliation; один TTL сам по себе не доказывает отсутствие provider processing.
- Все usage значения конечные и неотрицательные; token counts — целые числа. Отсутствующее usage означает unknown, не ноль.
- MVP usage record не рассчитывает денежную стоимость, не списывает деньги/баланс и не активирует subscriptions, payments, webhooks или финансовый billing ledger.
- Полноценные paid usage settlement, тарифные списания, subscription/payment state и webhook processing остаются в релизе 1.2.

## 8. APIError

```ts
export type APIErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'GENERATION_ALREADY_RUNNING'
  | 'VERSION_LIMIT_REACHED'
  | 'RATE_LIMITED'
  | 'STORAGE_ERROR'
  | 'INTERNAL_SERVER_ERROR';

export type APIErrorStatus = 400 | 401 | 403 | 404 | 409 | 429 | 500;

export interface APIError {
  status: APIErrorStatus;
  code: APIErrorCode;
  message: string;
  requestId: RequestId;
  details?: Record<string, string | number | boolean | string[]>;
}
```

| Code | HTTP | Правило |
|---|---:|---|
| `VALIDATION_ERROR` | 400 | Некорректное поле/формат/конфигурационный ввод запроса |
| `UNAUTHORIZED` | 401 | Нет действующей аутентификации или сессия истекла |
| `FORBIDDEN` | 403 | Аутентификация есть, но действие/ownership не разрешены |
| `NOT_FOUND` | 404 | Ресурс не найден, когда раскрытие факта безопасно |
| `CONFLICT` | 409 | Конфликт состояния/идемпотентности |
| `GENERATION_ALREADY_RUNNING` | 409 | Уже выполняется генерация Site Builder (релиз 1.1) |
| `VERSION_LIMIT_REACHED` | 409 | Достигнут лимит версий Site Builder (релиз 1.1) |
| `RATE_LIMITED` | 429 | Превышен применимый rate limit; `Retry-After` добавляется где применимо |
| `STORAGE_ERROR` | 500 | Ошибка чтения/валидации/сохранения storage до SSE start |
| `INTERNAL_SERVER_ERROR` | 500 | Непредвиденная внутренняя ошибка |

После SSE start HTTP APIError уже не отправляется: используется согласованный AUD-04 terminal SSE error envelope. Для storage failure после start применяется terminal SSE `STORAGE_ERROR`. Публичные `message/details` формируются allowlist-ом и не содержат stack trace, raw upstream payload, secrets, credentials, provider IDs или внутренние пути. Произвольные внутренние объекты в `details` запрещены.

## 9. Единый Runtime Config

Все runtime параметры MVP 1.0 собираются в одном типизированном объекте; модули не объявляют независимые дублирующие константы.

```ts
export interface RuntimeConfig {
  timeouts: {
    connectTimeoutMs: number;
    responseTimeoutMs: number;
    streamDeadlineMs: number;
    interChunkIdleTimeoutMs: number;
  };
  retry: {
    maxRetriesBeforeStart: number;
    retryBaseDelayMs: number;
  };
  streams: {
    maxActiveStreamsPerUser: number;
    maxActiveStreamsPerSession: number;
    generationRequestsPerMinute: number;
    realStopCancellationsPerMinute: number;
    rateLimitWindowMs: number;
  };
  sessions: {
    idleTimeoutMs: number;
    absoluteLifetimeMs: number;
  };
  free: {
    accessEnabled: boolean;
    dailyRequestLimit?: number;
    monthlyRequestLimit?: number;
  };
}
```

### 9.1. Нормативные defaults

| Поле | Default | Примечание |
|---|---:|---|
| `timeouts.connectTimeoutMs` | 5000 | Установка upstream-соединения |
| `timeouts.responseTimeoutMs` | 30000 | Ожидание первого upstream byte/event (TTFB), не межчанковый timeout |
| `timeouts.streamDeadlineMs` | 180000 | Общий deadline логической генерации с допустимыми retry/backoff |
| `timeouts.interChunkIdleTimeoutMs` | TBD | Обязательное положительное значение deployment config до запуска stream runtime |
| `retry.maxRetriesBeforeStart` | 2 | Повторы после первой попытки, максимум 3 upstream attempts |
| `retry.retryBaseDelayMs` | 250 | Exponential backoff + jitter |
| `streams.maxActiveStreamsPerUser` | 2 | AUD-07 |
| `streams.maxActiveStreamsPerSession` | 1 | AUD-07 |
| `streams.generationRequestsPerMinute` | 10 | AUD-07 |
| `streams.realStopCancellationsPerMinute` | 10 | Anti-abuse threshold; необходимая отмена владельцем не блокируется только из-за threshold |
| `streams.rateLimitWindowMs` | 60000 | Одно минутное окно |
| `sessions.idleTimeoutMs` | 1800000 | 30 минут, sliding renewal по AUD-06 |
| `sessions.absoluteLifetimeMs` | 604800000 | 7 дней, жёсткий предел по AUD-06 |
| `free.accessEnabled` | true | Переключатель Free-доступа MVP; не означает отсутствие общих лимитов |
| `free.dailyRequestLimit` | TBD / unset | Не вводить неподтверждённое число |
| `free.monthlyRequestLimit` | TBD / unset | Не вводить неподтверждённое число |

### 9.2. Validation and startup

- Все обязательные timeout/rate/concurrency numeric parameters — конечные положительные safe integers; дробные значения, `NaN`, бесконечность, ноль и отрицательные числа запрещены.
- `maxRetriesBeforeStart` — отдельное исключение: целое число в диапазоне 0..2.
- Все stream/session/rate limits — положительные целые числа.
- `rateLimitWindowMs` должен быть равен 60000 для утверждённых per-minute limits.
- `connectTimeoutMs`, `responseTimeoutMs`, `interChunkIdleTimeoutMs` и `retryBaseDelayMs` не должны превышать `streamDeadlineMs`.
- `sessions.idleTimeoutMs <= sessions.absoluteLifetimeMs).
- `maxActiveStreamsPerSession <= maxActiveStreamsPerUser).
- Неопределённый `interChunkIdleTimeoutMs` не заменяется нулём или выдуманным default: deployment обязан задать валидное значение до запуска stream runtime.
- Если конфигурация отсутствует или нарушает типы/диапазоны/межполевые ограничения, приложение завершается с безопасной диагностикой конфигурации до приёма пользовательских запросов. Частично валидная конфигурация не запускается.
- Неизвестные operational limits остаются TBD; конфигурация не должна маскировать их произвольными значениями.

## 10. Матрица валидации Foundation

| Объект/поле | Обязательная проверка |
|---|---|
| Все NEXUS IDs | Канонический UUIDv7, lowercase, корректные version/variant bits |
| External provider IDs | Непустая opaque string; отдельные ограничения adapter, не UUIDv7 |
| ISODateString | Корректная дата, явная timezone; нормализация и хранение UTC с `Z` |
| BaseEntity.id | Валидный EntityId, уникальность в пределах storage scope |
| BaseEntity.createdAt / updatedAt | Валидные UTC timestamps; `updatedAt >= createdAt` |
| UserOwnedEntity.userId | Валидный UserId и обязательное совпадение с trusted session userId |
| OperationContext | Валидные IDs/timestamps; transport enum; sessionRef безопасный derived reference; credentials отсутствуют |
| PublicModelInfo | Валидный publicId; непустые name; capability enum без дублей; только allowlisted поля |
| ModelCatalogEntry | Валидные внутренние IDs/строки; boolean enabled; capability enum; конечные неотрицательные цены; корректные currency/timestamps при наличии |
| UsageReservation | Уникальность `(userId, operationId)`; допустимый статус/переход; expiresAt валиден; ownership проверен |
| ActualUsage | Все заданные значения конечные и >= 0; token counts — целые; неизвестное значение не подменяется нулём |
| APIError | Code/status соответствуют таблице; requestId валиден; message безопасно; details только allowlisted primitive values |
| RuntimeConfig | Типы, положительные safe integers, диапазоны, межполевые ограничения и обязательные deployment values проверены до старта |

## 11. Проверка и статус

- Этот контракт является документационным основанием для последующей реализации Foundation.
- TypeScript compilation, runtime schema tests, unit/integration/e2e tests, npm checks и нагрузочные тесты здесь не запускались и не считаются пройденными.
- Sprint 1B Revision 2.3 остаётся замороженным; Sprint 1C остаётся закрытым; `main` не изменяется.
- MVP 1.0 implementation остаётся не начатой до отдельного решения о начале реализации.
