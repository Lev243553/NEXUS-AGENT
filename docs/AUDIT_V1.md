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

### AUD-01 — Exact shared TypeScript contracts
**Severity: High | Status: closed by the accepted shared-contract documentation.**

The shared contract definitions and their constraints were subsequently recorded in `SHARED_CONTRACTS_V1.md` and synchronized with the technical specification. This historical finding is closed; it is not an implementation/test pass.

### AUD-02 — PublicModelInfo
**Severity: High | Status: closed by the accepted public/internal catalog contract.**

The normative `PublicModelInfo` and independent `ModelCatalogEntry` declarations, capability relationship, allowlist serialization rule, and server-only fields are documented in the technical specification and shared contracts. This historical finding is closed; runtime verification remains part of implementation testing.

### AUD-03 — MVP Free access and 1.2 billing boundary
**Severity: Medium | Status: closed by the Foundation Contract documentation.**

The Foundation Contract now makes the boundary normative: MVP 1.0 includes server-side Free access checks and a minimal idempotent operation record using `UsageReservation`/`ActualUsage`, keyed by `(userId, operationId)`. This record tracks logical operation state and factual usage; it is not monetary reservation, paid settlement, subscription state, payment processing, webhook handling, or the full 1.2 billing ledger. Daily/monthly Free quotas remain TBD and are not guessed. The distinction closes the documentation ambiguity; implementation and runtime verification remain pending.

### AUD-04 — SSE event payloads and terminal error envelope
**Severity: High | Status: closed by the accepted SSE contract.**

The event payload interfaces, terminal-event invariant, safe public error envelope, heartbeat-comment policy, upstream terminal validation, and client completion rules are documented in Technical Specification section 03 and Decisions 17. This historical finding is closed; runtime behavior remains to be tested during implementation.

### AUD-05 — Retry safety and request idempotency
**Severity: High | Status: policy documented; implementation and provider-specific verification pending**

The normative retry boundary, attempt count, deadline, ambiguous upstream outcome rule, client-request revalidation, stable request identity, and UsageReservation/ActualUsage idempotency are now specified in Technical Specification sections 03 and 05 and Decision 27. Provider-specific idempotency support and runtime behavior still require implementation and tests; documentation does not claim those guarantees have been executed.

### AUD-06 — Authentication and session lifecycle
**Severity: High | Status: closed by the accepted session lifecycle contract.**

Session ownership, authentication outcomes, idle/absolute lifetime, browser cookie and future Bearer transport, CSRF/Origin validation, revocation, and active-stream cancellation are documented in Technical Specification section 11 and Decisions 19–22. This historical finding is closed; runtime security verification remains pending implementation and tests.

### Legacy audit label AUD-07 — Storage Durability (obsolete numbering; not the canonical AUD-07)
**Tracking location:** Technical Specification section 05, “JSON Storage durability and recovery”; Decision 28.

This finding previously used the identifier AUD-07 before Session Security & Abuse Protection was assigned and accepted as canonical AUD-07. The old storage label is retired to avoid collision. Its documentation requirements are now recorded under the JSON Storage durability block and Decision 28. Single-file atomic replacement is specified; multi-file transactions are explicitly not guaranteed. Runtime crash-recovery behavior remains unimplemented and unverified.

### AUD-08 — Configuration defaults and operational limits
**Severity: Medium | Status: partially documented; remaining values TBD**

Starting defaults are recorded in Technical Specification section 03 and Decision 29, and the Foundation Contract consolidates them into one typed RuntimeConfig. Foundation now defines positive safe-integer validation, the retry range 0..2, and cross-field constraints. Inter-chunk idle timeout still has no approved default and must be supplied as a positive deployment value; backoff ceiling, request/response size limits, usage/reservation TTL, model synchronization cadence, Free daily/monthly quotas, log retention, remaining operational upper bounds, and environment-variable names remain TBD and must not be guessed or described as verified.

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
- The MVP Free access gate and minimal operation-level UsageReservation/ActualUsage record can coexist with 1.2 paid settlement and billing, provided they are explicitly separated as in the Foundation Contract.
- The Sprint 1B recovery record does not overstate the HTTP 404 checks; it limits the result to the exact paths and refs queried.

## 5. Remaining documentation closure order

1. Complete remaining retry/idempotency implementation evidence (AUD-05) and resolve/defer TBD operational configuration values (AUD-08).
2. Add acceptance-test traceability (AUD-09).
3. Define supported-browser preview security validation (AUD-10).

AUD-01, AUD-02, AUD-03, AUD-04, AUD-06 and canonical AUD-07 Session Security are closed documentation decisions. The legacy storage AUD-07 label is retired and its contract is recorded in section 05 / Decision 28. These audit statuses do not imply that application code or runtime tests exist.

## 6. Verified project boundary at audit time

- Sprint 1A: approved.
- Sprint 1B Revision 2.3: frozen; exact source recovery remains blocked.
- Seven npm checks: not run / not verified.
- Sprint 1C: closed.
- MVP 1.0 implementation: not started.
- This audit: documentation-only; no application source or runtime behavior changed.


## 7. Foundation Contract update

`FOUNDATION_CONTRACT_V1.md` now consolidates ID/date formats, ownership and OperationContext, public/internal model catalog boundaries, MVP Free operation accounting, normalized APIError, unified RuntimeConfig and field/config validation. This closes the documentation definition of Foundation; it does not mark implementation, runtime validators, compilation or tests as complete. Inter-chunk idle timeout and Free daily/monthly quotas remain TBD. Sprint 1B remains frozen, Sprint 1C remains closed, seven npm checks remain unverified, and MVP implementation remains not started.
