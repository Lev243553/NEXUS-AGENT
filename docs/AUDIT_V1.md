# NEXUS AI PRO v1.0 — Documentation Architecture Audit

**Audit date:** 2026-12-24  
**Audited branch:** `docs/nexus-ai-pro-v1-docs`  
**Baseline:** `390d73d69acf5ebaa6e302d5fbd45816849bd511`  
**Scope:** documentation only. No application source files, frozen Sprint 1B files, or sprint states were changed.

**Audit numbering clarification:** AUD-07 is the canonical, accepted **Session Security & Abuse Protection** audit (documented in Technical Specification section 12 and Decisions 23–26). The older AUD-07 label previously used for Storage Durability is obsolete and must not be used as a current audit identifier; that storage finding is tracked in the Technical Specification's JSON Storage durability block and Decision 28. Retry/idempotency is tracked under AUD-05 and Decision 27.

## 1. Executive result

The Technical Specification, Readiness Checklist, Project Status, Decisions, and Sprint 1B recovery record are broadly consistent on release boundaries and the principal runtime safety rules: server-side model routing, no silent fallback, SSE completion integrity, retry boundary, Stop/disconnect separation, immutable SiteVersion, JSON single-process storage, and verification discipline.

**Result: architecture direction is coherent, but the documentation is not yet a complete implementation contract.** Several interfaces and operational policies remain underspecified. These are documentation closure items, not evidence that implementation or tests have occurred.

## 2. Confirmed cross-document consistency

1. **Release boundaries:** MVP 1.0 is text chat; Site Builder is 1.1; subscriptions, payments, webhooks, and expanded billing are 1.2; Android is 2.0. Future types and diagrams do not activate later-release features.
2. **Model routing:** public model identity is separated from provider identity. Runtime availability, capability, endpoint/protocol compatibility, enabled state, and release allowlist are checked before provider invocation/SSE start. Silent model substitution is prohibited.
3. **Streaming:** delta sequence begins at 1; upstream EOF without a valid terminal marker is incomplete; `done` follows successful message persistence; transparent generation retry is limited to before client `start`.
4. **Cancellation:** User Stop and Client Disconnect are distinct; ownership is checked for Stop; terminal state transitions are intended to have one winner.
5. **Storage and versions:** JSON storage is single-process/single-data-directory; SiteVersion is immutable, has no `updatedAt`, and rollback creates a new version.
6. **Billing integrity:** reservation transitions and operation idempotency are specified; webhook events are deduplicated and guarded against out-of-order processing.
7. **Recovery controls:** the recovery record accurately limits its 404 findings to three exact paths on three checked refs. It does not claim that the source never existed elsewhere. Sprint 1B remains frozen, seven checks remain unverified, Sprint 1C remains closed.

## 3. Findings requiring documentation decisions

### AUD-01 — Exact shared TypeScript contracts are incomplete
**Severity: High | Area: Sections 02, 06, checklist section 1**

The specification names `BaseEntity`, `UserOwnedEntity`, `ModelSelection`, `OperationContext`, `Conversation`, `Message`, `SiteProject`, `SiteVersion`, `UsageReservation`, `Subscription`, `PaymentEvent`, `ActiveStream`, and `APIError`, but does not provide complete field-level definitions for most of them. The checklist currently describes the common contracts as covered.

**Required resolution:** add a versioned shared-contract appendix or linked schema file with required/optional fields, nullability, ID formats, enum values, ownership rules, and serialization boundaries. Keep `ActiveStreamRuntime` server-only and `SiteVersion` immutable. Do not infer missing fields during implementation.

### AUD-02 — PublicModelInfo needs a normative declaration
**Severity: High | Area: Section 02 and section 10**

The prose describes the public fields but does not give a complete TypeScript declaration. `ModelCatalogEntry` extends `PublicModelInfo` and redeclares `capabilities` as `CatalogCapability[]`, while the public capability type and its relationship to the internal type are not explicitly declared. The text correctly says capabilities are potential capabilities, not runtime authorization.

**Required resolution:** define a public capability union and an explicit compatibility relationship with the internal catalog type. Publish the exact `PublicModelInfo` response shape, including whether `enabled` is deliberately server-only. Add a testable rule that public serialization cannot expose provider mapping, credentials, internal prices, or server-only flags.

### AUD-03 — MVP access limits and 1.2 usage reservations need a precise boundary
**Severity: Medium | Area: checklist section 6, spec section 05**

The checklist includes basic server-side access/limits in MVP 1.0, while the full UsageReservation/ledger and billing services are described in the billing architecture and later release boundary. These statements can coexist, but the distinction is not normative enough to prevent accidental implementation of partial billing in MVP.

**Required resolution:** state explicitly that MVP 1.0 may enforce authentication, entitlement/access rules, and simple server-side request/rate limits, but does not implement paid subscription state, payment processing, webhook handling, token-cost settlement, or the 1.2 reservation ledger unless separately approved. Define the actual MVP Free limits in deployment configuration, or mark them as not yet decided.

### AUD-04 — SSE event payloads and terminal error envelope are not fully specified
**Severity: High | Area: Section 03, section 06**

