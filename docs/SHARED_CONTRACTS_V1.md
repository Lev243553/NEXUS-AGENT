# NEXUS AI PRO v1.0 — Shared TypeScript Contracts

**Статус:** нормативные shared TypeScript contracts, синхронизированные с Foundation Contract v1.0.  
**Назначение:** нормативная схема общих контрактов для последующей реализации.  
**Границы:** документ не означает, что контракты реализованы или проверены компилятором. Он не меняет исходники Sprint 1B Revision 2.3, не открывает Sprint 1C и не активирует функции будущих релизов.

## 1. Нормативные правила типов

- Все NEXUS-owned идентификаторы представлены строками канонического UUIDv7 в lowercase; генерация выполняется сервером, формат проверяется на API/repository boundaries. Внешние provider IDs остаются opaque server-only strings и не обязаны быть UUIDv7.
- Внутренние и persisted timestamps нормализуются к UTC ISO 8601 с суффиксом `Z`. Парсер требует явную timezone (`Z` или числовое смещение), нормализует значение в UTC и отвергает строки без timezone/локальное время.
- Все поля интерфейсов ниже обязательны, если явно не помечены `?`. Отсутствующее значение не подменяется пустой строкой или нулём.
- `BaseEntity` предназначен только для изменяемых сущностей. Неизменяемые записи не должны получать искусственный `updatedAt`.
- Схемы описывают доменные данные. Runtime-объекты, секреты провайдера и инфраструктурные объекты не сериализуются в публичный API.

```ts
export type ISODateString = string;
export type EntityId = string; // canonical lowercase UUIDv7 at runtime
export type UserId = EntityId;
export type RequestId = EntityId;
export type MessageId = EntityId;
export type ConversationId = EntityId;
export type PublicModelId = EntityId;
export type OperationId = EntityId;
export type ReservationId = EntityId;
export type SubscriptionId = EntityId;
export type ProjectId = EntityId;
export type VersionId = EntityId;

export interface BaseEntity {
  id: EntityId;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface UserOwnedEntity extends BaseEntity {
  userId: UserId;
}
```

## 2. Model Catalog: публичный DTO и внутренний каталог

Это два независимых контракта. **Запрещено** объявлять внутреннюю запись через `extends PublicModelInfo`: такое наследование связывает публичную поверхность с внутренней схемой и повышает риск утечки при расширении типов.

```ts
export type PublicModelCapability =
  | 'chat'
  | 'site-builder'
  | 'image-generation';

export type InternalModelCapability = PublicModelCapability;

export interface PublicModelInfo {
  publicId: PublicModelId;
  name: string;
  description?: string;
  capabilities: PublicModelCapability[];
}

export type BillingMode = 'token' | 'per_request';

export interface ModelCatalogEntry {
  publicId: PublicModelId;
  name: string;
  description?: string;
  capabilities: InternalModelCapability[];

  // Server-only routing and provider metadata
  providerId: string;
  providerModelId: string;
  enabled: boolean;

  // Server-only billing metadata; missing price means unknown
  billingMode: BillingMode;
  inputPricePer1M?: number;
  outputPricePer1M?: number;
  cachePricePer1M?: number;
  currency?: string;
  pricingSource?: string;
  lastSyncedAt?: ISODateString;
}
```

### 2.1 Public projection

Публичный ответ строится отдельным mapper-ом с явным allowlist. Не использовать object spread всей записи каталога.

```ts
export function toPublicModelInfo(
  entry: ModelCatalogEntry
): PublicModelInfo {
  return {
    publicId: entry.publicId,
    name: entry.name,
    ...(entry.description === undefined
      ? {}
      : { description: entry.description }),
    capabilities: [...entry.capabilities],
  };
}
```

Публичный DTO не содержит `providerId`, `providerModelId`, ключи/каналы, `enabled`, внутренние цены, валюту, `pricingSource` или `lastSyncedAt`. Поле `releaseAvailable` не включается в базовый DTO: допуск определяется серверным release allowlist и runtime-проверками, а не утверждением каталога.

