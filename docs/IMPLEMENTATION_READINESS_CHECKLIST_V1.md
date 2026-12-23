# NEXUS AI PRO — Implementation Readiness Checklist v1.0

**Статус:** архитектурно согласован. **Реализация MVP 1.0 не объявлена начатой.**

## 1. Полнота спецификации

- [ ] Раздел 01: назначение, архитектурные слои, релизы 1.0/1.1/1.2/2.0.
- [ ] Раздел 02: словарь идентификаторов, UTC ISO 8601, все общие контракты.
- [ ] Разделы 03 и 10: Model Router, каталог, CLODEx, SSE, Stop, disconnect, upstream terminal validation, три timeout, retry boundary.
- [ ] Раздел 04: iframe sandbox, CSP modes, HTML validation, atomic immutable SiteVersion, version cap, concurrency, export warning.
- [ ] Разделы 05–07: StorageRepository, ownership, reservations, actual usage, subscription/payment state machines, webhook idempotency, security, error matrix, JSON single-process constraint.
- [ ] Разделы 08–09: measurable acceptance criteria and migration plan.

## 2. Dependency map

```mermaid
flowchart TD
  UI[Client UI] --> API[NEXUS API and Auth]
  API --> ENT[Entitlement and Quota]
  API --> ROUTER[Model Router and ActiveStream Registry]
  ROUTER --> CATALOG[Public and Internal Model Catalog]
  ROUTER --> ADAPTER[AIProviderAdapter]
  ADAPTER --> CLODEX[CLODEx Chat Completions]
  API --> STORE[StorageRepository]
  ENT --> STORE
  ROUTER --> STORE
  SB[Site Builder 1.1] -. later .-> STORE
  SB -. later .-> ROUTER
  BILL[Billing 1.2] -. later .-> ENT
  BILL -. later .-> STORE
```

## 3. Mandatory implementation rules

- PublicModelInfo exposes only public NEXUS fields. No provider IDs, provider secrets or internal pricing.
- capabilities indicates potential capability, not runtime availability or release permission.
- SiteVersion is immutable, has no updatedAt and does not directly extend mutable BaseEntity.
- Before SSE start/provider call, Router validates enabled, live availability for key/channel, capability, endpoint/protocol compatibility and release allowlist.
- No silent model substitution.
- Provider stream and NEXUS client stream are independent.
- Upstream EOF without valid terminal event is incomplete; no done.
- Retry is bounded and limited to classified transient errors before client start only.
- After start or any delta, no transparent generation retry. Send one terminal error if socket open; user must initiate a new request.
- User Stop and Client Disconnect are distinct.
- JSON storage is one API process and one data directory, with KeyedMutex; no concurrent API instances on shared JSON storage.

## 4. MVP 1.0 implementation order

1. **Sprint 1B gate:** obtain real output of all seven npm checks on unchanged Sprint 1B Revision 2.3 files. Do not edit frozen files.
2. **Shared contracts/catalog:** PublicModelInfo, ModelCatalogEntry, conversation/message, stream/runtime and APIError contracts; sync authorized CLODEx /v1/models; filter by key/channel/capability/endpoint/release. Free token/openai models are candidates; image-generation excluded from chat pipeline.
3. **StorageRepository:** users, conversations, messages, ownership checks and process-local KeyedMutex in one API process/data directory.
4. **Router/provider adapter:** protocol-neutral AIProviderAdapter; CLODEx Chat Completions adapter; connect/response/deadline timeouts; terminal/finish_reason validation; bounded transient retry before SSE start only.
5. **SSE/Stop/disconnect:** start, delta sequence from 1, done only after persistence, one terminal error; ActiveStreamRuntime registry and atomic transitions; ownership validation for Stop; cleanup on every terminal path.

This order is a planning checklist, not permission to open a closed sprint or claim implementation has begun.

## 5. MVP 1.0 acceptance

- Public API exposes only PublicModelInfo.
- Disabled/unavailable/wrong-capability/wrong-endpoint/wrong-protocol/out-of-release model rejected before start.
- No silent model fallback.
- delta sequence strictly increases from 1.
- done only after successful message persistence.
- Upstream EOF without valid terminal marker never produces done.
- Retry only before start; no transparent retry after start/delta.
- Stop is owner-checked and idempotent; Stop/completion race has one winner.
- Client Disconnect aborts upstream and never writes to closed socket.
- No secrets/providerModelId in public responses or errors.
- Ownership enforced for every user-owned record.

## 6. Release separation

| Scope | MVP 1.0 | Later |
|---|---|---|
| Chat | Chat Completions, SSE, Stop, history | Responses API adapter |
| Models | Dynamic verified chat catalog; text free candidates | Image generation adapter |
| Site Builder | Spec/types only, disabled | 1.1 |
| Billing | Basic server-side access/limits | 1.2 subscriptions, usage reservations, webhooks |
| Storage | JSON single process | PostgreSQL migration |
| Platform | Web | Android 2.0 |

## 7. Pre-implementation gate

- [ ] All seven Sprint 1B checks have actual captured output.
- [ ] Results reviewed against unchanged Revision 2.3.
- [ ] Any next sprint is separately authorized.
- [ ] Sprint 1C remains closed until both conditions above are met.
- [ ] No implementation status is claimed without actual code and verification.
