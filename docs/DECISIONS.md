# NEXUS AI PRO — Architecture Decisions

## Accepted decisions

1. **Modular monolith:** one API application with separated domain modules and provider adapters; microservices are not required for MVP.
2. **Public/internal model separation:** clients use NEXUS publicId; providerId/providerModelId and secrets remain server-side.
3. **Runtime model gate:** enabled, live key/channel availability, capability, endpoint/protocol and release allowlist are checked before SSE start.
4. **No silent fallback:** unavailable selected model returns explicit error.
5. **SSE completion integrity:** delta sequence begins at 1; done only after successful persistence; upstream EOF without valid terminal marker is incomplete.
6. **Retry boundary:** bounded exponential backoff for classified transient errors only before client start. No transparent retry after start/delta.
7. **Stop race:** ActiveStreamStatus transition is atomic; completion and abort have one winner.
8. **SiteVersion:** immutable, no updatedAt, independent from mutable BaseEntity; rollback creates a new version.
9. **JSON storage:** one API process and one data directory with process-local locking; no multiple API instances against same JSON data.
10. **Billing idempotency:** UsageReservation transitions only reserved→committed/released; operationId unique per user; PaymentEvent deduplicated and ordered safely.
11. **CLODEx MVP adapter:** OpenAI-compatible Chat Completions initially; adapter interface remains protocol-neutral for future Responses API.
12. **Free model classification:** token/openai models are chat candidates only after live validation; image-generation uses a separate adapter and release.
13. **No fabricated pricing:** missing price is unknown; zero-cost snapshot does not promise availability or unlimited use.
14. **Release boundaries:** Site Builder 1.1, Pro/Billing 1.2, Android 2.0; definitions in the spec do not activate future features.
15. **Verification discipline:** frozen Sprint 1B stays untouched; seven npm checks remain unverified until real output; Sprint 1C stays closed pending checks and separate authorization.

## CLODEx reference endpoints

- Models: https://clodex.xyz/v1/models
- Chat Completions: https://clodex.xyz/v1/chat/completions
- Responses API (future): https://clodex.xyz/v1/responses
- Documentation: https://clodex.xyz/docs

Provider keys must be stored server-side and must never be committed.


16. **Normative shared contracts:** `PublicModelInfo` и `ModelCatalogEntry` независимы; публичный DTO строится явным allowlist mapper `toPublicModelInfo`. Capabilities не заменяют runtime authorization. `SiteVersion` immutable; `ActiveStreamRuntime` server-memory only; PaymentEvent deduplication key is `(provider, providerEventId)); UTC timestamps are validated as ISO 8601 with trailing Z.
17. **NEXUS SSE contract:** successful stream order is one `start`, zero or more contiguous `delta` events, then exactly one terminal `done` or `error`. `done` requires valid upstream completion and successful message persistence. Before `start`, failures are HTTP APIError; after `start`, failures use one terminal SSE error if the connection remains open. Heartbeats, if used, are SSE comments, not application events.
18. **Subscription grace period:** canonical statuses remain `active | past_due | canceled | expired`; grace period is represented by optional `gracePeriodEndsAt`, not a separate status.
