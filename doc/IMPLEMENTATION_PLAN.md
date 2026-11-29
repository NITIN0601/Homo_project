# Implementation Roadmap

**Reviewed:** 2026-11-27
**Status:** Open remediation roadmap for the current prototype. This is not a production deployment plan; no dates or completion claims are implied.

The former plan contained obsolete directory paths, test counts, and sample security code. In particular, do not copy old snippets or treat the old `DONE` labels as current evidence. The [Code Audit](CODE_AUDIT_AND_PRODUCTION_READINESS.md), [Architecture](ARCHITECTURE.md), and [Wiring Matrix](WIRING_AND_DATA_FLOW.md) are the current status references.

## Work sequence

### 1. Restore reproducible verification

- Install/restore only dependencies declared in the manifests in a supported CI environment.
- Resolve the backend test errors, including the missing `aiofiles` environment dependency. The Fernet test fixture was corrected and its targeted tests passed under Python 3.14 on 2026-11-29.
- Rerun backend and combined test commands; publish exact command, runtime, and results.
- The previously recorded frontend boundary failure was corrected on 2026-11-29; maintain the architecture check as a regression guard.

**Acceptance:** backend suite and root test command complete with no unexplained failures; CI results can be reproduced from a clean checkout.

### 2. Align frontend/backend contracts

Resolve each mismatch in [API_TESTING_GUIDE.md](API_TESTING_GUIDE.md) and update caller and route together:

- event-stream caller and registered event contract;
- remote audit client target (or remove unsupported client behavior);
- tenant configuration path and route;
- generic clinical storage upload and file-hash verification;
- raw polling/mobile calls bypassing shared transport;
- billing request model and permission mismatch.

**Acceptance:** typed contracts match OpenAPI/source; integration tests cover expected success, errors, and transport/auth headers; failures cannot be reported as success.

### 3. Complete authorization and tenant ownership

- Establish trusted authenticated membership and resource ownership for each route.
- Add negative tests for anonymous, wrong-role, wrong-patient, and wrong-tenant reads/writes.
- Verify public responses, administrative routes, direct database paths, and legacy aliases.
- Keep frontend navigation and feature flags separate from server-side authorization.

**Acceptance:** every protected route is covered by explicit server-side checks and cross-tenant denial tests.

### 4. Establish reliable persistence and migration operations

- Select the authoritative persistence adapter for each business domain.
- Verify migrations, grants, RLS policies, and runtime database connections against a disposable PostgreSQL environment.
- Exercise write/read consistency, rollback, migration upgrade, backup, and restore.
- Remove implicit fallback behavior that can hide failed durable writes.

**Acceptance:** documented schema version and persistence path match the runtime; data recovery and tenant isolation tests pass.

### 5. Enable external integrations only after end-to-end testing

For AI, clinical media, billing/payments, messaging, pharmacy fulfillment, and external calendar providers, document consent, credentials, data flow, failure handling, retention, and provider response semantics. Keep any capability gated until its provider path is approved and tested with synthetic data.

**Acceptance:** integration tests and operational monitoring demonstrate the complete user → API → provider/storage → response flow without leaking secrets or producing success-shaped fallbacks.

### 6. Reassess release readiness

Conduct independent security/privacy review, deployment configuration review, load/recovery exercises, and clinical/legal review as applicable. Update public documentation only from verified evidence. No HIPAA or other compliance claim is authorized by this roadmap.

**Acceptance:** approved release checklist with accountable owners and evidence for each control; no real patient data until explicitly authorized.

## Validation commands

```bash
npm run test:frontend
npm --prefix frontend run build
npm --prefix frontend run check:arch
npm run test:backend
npm run test:all
```

See the [Run & Test Guide](RUN_AND_TEST_GUIDE.md) for the latest recorded local outcome. A green build or unit suite alone does not satisfy the acceptance criteria above.
