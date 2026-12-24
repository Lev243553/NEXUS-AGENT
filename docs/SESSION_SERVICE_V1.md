# Session Service v1

Status: approved design contract for MVP 1.0.
Scope: backend session lifecycle and integration with the in-memory ActiveStreamRuntime.
This document records design decisions only. It does not claim implementation or test completion.

## 1. Security principals and credentials

- The authenticated server-side Session is the sole authority for `userId`. A client-supplied `userId` is never trusted for authentication or ownership.
- Generate session credentials using a cryptographically secure random generator with at least 256 bits of entropy.
- A session credential is distinct from the internal `sessionId`. The credential is returned once to the client over TLS; the server stores only a cryptographic hash in `sessions.json`.
- For cookie transport, return the credential only in a `Set-Cookie` response with `HttpOnly; SameSite=Lax; Secure` in production. A non-Secure cookie is allowed only in explicitly configured local development.
- For native Bearer transport, return the credential once in a TLS-protected response body. The client sends it on later requests as `Authorization: Bearer <token>`; it must not be placed in URLs, query parameters, logs, or analytics. Native clients must use platform-protected credential storage, not ordinary web local storage.
- Never return `tokenHash`, the raw credential, or the internal `sessionId` in API payloads or diagnostics. The existing AUD-06 contract explicitly forbids exposing the Session ID.
- Cookie-authenticated state-changing requests (POST, PUT, PATCH, DELETE) require exact Origin allowlist validation and CSRF protection before any side effect and before SSE start. Bearer requests do not use CSRF protection; authentication, ownership, and rate limits still apply.
- Public authentication failures use safe, neutral messages and do not disclose whether an account or session exists.

## 2. Internal and public types

```ts
type EntityId = string; // canonical lowercase UUIDv7, runtime-validated
type IsoUtcTimestamp = string; // explicit timezone, normalized to ISO 8601 UTC ending in Z
type SessionTransport = 'cookie' | 'bearer';

interface SessionRecord {
  id: EntityId;              // internal only; never returned to clients
  userId: EntityId;
  tokenHash: string;         // internal only; never returned to clients
  transport: SessionTransport;
  createdAt: IsoUtcTimestamp;
  lastActivityAt: IsoUtcTimestamp;
  expiresAt: IsoUtcTimestamp;     // absolute expiry
  idleExpiresAt: IsoUtcTimestamp;
  revokedAt?: IsoUtcTimestamp;
}

interface PublicSessionInfo {
  userId: EntityId;
  transport: SessionTransport;
  createdAt: IsoUtcTimestamp;
  lastActivityAt: IsoUtcTimestamp;
  expiresAt: IsoUtcTimestamp;
  idleExpiresAt: IsoUtcTimestamp;
  revoked: boolean;
}
```

`PublicSessionInfo` intentionally omits both internal `id` and `tokenHash`. If a future client feature requires listing or revoking a particular session, introduce a separately designed non-secret public handle; do not expose the internal Session ID by assumption.

## 3. Creation and validation

Session creation:
1. Authenticate the account and validate account status.
2. Generate a cryptographically secure credential and derive its stored hash.
3. Create a server-generated UUIDv7 internal session ID.
4. Set `createdAt` and `lastActivityAt` to the current UTC instant.
5. Set `expiresAt = createdAt + absoluteSessionLifetimeMs`.
6. Set `idleExpiresAt = min(createdAt + idleSessionTimeoutMs, expiresAt)`.
7. Persist the SessionRecord before returning the credential to the client.
8. Return the credential only through the selected transport and return no internal Session ID.

For each authenticated request:
- Resolve the presented credential to a stored hash and active SessionRecord.
- Reject with HTTP 401 if the record is missing, revoked, absolutely expired, or idle-expired. Expiry checks use `now >= expiresAt` and `now >= idleExpiresAt`.
- Reject if the associated user is not active.
- Derive `userId` from the validated SessionRecord. Never accept a client-supplied user ID as authority.
- Apply ownership checks to the requested resource after authentication. A foreign resource returns the agreed generic HTTP 403 without disclosing its existence or contents.

## 4. Idle expiry and activity

Runtime defaults:
- `idleSessionTimeoutMs = 1_800_000` (30 minutes).
- `absoluteSessionLifetimeMs = 604_800_000` (7 days).