### 2.2 Capability is not authorization

`capabilities` описывает заявленную способность модели. До вызова Router независимо проверяет `enabled`, фактическую доступность по активному ключу и каналу, требуемую capability, endpoint/protocol compatibility и allowlist текущего релиза. Никакой автоматической подмены модели.

## 3. Model selection and operation context

```ts
export interface ModelSelection {
  publicId: PublicModelId;
  capability: PublicModelCapability;
}

export type AuthTransport = 'cookie' | 'bearer';

export interface OperationContext {
  userId: UserId;
  requestId: RequestId;
  operationId: OperationId;
  authTransport: AuthTransport;
  sessionRef: string; // one-way derived reference; never a raw session credential
  receivedAt: ISODateString;
  startedAt: ISODateString;
}
```

Клиент передаёт `publicId` и capability. `userId`, `requestId` и `operationId` для авторизованной операции устанавливаются/проверяются сервером; переданный клиентом `userId` не считается доверенным.

## 4. Chat entities

```ts
export type MessageRole = 'user' | 'assistant' | 'system';

export interface Conversation extends UserOwnedEntity {
  title: string;
}

export interface Message extends UserOwnedEntity {
  conversationId: EntityId;
  role: MessageRole;
  content: string;
  requestId?: RequestId;
}
```

Сообщения роли `system` являются внутренними серверными инструкциями и не должны приниматься как произвольный пользовательский ввод или возвращаться клиенту в истории. Все операции с Conversation/Message проверяют принадлежность через доверенный `userId`.

## 5. Usage and billing records

```ts
export interface ActualUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  units?: number;
}

export type UsageReservationStatus =
  | 'reserved'
  | 'committed'
  | 'released';

export interface UsageReservation extends UserOwnedEntity {
  operationId: OperationId;
  requestId: RequestId;
  publicId: PublicModelId;
  status: UsageReservationStatus;
  expiresAt: ISODateString;
  actualUsage?: ActualUsage;
}

export type SubscriptionStatus =
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'expired';

export interface Subscription extends UserOwnedEntity {
  planId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: ISODateString;
  gracePeriodEndsAt?: ISODateString;
}

export type PaymentEventStatus =
  | 'received'
  | 'processed'
  | 'ignored'
  | 'failed';

export interface PaymentEvent extends BaseEntity {
  provider: string;
  providerEventId: string;
  providerOccurredAt: ISODateString;
  userId?: UserId;
  subscriptionId?: SubscriptionId;
  status: PaymentEventStatus;
}
```

Правила:
- `operationId` уникален в рамках `userId`; повтор не создаёт повторное списание.
- `UsageReservation`: только переходы `reserved -> committed` или `reserved -> released`.
- Все значения ActualUsage должны быть конечными числами `>= 0`; единицы `units` интерпретируются согласно capability/provider usage schema.
- Отсутствующее usage или цена означает неизвестное значение, не ноль.
- PaymentEvent deduplication key: `(provider, providerEventId)`. `providerOccurredAt` нужен для обработки событий не по порядку.
- Канонические статусы Subscription остаются `active | past_due | canceled | expired`. Grace period выражается датой `gracePeriodEndsAt`, а не новым статусом, чтобы не расходиться с текущей спецификацией.

В MVP 1.0 `UsageReservation` используется только как минимальная идемпотентная запись логической операции и фактического usage; это не денежная резервация и не финансовый ledger. Paid usage settlement, тарифные списания, subscriptions, payments и webhook processing относятся к релизу 1.2. Наличие типов само по себе не активирует функции будущих релизов.

## 6. Site Builder entities (release 1.1)