Event names and selected fields are specified, but complete payload schemas are absent. The contract does not fully define the payload of `start`, `done`, and `error`, whether `error` carries a stable public code plus a safe message, how duplicate/late upstream terminal markers are handled, or whether heartbeat/comment frames are permitted.

**Required resolution:** define discriminated TypeScript event types and JSON examples for all four events; define the exact terminal-event invariant, public error shape, heartbeat policy, and client handling of malformed/unknown events. Keep internal provider errors out of public payloads.

### AUD-05 — Retry safety and request idempotency
**Severity: High | Status: policy documented; implementation and provider-specific verification pending**

The normative retry boundary, attempt count, deadline, ambiguous upstream outcome rule, client-request revalidation, stable request identity, and UsageReservation/ActualUsage idempotency are now specified in Technical Specification sections 03 and 05 and Decision 27. Provider-specific idempotency support and runtime behavior still require implementation and tests; documentation does not claim those guarantees have been executed.

### AUD-06 — Authentication and session lifecycle are architectural dependencies without a contract
**Severity: High | Area: Sections 01, 07, 08, 09**

Ownership checks and `userId` are mandatory, but the documentation does not define how a user is authenticated, how a session/token is issued and refreshed, how logout/revocation works, or how the API derives the trusted `userId`. This is a prerequisite for meaningful ownership and Stop authorization.

**Required resolution:** document the MVP authentication mechanism, credential transport, expiry/refresh/revocation behavior, CSRF/CORS policy where applicable, and the rule that `userId` is derived from verified server-side identity rather than trusted from request payloads.

### Legacy audit label AUD-07 — Storage Durability (obsolete numbering; not the canonical AUD-07)
**Tracking location:** Technical Specification section 05, “JSON Storage durability and recovery”; Decision 28.

This finding previously used the identifier AUD-07 before Session Security & Abuse Protection was assigned and accepted as canonical AUD-07. The old storage label is retired to avoid collision. Its documentation requirements are now recorded under the JSON Storage durability block and Decision 28. Single-file atomic replacement is specified; multi-file transactions are explicitly not guaranteed. Runtime crash-recovery behavior remains unimplemented and unverified.

### AUD-08 — Configuration defaults and operational limits
**Severity: Medium | Status: partially documented; remaining values TBD**

Starting defaults are now recorded in Technical Specification section 03 and Decision 29: connect timeout 5 s, first-byte response timeout 30 s, total stream deadline 180 s, two retries after the initial attempt, and 250 ms base backoff. Inter-chunk idle timeout, backoff ceiling, request/response size limits, usage/reservation TTL, model synchronization cadence, Free quotas, log retention, allowed ranges, and environment-variable names remain TBD and must not be guessed in code or described as verified.

### AUD-09 — Acceptance criteria need traceability to tests
**Severity: Medium | Area: Section 08 and checklist section 5**

The acceptance criteria are useful behavioral statements, but they are not mapped to test IDs, test layers, or evidence artifacts. The checklist also risks being read as proof of readiness when its boxes remain unchecked and implementation is not started.

**Required resolution:** add a traceability matrix mapping each acceptance criterion to unit/integration/e2e test cases and the command/report that proves it. Keep all checkboxes unchecked until actual evidence exists.

### AUD-10 — Preview security validation remains browser-dependent
**Severity: Medium | Area: Section 04**

The document correctly distinguishes `srcdoc`, server-served HTML, and `blob:`, and explicitly leaves blob-origin/CSP behavior to browser testing. No supported-browser matrix or test procedure is specified.

**Required resolution:** define supported browser/version targets and a security test matrix for iframe sandbox flags, CSP enforcement, navigation, network access, storage access, and blob behavior. Do not treat the preview as secure based on attribute presence alone.

## 4. Corrections to avoid false findings

The following points were checked and are **not contradictions in the current documents**:

- The PublicModelInfo prose already states that capabilities do not guarantee runtime availability or release permission. The remaining issue is the missing exact type declaration, not absence of that rule.
- The SiteVersion exception is already explicit in both the specification and checklist. The remaining issue is ensuring the full entity schema and persistence implementation preserve it.
- The checklist's MVP "basic server-side access/limits" can coexist with 1.2 UsageReservation/billing, provided AUD-03 is resolved as a clear release boundary.
- The Sprint 1B recovery record does not overstate the HTTP 404 checks; it limits the result to the exact paths and refs queried.

## 5. Recommended closure order

1. Close AUD-01 and AUD-02: shared/public contract schemas.
2. Close AUD-04 and AUD-06: API event envelope and trusted identity.
3. Close AUD-03 and AUD-05: MVP quota boundary and safe retry/idempotency policy.
4. Track JSON Storage durability under its section 05 contract (legacy AUD-07 label retired) and complete the remaining TBD items under AUD-08.
5. Close AUD-09 and AUD-10: test traceability and browser security matrix.

These are documentation decisions. They do not authorize source edits, Sprint 1C, or changes to the frozen Sprint 1B revision.

## 6. Verified project boundary at audit time

- Sprint 1A: approved.
- Sprint 1B Revision 2.3: frozen; exact source recovery remains blocked.
- Seven npm checks: not run / not verified.
- Sprint 1C: closed.
- MVP 1.0 implementation: not started.
- This audit: documentation-only; no application source or runtime behavior changed.