After a successful authenticated HTTP request, update `lastActivityAt` and, when activity renewal is enabled, set:
`idleExpiresAt = min(now + idleSessionTimeoutMs, expiresAt)`.

For SSE:
- The authenticated request that successfully starts the stream may renew idle expiry exactly once.
- An open stream, SSE data chunks, and heartbeat comments do not renew idle expiry.
- Do not let a long-lived stream extend the absolute lifetime.
- Session expiry/revocation during a running stream signals the same internal cancellation path used by Stop. The existing AUD-06 completing boundary remains authoritative: cancellation must not roll back an operation already in `completing`.

The implementation must serialize concurrent session touches for the same session and must never move timestamps backwards. A failed or rejected request does not renew the session.

## 5. Rotation and logout

Rotation is required after re-authentication and privilege changes:
1. Validate the existing session and the reason for rotation.
2. Generate a new independent credential, hash, and internal Session ID.
3. In one atomic replacement of `sessions.json`, persist the new session and mark the old session revoked. Both changes must become visible together; the old credential must not remain independently usable.
4. Return the new credential only through the configured transport.
5. Signal cancellation for active streams attached to the old session.

Logout/revocation:
- Validate the current session before acting.
- Verify ownership internally (`session.userId === authenticatedUserId`). A mismatch returns generic HTTP 403.
- Mark the session revoked and persist the change before reporting logout success.
- Clear the cookie using matching cookie attributes when cookie transport is used.
- Signal cancellation to streams attached to the revoked session via `ActiveStreamRuntime.abortController`.
- Cancellation is idempotent. It does not roll back `completing` and does not transition terminal states again.
- A logout request using an already expired or revoked session returns HTTP 401 under the normal authentication rule. Internal duplicate cancellation signals remain harmless and idempotent.

## 6. Stream admission, limits, and audit

Before registering a generation stream and before SSE start, the backend validates:
- authenticated, active, non-expired session;
- cookie Origin/CSRF requirements, where applicable;
- resource ownership;
- model/release authorization;
- per-user and per-session active stream limits;
- generation request rate limit.

MVP defaults:
- maximum 2 active streams per user;
- maximum 1 active stream per session;
- 10 generation requests per minute;
- target threshold of 10 real Stop cancellations per minute.

A pre-start rejection returns HTTP APIError (429 for applicable rate/concurrency limits) and emits no SSE event. A real Stop that initiates cancellation of an owned running stream must not be blocked solely by the cancellation threshold. Repeated no-op Stop requests do not consume the real-cancellation allowance.

Security audit events are structured and minimized. They must not contain credentials, token hashes, raw Session IDs, CSRF tokens, passwords, provider secrets, prompts, or message content. Retention, rotation, size limits, and restricted access are required.

## 7. Deployment boundary

The MVP uses one API process, JSON Storage, and an in-memory ActiveStreamRuntime. Session rate limits, stream counts, and cancellation accounting are process-local. Multiple API processes sharing the same JSON data directory are unsupported. No multi-instance guarantees are implied.

## 8. Required errors

- Missing, invalid, revoked, idle-expired, or absolutely expired session: `UNAUTHORIZED` (401).
- Authenticated request for a foreign resource: generic `FORBIDDEN` (403).
- Origin/CSRF rejection: `FORBIDDEN` (403).
- Rate/concurrency rejection: `RATE_LIMITED` (429), with safe `Retry-After` where applicable.
- Storage corruption or I/O failure: internal typed storage error mapped to a safe public APIError; never expose filesystem paths, stack traces, token hashes, or raw credentials.

## 9. Acceptance criteria (not executed)

- Raw credentials are generated securely and never persisted or logged.
- `sessions.json` contains only credential hashes, never raw credentials.
- No API response or diagnostic output contains `tokenHash` or internal Session ID.
- Cookie requests enforce exact Origin allowlist and CSRF before side effects.
- Bearer credentials are accepted only in the Authorization header.
- Expiry checks use the absolute and idle deadlines exactly as specified.
- Idle renewal is capped by absolute expiry; SSE heartbeat does not renew idle expiry.
- Rotation atomically revokes the old record while creating the replacement.
- Logout revokes the session and signals active-stream cancellation idempotently.
- Foreign-resource access returns generic 403 without data leakage.
- Stream limits and rate limits are enforced before SSE start within the single-process MVP boundary.

No implementation, runtime validation, automated tests, or APK build is claimed by this document.
