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


23. **AUD-07 cookie, Origin and Bearer security:** browser cookie authentication uses HttpOnly, SameSite=Lax, and Secure in production; state-changing cookie-authenticated requests require exact Origin allowlist validation and CSRF protection before mutation or SSE start. Native Bearer transport uses the same server-side session validation and ownership rules; CSRF is not applied to Bearer requests. Session credentials are never placed in URLs, API responses, or logs.

24. **AUD-07 brute-force protection and session rotation:** configurable login/session-creation and failed-authentication rate limits account for source IP and account identity as separate dimensions. Public errors do not reveal account existence. Session IDs rotate on re-authentication and privilege changes, with atomic invalidation of the old credential. Permanent account lockout is not the sole defense. Security audit events are structured and must not contain credentials or user content.

25. **AUD-07 stream limits and Stop idempotency:** initial configurable limits are 2 active streams per user, 1 per session, 10 generation requests per minute, and a 10-per-minute abuse-control threshold for real Stop cancellations. Ownership is verified before reading or acting on authoritative ActiveStreamRuntime state; cross-owner Stop returns generic HTTP 403 without stream details. An owner repeating Stop for an already aborted/completed/failed/completing stream receives HTTP 200 with safe current status, no runtime mutation or extra SSE event, and no consumption of the real-cancellation allowance. Necessary cancellation of an owned active stream must not be blocked solely by the threshold. Slot reservation/release and real-cancellation accounting are atomic within one process.

26. **AUD-07 session lifecycle, audit retention and MVP scope:** opening SSE renews the session idle timeout as an authenticated HTTP request under AUD-06, while an open stream and heartbeat comments do not renew it. Logout immediately invalidates the session and signals active-stream cancellation without rolling back completing or re-transitioning terminal streams; compromised-session response may revoke all user sessions. Security audit logs contain only structured, minimized metadata and safe derived identifiers, never cookies, raw Session IDs, CSRF/Bearer credentials, passwords, provider secrets, or prompts; retention, size limits, and rotation are required. With JSON Storage and in-memory ActiveStreamRuntime, rate limits and active-stream accounting are single-process only; multi-instance support requires shared storage and atomic coordination.

27. **AUD-05 retry safety and idempotency:** at most two retries after the initial attempt (three upstream attempts total), only before client SSE `start`, within the shared operation deadline. Retry before provider request transmission is allowed for classified transient connection failures. After transmission, retry is allowed only when non-processing is positively established or the provider's idempotency-key contract makes the repeated operation safe; ambiguous 502/503/504, response timeout, or disconnect after transmission are not proof of non-processing and are not retried by default. Client retries revalidate session, ownership, entitlement, model/release authorization, and limits. A stable `requestId` identifies attempts of one logical generation; `(userId, operationId)` is unique, and UsageReservation transitions plus ActualUsage recording are idempotent.

28. **JSON Storage durability (MVP single-process):** each JSON file is written to a same-directory temporary file, validated, fsynced where supported, then atomically renamed over the target; directory sync is attempted where supported. Orphan temporary files are cleaned during startup recovery only. Corrupt JSON fails closed with STORAGE_ERROR and is never silently replaced by an empty object. Single-file rename is not a multi-file transaction. KeyedMutex and recovery guarantees are process-local; multiple API processes sharing one JSON data directory are unsupported.

29. **MVP 1.0 runtime configuration defaults:** `connectTimeoutMs=5000`, `responseTimeoutMs=30000` for waiting for the first upstream byte/event (TTFB), `streamDeadlineMs=180000`, `maxRetriesBeforeStart=2` retries after the initial attempt, and `retryBaseDelayMs=250`. Inter-chunk idle timeout is a separate setting and remains TBD; these are configurable starting defaults, not load-test results. Existing AUD-06/AUD-07 session and stream limits are unchanged.


30. **Foundation IDs and timestamps:** all NEXUS-owned identifiers use server-generated canonical lowercase UUIDv7 strings and are runtime-validated at API/repository boundaries; provider identifiers remain opaque server-only strings. Timestamp parsing requires an explicit timezone, normalizes to UTC, and serializes as ISO 8601 with trailing `Z`; local-time interpretation is forbidden.
31. **MVP Free operation accounting:** MVP 1.0 includes server-side Free access checks and a minimal idempotent `UsageReservation`/`ActualUsage` record keyed by `(userId, operationId)`. It records logical operation state and factual usage only; it is not monetary reservation, paid settlement, subscription, payment, webhook, or the full 1.2 billing ledger. Unknown usage is not zero; ambiguous provider outcomes are reconciled, not blindly released or retried.
32. **Foundation Runtime Config:** one typed RuntimeConfig owns timeout, retry, stream/rate and session settings. Approved defaults are connect 5000 ms, first-byte response 30000 ms, stream deadline 180000 ms, max two retries before client start, retry base 250 ms, stream limits 2/user and 1/session, 10 generation/minute, 10 real Stop cancellations/minute, idle session 30 minutes and absolute lifetime 7 days. Inter-chunk idle timeout and Free daily/monthly quotas remain TBD; an unset required inter-chunk timeout blocks stream runtime startup.
33. **Foundation APIError and validation:** API errors use normalized status/code mapping including 401, 403, 429, validation and storage failures; public messages/details are allowlisted and contain no secrets or raw upstream internals. Runtime config and domain fields are validated before use; invalid mandatory configuration fails startup before accepting requests.


34. **Session Service v1 contract:** session credentials are cryptographically random, returned once over the configured transport, and stored only as a cryptographic hash. Internal `sessionId` and `tokenHash` are never returned in API payloads or diagnostics; `PublicSessionInfo` omits both. Cookie state-changing requests require exact Origin allowlist and CSRF validation before side effects; Bearer credentials are sent only in the Authorization header. Idle expiry is renewed by successful authenticated HTTP activity, capped by absolute expiry; SSE start renews once, while an open stream and heartbeats do not. Rotation atomically revokes the old session while creating the replacement. Logout revokes the session and idempotently signals active-stream cancellation without rolling back `completing`. Detailed contract: `docs/SESSION_SERVICE_V1.md`. This is a design decision only; no implementation or tests are claimed.
