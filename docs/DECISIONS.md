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


19. **AUD-06 session ownership:** the validated server-side session is the only authority for `userId`; client-supplied user IDs are ignored for ownership. Session timestamps use UTC ISO 8601 with trailing Z. Unauthenticated/expired requests return HTTP 401 APIError; authenticated cross-owner access returns HTTP 403 APIError.
20. **AUD-06 session lifetime:** idle timeout is 30 minutes with sliding renewal on successfully authenticated HTTP requests, bounded by a 7-day absolute lifetime. SSE heartbeat comments do not renew sessions. Session expiry is enforced for active streams as well as new requests.
21. **AUD-06 browser transport:** browser session credentials use HttpOnly, Secure, SameSite=Lax cookies. State-changing cookie-authenticated requests require CSRF protection and Origin validation before SSE start. Future native Bearer transport is separately specified and must use the same server-side session and ownership rules.
22. **AUD-06 active-stream revocation:** revocation/expiry uses the ActiveStreamRuntime cancellation mechanism. If cancellation wins while status is running, the open SSE receives exactly one terminal STREAM_ABORTED error and no later delta/done. If status is already completing, the persistence/completion winner is preserved and the stream reaches completed or failed; no rollback to aborted. A new stop request with a revoked/expired session returns HTTP 401 APIError. Cancellation remains idempotent.