```ts
export interface SiteProject extends UserOwnedEntity {
  title: string;
  activeVersionId?: EntityId;
  versionCount: number;
}

export interface SiteVersion {
  id: EntityId;
  projectId: ProjectId;
  userId: UserId;
  version: number;
  html: string;
  createdAt: ISODateString;
}
```

`SiteVersion` неизменяема, не наследует `BaseEntity`, не имеет `updatedAt`. Rollback создаёт новую версию. Уникальность пары `(projectId, version)`; лимит и атомарность создания определены в Technical Specification. Эти сущности не активируют Site Builder в MVP 1.0.

## 7. Stream state: persisted metadata vs runtime

```ts
export type ActiveStreamStatus =
  | 'running'
  | 'completing'
  | 'completed'
  | 'aborted'
  | 'failed';

export interface ActiveStream extends UserOwnedEntity {
  conversationId: EntityId;
  requestId: RequestId;
  messageId: EntityId;
  publicId: PublicModelId;
  status: ActiveStreamStatus;
  lastSequence: number;
  errorCode?: string;
}

/** Server-process memory only. Never serialize or return to clients. */
export interface ActiveStreamRuntime {
  requestId: RequestId;
  userId: UserId;
  messageId: EntityId;
  status: ActiveStreamStatus;
  abortController: AbortController;
}
```

`ActiveStream` — сериализуемая метаинформация, если она нужна для хранения/диагностики. `ActiveStreamRuntime` — отдельный in-memory объект процесса; `AbortController` никогда не входит в API DTO или persistent JSON. Если persisted stream records не требуются реализации, их хранение не является обязательным условием MVP.

## 8. API errors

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

Публичные `message/details` должны быть безопасными и не содержать stack trace, provider credentials, внутренние provider IDs или сырые upstream payloads. Ошибки после SSE start используют согласованный terminal SSE envelope из отдельного контракта событий; этот документ не подменяет AUD-04.

## 9. Contract closure checklist

- [x] PublicModelInfo имеет точный публичный allowlist.
- [x] Внутренний ModelCatalogEntry независим от PublicModelInfo.
- [x] Capability отделена от runtime authorization и release allowlist.
- [x] SiteVersion неизменяема и без updatedAt.
- [x] ActiveStreamRuntime отделён от сериализуемых данных.
- [x] PaymentEvent deduplication key включает provider.
- [x] Subscription enum согласован с текущей спецификацией; grace period хранится отдельной датой.
- [ ] Реальные runtime schemas/validators и compile-time tests — отдельная реализационная работа, не выполненная этим документом.
- [ ] Sprint 1B семь npm-проверок — не запускались и не подтверждены этим документом.

## 10. Связанные документы и ограничения

Этот файл дополняет `TECHNICAL_SPECIFICATION_V1.md`, `IMPLEMENTATION_READINESS_CHECKLIST_V1.md`, `DECISIONS.md` и `AUDIT_V1.md`. После принятия его положения следует синхронно отразить в основной спецификации/решениях отдельным документационным изменением.

Никакие исходники Sprint 1B Revision 2.3 не изменялись. Sprint 1C остаётся закрытым. Ветка `main` не затрагивается. Никакие тесты, сборки или npm-команды не запускались в рамках этого документа.


## 11. Foundation Runtime Config and validation

The single typed `RuntimeConfig` shape, defaults, cross-field validation and startup-fail behavior are normative in `FOUNDATION_CONTRACT_V1.md` section 9. Modules must consume the shared parsed config rather than define duplicate local constants. `interChunkIdleTimeoutMs` has no approved default and must be explicitly supplied as a positive deployment value before stream runtime starts.

## 12. Identifier and ownership validation

All NEXUS-owned IDs use canonical lowercase UUIDv7 wire format. Runtime validators are required even when TypeScript aliases/brands are used. Ownership is checked by matching the entity's `userId` to the authenticated server-session `userId`; client-supplied `userId` or `ownerId` never establishes authority. Full field-level validation rules are listed in `FOUNDATION_CONTRACT_V1.md` section 10.
