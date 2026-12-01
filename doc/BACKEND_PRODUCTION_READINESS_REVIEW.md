# Backend Production-Readiness Review: Super Admin, Admin and Patient Dashboards

| | |
|---|---|
| **Review date** | 2026-11-30 |
| **Review type** | Senior/staff-engineer production-readiness review (backend-first) |
| **Code reviewed** | Current working tree on `main`, HEAD `60528c8`, **including uncommitted and untracked changes** |
| **Scope** | `backend/` (FastAPI, about 15k LOC across 12 routers, 24 services, 12 schema modules), `db/` (schema, 8 migrations, seeds), `infra/` (compose, nginx, Kong), `scripts/`, both test suites, and backend claims in every `.md` |
| **Frontend** | Out of scope except where it calls the backend. See [FRONTEND_DASHBOARD_REVIEW.md](./FRONTEND_DASHBOARD_REVIEW.md); backend items it depends on are cross-checked in §9 |
| **Method** | Six parallel specialist reviews (auth/security, API & wiring, data & performance, features & code, infra/ops/tests, docs sync), each evidence-based with `file:line` citations. The lead reviewer checked the headline P0s against the code. Test suites, coverage, ruff and pip-audit were executed. |
| **Detailed appendices** | [AUTH_SECURITY](./backend-review/AUTH_SECURITY.md) · [API_WIRING](./backend-review/API_WIRING.md) · [DATA_PERFORMANCE](./backend-review/DATA_PERFORMANCE.md) · [FEATURES_CODE](./backend-review/FEATURES_CODE.md) · [INFRA_OPS_TESTS](./backend-review/INFRA_OPS_TESTS.md) · [DOCS_SYNC](./backend-review/DOCS_SYNC.md) |

---

## 0. Verdict

> ## 🔴 NO-GO for production release with real patient data
>
> The backend is a **well-guarded prototype**, not a production system. Its security instincts are good. Risky features return 503 in production, JWT validation is strict, the production config gate is real, and the database-backed admin auth path is solid. But three structural gaps block release on their own:
>
> 1. **Persistence is not production-grade.** Local JSON files are the actual system of record, and Postgres is only a best-effort mirror. Lost updates and double-booking are possible, and nothing works across more than one container.
> 2. **With production settings, most of the Admin dashboard and almost all of the Patient dashboard do not work.** Billing, orders, clinical records, visit history, appointment status changes and inventory writes return 503. **Patients cannot sign in at all.**
> 3. **There is no safety net.** CI does not exist, both test suites are red (131 failures and 7 errors in default mode), there are no backups, and TLS is not terminated.
>
> **Effectively shippable today:** a **single-host, single-worker, synthetic-data demo**, or a narrowly scoped **Super Admin onboarding + public booking + feedback** pilot *after* the Phase 0 items in §11.

### 0.1 Readiness scorecard

| Area | Rating | One-line justification |
|---|---|---|
| Authentication (staff/admin) | 🟡 Amber | Strict JWT, DB-revalidated identity, single-use MFA and refresh tokens. MFA secret can be disclosed at enrollment, TOTP can be replayed, and there is no offboarding. |
| Authentication (patient) | 🔴 Red | No patient login path exists outside mock mode (SEC-1). |
| Authorization / RBAC | 🟡 Amber | Good permission model in DB mode, with no admin→super-admin escalation. Admin alerts, sync status and the WhatsApp config are platform-global. Mock mode bypasses everything. |
| Tenant isolation | 🔴 Red | Enforced only in application code. RLS is `USING (true)` and bypassed by `service_role`. A cross-tenant PHI leak exists (`POST /visit-summaries`). |
| API design & contracts | 🟡 Amber | Versioned `/api/v1` and OpenAPI. Only 5 of 113 routes declare response models. Raw-`dict` bodies, no idempotency, inconsistent pagination and error envelopes. |
| Frontend ↔ backend wiring | 🟡 Amber | 74 wired, 13 mismatched, 9 frontend-only, 34 backend-only. 18 "wired" paths return 503 in production. |
| Database & persistence | 🔴 Red | JSON is the source of record, the schema has drifted, migrations are not applied by compose, and there is no tenant column on several tables. |
| Concurrency & data integrity | 🔴 Red | Read-modify-write without one lock spanning read and write, per-host `flock`, a single global booking lock, and no overlap constraint. |
| Performance & scalability | 🔴 Red | `GET /appointments` is O(N²) in disk I/O. Blocking I/O runs on the event loop. Availability takes about 1 s at 50k appointments. |
| Feature completeness | 🔴 Red | See the per-dashboard matrices (§5–§7). |
| Code quality | 🟡 Amber | Readable and reasonably typed. Five files are over 500 lines, there is duplication and dead code, and broad `except` blocks are common. Ruff found 17 import errors and 78 unformatted files. |
| Infra / deployment | 🔴 Red | No TLS/HSTS. Production requires Redis but compose has none. Images aren't pinned, and `node:20` and `kong:2.8.1` are EOL. |
| Observability & audit | 🔴 Red | Local JSONL audit log rotated by each worker independently, about 2.5 days' retention, tenant taken from a spoofable header. No metrics or tracing. |
| Testing & CI | 🔴 Red | No CI. 394 tests with 131 failures and 7 errors (default mode). Not hermetic. 68% coverage on a failing suite. |
| Documentation | 🟡 Amber | Extensive, but 30 of 96 backend claims are stale or wrong, and the quick-start does not boot. |

### 0.2 Findings volume (raw, before de-duplication)

| Workstream | Total | P0 | P1 | P2 | P3 | Appendix |
|---|---:|---:|---:|---:|---:|---|
| Auth, RBAC, tenancy, secrets | 21 | 1 | 3 | 11 | 6 | [AUTH_SECURITY](./backend-review/AUTH_SECURITY.md) |
| API design & wiring | 37 | 1 | 13 | 18 | 5 | [API_WIRING](./backend-review/API_WIRING.md) |
| Data, persistence, performance | 31 | 7 | 12 | 8 | 4 | [DATA_PERFORMANCE](./backend-review/DATA_PERFORMANCE.md) |
| Features & code quality | 44 | 3 | 16 | 19 | 6 | [FEATURES_CODE](./backend-review/FEATURES_CODE.md) |
| Infra, ops, tests | 25 | 4 | 11 | 8 | 2 | [INFRA_OPS_TESTS](./backend-review/INFRA_OPS_TESTS.md) |
| Docs ↔ code sync | 24 | 0 | 8 | 11 | 5 | [DOCS_SYNC](./backend-review/DOCS_SYNC.md) |
| **Total (with overlaps)** | **182** | **16** | **63** | **75** | **28** | |

Several workstreams found the same defect independently; for example, the visit-summary leak appears as DB-5, API-2 and FEAT-4. §2 de-duplicates them into **12 release blockers**.

---

## 1. Architecture as built vs. what production needs

### 1.1 Current architecture

```mermaid
flowchart LR
  subgraph Clients
    SA[Super Admin UI]; HA[Hospital Admin UI]; PT[Patient UI]
  end
  Clients -->|HTTP, no TLS at edge| NGX[nginx]
  NGX --> W1[uvicorn worker 1]
  NGX --> W2[uvicorn worker 2]
  subgraph "Backend container (single host)"
    W1 & W2 -->|blocking open/json/fsync + flock ON the event loop| FS[(backend/data/*.json = real SSOT<br/>*.lock, audit_traces.jsonl, crash_reports.jsonl<br/>supabase_fallback/*, recordings/, watermarks/)]
    W1 -.-> MEM1[[per-process: cache, OTPs, revocations, admin alerts]]
    W2 -.-> MEM2[[separate copies]]
  end
  W1 & W2 -->|service_role key, best-effort, errors swallowed| KONG[Kong] --> PGRST[PostgREST] --> PG[(Postgres<br/>schema.sql only; migrations not applied<br/>RLS USING true + bypassed)]
  W1 & W2 -->|sync SDK call| GCAL[Google Calendar]
  W1 & W2 -->|fake success when unconfigured| NOTIF[Resend / WhatsApp]
  classDef bad fill:#fdd,stroke:#c00;
  class FS,MEM1,MEM2 bad;
```

**The core design problem:** the codebase has two persistence modes, and neither one works for production:

| Mode | What works | What breaks |
|---|---|---|
| `USE_MOCK_DATA=true` | Every dashboard feature, using local JSON | Full auth bypass (SEC-2). No durability or isolation guarantees. The config gate refuses it in production. |
| `USE_MOCK_DATA=false` (required in production, [config.py](../backend/core/config.py)) | Staff/admin auth, team/RBAC, hospital and doctor management (still JSON), booking (JSON with a lossy Postgres mirror), feedback, reviews | Patient auth. Invoices, orders, clinical records, visits, appointment status and inventory writes all return **503**. |

### 1.2 Target architecture (summary; full design in [DATA_PERFORMANCE §3.2](./backend-review/DATA_PERFORMANCE.md))

- **Stateless async API replicas** using one Postgres connection pool (asyncpg or SQLAlchemy async through PgBouncer). Each request runs in one transaction with `SET LOCAL app.hospital_id` taken from the **verified JWT**, never from a header.
- **Postgres as the only system of record.**
  - `hospital_id NOT NULL` with FKs on every tenant table.
  - RLS enforced for a non-bypass `app_rw` role.
  - `EXCLUDE USING gist` overlap constraint for bookings.
  - Money stored as `amount_minor BIGINT` plus a currency code.
  - Partitioned, append-only `audit_events` table.
- **Transactional outbox** for Google Calendar, email and WhatsApp, with retries and idempotency keys.
- **Redis** for rate limiting, OTPs, the revocation cache and alerts pub/sub.
- **Object storage** (SSE-KMS, per-tenant prefix) for audio and images.
- **PITR backups with tested restores**, structured logs to a central sink, and metrics and tracing.

---

## 2. Release blockers (de-duplicated)

All of these must be closed, or explicitly risk-accepted by the owner, before any real patient data is stored.

| # | Blocker | Dashboards | Source IDs | Evidence (verified) | Required fix |
|---|---|---|---|---|---|
| **B-1** | **JSON files are the system of record; Postgres is a lossy mirror.** Bookings save to JSON first. The Postgres write comes after Calendar and notifications, and its errors are swallowed. Capacity checks read JSON while lists read Supabase, so storage is split-brain. `migrate_json_to_db.py` writes nothing. | All | DB-1, FEAT-1, DB-6 | `routes/scheduling.py:426,488`; `services/supabase_service.py:427-452`; `backend/scripts/migrate_json_to_db.py` | Move every entity to Postgres behind a repository layer (§11 Phases 1–2) |
| **B-2** | **Lost updates and double-booking.** Read-modify-write runs without one lock spanning the read and the write. `flock` locks only work within one host. One global booking lock covers all tenants. The DB unique index blocks only identical start times, not overlaps. | Admin, Patient | DB-2, DB-3, DB-8, CODE-4, PERF-5 | `services/data_store.py:173-192` (verified: `update_appointment_status` loads with the cache and saves without a lock); `hospital_service.py:119-146`; `doctor_service.py:144-167` | Short term: one lock spanning load→mutate→save, `WEB_CONCURRENCY=1`, one replica. Long term: a Postgres `EXCLUDE` constraint, with 409 on `23P01` |
| **B-3** | **Production settings disable the core Admin and Patient features.** Invoices, orders, clinical records, visit summaries, appointment status, inventory writes, clinical AI and uploads all return 503. 18 frontend-wired calls hit 503. Reception cannot cancel, complete or mark no-show. | Admin, Patient | API-1, DB-6, FEAT-2, FEAT-3 | `routes/billing.py:48,66,139,178,196,254,336`; `routes/scheduling.py:636-640`; `routes/dispensary.py:62,88,111` | Implement durable, tenant-scoped storage per domain, then remove each 503 guard together with its cross-tenant tests. Until then, expose a capability endpoint so the UI hides disabled features. |
| **B-4** | **Patients cannot sign in outside mock mode.** `_build_identity` rejects `role == "patient"`, so register, Google sign-in, OTP and patient invites fail. Patient data guards have only ever run against unverified mock identities. | Patient | SEC-1 | `services/team_service.py:534-535` (verified) | Design patient identity: a `patients` table, patient↔hospital membership, verified email/phone, and patient-scoped guards on `patient_id` (not email). Add negative tests (patient A → patient B). |
| **B-5** | **Cross-tenant data exposure.** (a) `POST /visit-summaries` returns **every patient's clinical file across all hospitals**. (b) `/admin/alerts` and its SSE stream, `/sync/status` and `/health/detailed` are platform-global but readable by any hospital admin. (c) Public `/doctors*` return raw records (email, phone, licence ID, calendar ID). | All | DB-5, API-2, FEAT-4, SEC-4, API-5, SEC-14, API-6, FEAT-22 | `services/data_store.py:256-266` returns `current` (verified); `routes/clinical_records.py:407-436`; `main.py:256-281`; `routes/hospital.py:648-669` | (a) Return only the saved visit and key visits by hospital. (b) Make alerts tenant-scoped, or restrict to super admin. (c) Add a public DTO projection that honours `sharingPreferences`. |
| **B-6** | **The database does not isolate tenants.** RLS policies are `USING (true)`, the backend always uses the `service_role` key (which bypasses RLS anyway), several tables lack `hospital_id`, and `doctor_blocked_dates.date` is unique across the platform. | All | DB-4, SEC-12, CODE-7 | `db/schema.sql`; `db/migrations/00{1,2,6}_*.sql`; `services/supabase_service.py:96-103` | Use an `app_rw` role without BYPASSRLS, tenant RLS policies, `hospital_id NOT NULL` with FKs, and pgTAP negative tests |
| **B-7** | **`GET /appointments` rewrites the whole appointments file once per returned row** and loads every tenant without bounds. That is about 10 minutes per request at 10k appointments. | Admin, Patient | PERF-1, FEAT-18 | `routes/scheduling.py:540-545` loops over `save_appointment`, which reloads and rewrites the whole file (`data_store.py:173-182`) (verified) | Delete the mirror loop, filter by `hospital_id` server-side, and paginate in SQL |
| **B-8** | **Mock mode is an auth bypass, and the guard is fail-open.** Only `APP_ENV == "production"` (exact string) triggers validation, so `prod`, `staging` or `demo` skip every check. In mock mode, `/auth/google` with just an email returns an admin token. | All | SEC-2, OPS-2 | `core/config.py:50,149-150` (verified) | Make mock mode opt-in by allow-list (`APP_ENV in {"development","test"}`), refuse otherwise, and never run mock mode on a public URL that could hold real data |
| **B-9** | **No TLS or HSTS at the edge; production needs Redis but compose has none.** PHI travels over plain HTTP between client and nginx. | All | OPS-1, OPS-2 | `infra/nginx.conf`; `infra/docker-compose.yml` | Terminate TLS (LB or nginx), add HSTS and security headers on API responses, and add a Redis service |
| **B-10** | **No CI and a red test suite.** 131 failures and 7 errors in default mode; `run_tests.sh` `set -e` hides the backend suite; tests need a live Supabase and write to git-tracked logs. | All | TEST-1..5 | §8 | Stub `team_service` session checks in fixtures, fix the drifted tests, and add GitHub Actions with required checks |
| **B-11** | **Runtime data, credentials and PII are committed to git.** 19 tracked files under `backend/data/`, including 11 password hashes, invite tokens, guest emails and phones, audit and crash logs. | All | SEC-10, DB-11, CODE-1 | `git ls-files backend/data` (verified, 19 files) | Git-ignore and `git rm --cached` them, rotate every seeded credential, and treat history as exposed (purge with `git filter-repo` if the repository was ever public) |
| **B-12** | **No backups, PITR or DR; audit trail is not reliable.** The audit log is local JSONL rotated independently by each worker, holds about 2.5 days at 50 rps, takes the tenant from a spoofable header, and swallows write failures. | All | OPS-8, OPS-9, DB-12, DB-18, CODE-5 | `core/audit.py:27-29,123-128,171-181` | Managed Postgres with PITR and restore drills; append-only audit table or WORM sink with retention set by your HIPAA/DPDP obligations |

### 2.1 Must-fix before go-live (P1, de-duplicated)

| # | Issue | Source IDs |
|---|---|---|
| H-1 | MFA enrollment secret is returned to password-only logins and never rotated, so the second factor can be hijacked | SEC-3 |
| H-2 | Unauthenticated abuse surfaces: guest booking (no rate limit or CAPTCHA, can relay email and WhatsApp), `/telemetry/report` (unbounded disk writes), `/validate-payment` (accepts and **echoes full card numbers**) | FEAT-5, FEAT-12, OPS-7, SEC-8, SEC-15, API-21 |
| H-3 | `/whatsapp/register-admin` lets any tenant admin overwrite a **platform-global** credential file and echoes the token | SEC-9, API-4, FEAT-7, DB-15 |
| H-4 | Communications report success that didn't happen: missing keys return `success: True` in production, the Resend sender is the sandbox address, WhatsApp sends free-form text with no template, `/email/send` ignores subject and body | FEAT-6, FEAT-20, FEAT-5b, API-15, API-16 |
| H-5 | HTML injection in tenant-branded emails, because guest names are not escaped | FEAT-19 |
| H-6 | Timezone correctness: Calendar events hard-coded to `Asia/Kolkata`; location inference maps York, UK to New York and Nairobi/São Paulo to India | FEAT-8, FEAT-9 |
| H-7 | Jev triage sends raw clinical text to an external API whenever a key is set, its heuristic ignores negation, and the response is still labelled "simulated" | FEAT-10, DOC-6 |
| H-8 | Billing design: `float` money, no invoice state machine, no idempotency, no gateway or webhook verification, client-set order prices and statuses | FEAT-11, FEAT-13, API-11 |
| H-9 | Blocking I/O (file locks, `fsync`, Google SDK) inside `async def` handlers freezes each worker | PERF-2, CODE-2, API-20 |
| H-10 | Per-process state (OTP cache, revocations, admin alerts, cache) with 2 workers breaks OTP login (about 75% failure with 4 workers) and revocation | DB-14, OPS-5 |
| H-11 | Client IP is taken from a spoofable `X-Real-IP`, which breaks rate limiting and audit attribution; uvicorn isn't configured to trust the proxy | SEC-7, OPS-6 |
| H-12 | Schema drift: `schema.sql` doesn't match the migrations, compose only runs `schema.sql`, re-running policies fails, and there is no migration ledger | DB-7 |
| H-13 | Weak API contracts: mass assignment on hospital and doctor updates (raw `dict`), 10 handlers with raw-`dict` bodies, only 3 models with `extra="forbid"` | API-12, FEAT-23 |
| H-14 | Patients cannot cancel or reschedule because the UI calls admin-only endpoints. Patient payments and orders are frontend-only. | API-3, API-28 |
| H-15 | Audit trail is not wired: the frontend posts to `/audit-trail`, which doesn't exist, and no dashboard can view audit logs | API-18 |
| H-16 | PHI and integration secrets are unencrypted at rest (JSON, fallback files, recordings, `hospitals.json` payment and social tokens) | DB-10, CODE-6, SEC-20 |
| H-17 | Vulnerable or dead dependencies: `certifi` (compromised root CA), `opentelemetry-api` (2 ReDoS CVEs, unused), EOL base images | OPS-10, OPS-11 |
| H-18 | `backend/.env` silently overrides orchestrator env vars, and `scripts/validate_env.py` disagrees with runtime validation | OPS-3, OPS-4 |

---

## 3. What's good (keep these)

- **Fail-closed feature gating.** Unfinished, risky features return 503 in production instead of silently running half-built.
- **JWT verification is strict** ([security.py](../backend/core/security.py)): it pins `alg`/`typ`, uses a constant-time signature compare, requires `iss`/`aud`/`jti`/numeric `exp`, and rejects weak secrets at import time in every environment.
- **Identity is re-resolved from the DB on every request in non-mock mode**, so role, tenant and membership changes take effect immediately.
- **MFA challenge and refresh tokens are single-use.** Invitations use 256-bit tokens stored as SHA-256 and claimed atomically with `FOR UPDATE` in a `SECURITY DEFINER` function. **No admin→super-admin escalation path exists in DB mode.**
- **The production config gate** (`validate_production`) enforces HTTPS-only CORS, Redis rate-limit storage, a Fernet MFA key, a strong Postgres password and `USE_MOCK_DATA=false`.
- **Global exception handler** scrubs PHI/PII from crash reports and returns an `incident_id` with trace and request IDs.
- **Feedback and Google reviews** are production-quality (tenant-scoped, `extra="forbid"`, rate limited).
- **Currency handling** uses CLDR via Babel, with explicit overrides and no silent conversion.
- **Bearer-header auth with no cookies**, so CSRF does not apply.
- **A real test investment** (394 tests, 68% coverage). It needs to be made hermetic and gated.

---

## 4. Endpoint and wiring overview

113 route registrations under `/api/v1`, plus a middleware that rewrites legacy `/api/*` paths. The full inventory with guard, role, tenant source and risk per endpoint is in [AUTH_SECURITY §2](./backend-review/AUTH_SECURITY.md) and [API_WIRING §3](./backend-review/API_WIRING.md).

| Dashboard | Wired | …of which 503 in production | …unused by UI | Mismatch | Frontend-only | Backend-only |
|---|---:|---:|---:|---:|---:|---:|
| Public / shared | 23 | 5 | 3 | 4 | 1 | 12 |
| **Patient** | 5 | 4 | 4 | 2 | 5 | 4 |
| **Admin** | 35 | 9 | 4 | 7 | 3 | 15 |
| **Super Admin** | 11 | 0 | 2 | 0 | 0 | 3 |
| **Total** | **74** | **18** | **13** | **13** | **9** | **34** |

**Global API characteristics:**
- Only 5 routes declare `response_model`, so there are no response DTOs and internal fields leak.
- 10 handlers accept raw `dict` bodies.
- Pagination is inconsistent: invoices are silently capped at 50, and lists return bare arrays with no total.
- Error envelopes are inconsistent: 422s render as `[object Object]` in the UI, and 422s echo submitted passwords and PHI.
- The frontend sends an idempotency header, but **the backend ignores it**.
- `GET /appointments` has side effects (it writes to disk).
- The admin SSE stream never checks for client disconnect and polls every 3 s forever ([main.py](../backend/main.py)).

---

## 5. Super Admin dashboard

**Verdict: 🟡 closest to ready.** All 11 wired endpoints work in production mode, and auth (`require_super_admin_role`) is correct. The weaknesses are storage durability and missing lifecycle operations.

| Feature | Endpoints | Status (prod mode) | Key gaps |
|---|---|---|---|
| Hospital onboarding | `POST /super-admin/onboard-hospital`, `POST /onboard?target=hospital`, `POST /hospitals` | **Partial** | JSON storage with no lock. Placeholder values (`+91 98450 12345`, `Bengaluru`) are written into real records. Wrong timezone inference (H-6). Payment and social secrets stored in plaintext. Response returns the raw internal record (API-8). No invite or provisioning confirmation. |
| Hospital edit | `PUT /super-admin/hospitals/{id}` | **Partial** | Raw `dict` with mass assignment. Bypasses the feature whitelist, customization validation and `isActive` semantics. |
| Deactivate / delete | `DELETE /super-admin/hospitals/{id}?permanent=` | **Partial** | Hard delete orphans appointments, invoices and feedback. Cascade failure is swallowed. **No reactivate endpoint, and no authenticated "all hospitals including inactive" list.** The public `?active_only=false` exposes deactivated tenants to anyone (API-7). |
| Feature & customization governance | `PUT …/features`, `PUT …/customization-policy`, `PATCH /hospitals/{id}/features` | **Ready (logic)** / Partial (storage) | Whitelists are correct; there is no lock on JSON writes. |
| AI governance / LLM config | `GET/PUT /hospitals/{id}/ai-governance`, `GET /ai/providers` | **Disabled** (PUT returns 503) | `endpointUrl` is unvalidated, an SSRF risk once enabled. Default model drifts between `gemini-1.5-flash` and `gemini-2.5-flash`. |
| Holiday calendar | `POST /calendar/holidays/sync`, `GET /calendar/holidays` | **Partial** | Holidays are **display-only and not enforced in booking** (FEAT-14). A `ValueError` becomes a 500. |
| Platform ops | `GET /config/status`, `POST /sync/reconcile`, `DELETE /admin/alerts` | Ready / Disabled (reconcile) | `reconcile` correctly returns 503 until an idempotent outbox exists. |
| Currency catalog | `GET /currency-options` | **Ready** | — |

**Super Admin must-fix:** B-1/B-2 (storage), mass assignment (H-13), reactivate and list-all endpoints, secrets encryption (H-16), cascade semantics on delete, an audit log viewer (H-15), and per-tenant offboarding of members and sessions (SEC-13).

---

## 6. Admin (hospital) dashboard

**Verdict: 🔴 not ready.** Auth and tenant scoping for working endpoints are sound in DB mode (no cross-tenant IDOR found among production-working admin/staff endpoints). But most operational features return 503 in production, and the ones that run have correctness defects.

| Feature | Status (prod mode) | Key gaps |
|---|---|---|
| Doctor roster CRUD | **Partial** | Mass assignment (`doc.update(payload)`). Deactivating a doctor ignores future confirmed appointments (FEAT-15). `delete_doctor` bypasses the roster lock. Inactive doctors cannot be reactivated. |
| Slot availability | **Partial** | Cost is O(days × slots × appointments × doctors), about 1 s at 50k appointments, unauthenticated, and scans all tenants (PERF-3). DST gaps are accepted. One legacy appointment with no date turns the whole query into a 422. |
| Reception booking | **Partial** | Split-brain storage (B-1). Can create a *future* appointment already marked `Completed`. |
| Assign doctor | **Partial** | Uses `assert` for control flow. A simulated calendar event blocks reassignment. |
| **Appointment status (cancel / complete / no-show)** | 🔴 **Disabled** | Returns 503 in production. No state machine even in mock mode (FEAT-2). |
| Doctor leave / blocked dates | **Partial** | JSON-only, **never synced to Postgres**. `GET` lets role `admin` bypass the permission check. |
| Google Calendar sync | **Partial / simulated** | IST hard-coded. Fake success when unconfigured. Blocking SDK call. |
| **Invoices** | 🔴 **Disabled** | `float` money, no state machine, amount editable after `paid`, millisecond-timestamp IDs collide, no locking (FEAT-11). |
| Payment validation | **Demo-only** | Unauthenticated, echoes full card numbers (FEAT-12). |
| **Orders & logistics** | 🔴 **Disabled** | Client sets price, total and `status: delivered`. No stock decrement. No dispatch API. |
| Partner inventory (read) | **Ready** | — |
| **Inventory update / restock** | 🔴 **Disabled** | Update *creates* an item when the ID is missing. Field-name drift (`stockQty` vs `stock` vs `stock_qty`). No dispense path. |
| Team / RBAC (`/team/*`) | **Ready (logic)** | 0 of 6 endpoints are tested; coverage is 32%. No suspend, change-role or revoke-sessions endpoint (SEC-13). |
| Email / WhatsApp send | **Misleading** | Ignores message body and always reports success (H-4). WhatsApp registration is global (H-3). |
| Feedback moderation | **Ready** | Hard delete vs. soft-delete filter is inconsistent. |
| Google reviews | **Ready** | Not cached, so every page view is a paid Places API call (CODE-10). |
| **Clinical records / visits / AI / audio / OCR** | 🔴 **Disabled** | Visit-summary leak (B-5a). No immutability or amendment model (FEAT-16). PHI egress via Jev (H-7). No upload size, MIME or path safeguards (CODE-3, latent). |
| Admin alerts & sync status | **Leaks cross-tenant** | B-5b. |
| Audit log viewer | **Missing** | H-15. |

**Admin must-fix:** B-1 through B-3, B-5 through B-7, an appointment state machine with a production status endpoint, billing redesign (H-8), inventory model fix, tenant-scoped alerts, real communications (H-4, H-5), team offboarding, and audit viewing.

---

## 7. Patient dashboard

**Verdict: 🔴 not ready. It cannot be used in production because patients cannot authenticate (B-4).** Everything below assumes a future patient identity model.

| Feature | Status (prod mode) | Key gaps |
|---|---|---|
| **Patient sign-in / registration / Google / OTP** | 🔴 **Not available** | `team_service.py:534-535` rejects patients. OTPs live in per-worker memory (H-10). |
| Booking (guest or patient) | **Partial** | B-1 and B-2. No rate limit or CAPTCHA, allows slot exhaustion and messaging relay (H-2). **Guests can book with someone else's email, and the appointment then appears in that patient's dashboard** (FEAT-26). No idempotency (PT-9). |
| Booking policies | **Ready** | Versioned SHA-256 of policy content. |
| Continuity of care | **Partial** | `next_available_date` is always `None`. Sorts time strings lexically. Any staff member can probe PHI without the read permission. |
| My appointments | **Partial** | B-7: all tenants loaded, O(N²) disk rewrites. |
| **Cancel / reschedule** | 🔴 **Broken** | The UI calls admin-only endpoints and always gets 403 (API-3). No patient-scoped endpoint exists. |
| **My records / visits / remedies** | 🔴 **Disabled** | — |
| **My invoices** | 🔴 **Disabled** | — |
| **Payments** | 🔴 **Frontend-only** | No backend endpoint for payment or payment proof (API-28, X-3). |
| **Orders & tracking** | 🔴 **Disabled** | — |
| Prescription upload | 🔴 **Disabled** ("not implemented") | — |
| Feedback | **Ready** | Rate-limited, tenant-scoped, strict schema. |
| Clinic & doctor profiles | **Partial** | Doctor PII leak (B-5c). |
| Profile (`/me`), data export, consent, erasure | **Missing** | Required for patient data-rights obligations under HIPAA and India's DPDP Act (API-29). |

**Patient must-fix:** B-4 (identity), patient-scoped guards keyed on a verified `patient_id` (not email), patient cancel/reschedule endpoints, payments (gateway, webhooks, idempotency), records, invoices and orders on durable storage, `/me` with export and erasure, guest-booking anti-abuse and identity binding.

---

## 8. Testing, CI and quality gates

Executed on 2026-11-30 with Python 3.14.10 in `backend/venv`. pytest is not installed, so the suites run under `unittest`, the same way `test/run_tests.sh` does.

| Suite | Tests | Default mode | `USE_MOCK_DATA=true` |
|---|---:|---|---|
| `backend/tests` | 248 | **85 failures, 5 errors** | 41 failures, 1 error |
| `test/` | 146 | **46 failures, 2 errors** | 28 failures, 1 error |

**Root causes:**
1. **Not hermetic (about 60% of failures).** Every authenticated request calls `ensure_token_active` and `resolve_session_identity`, which query live Supabase at `127.0.0.1:54321`, so the tests get 503.
2. **Test/code drift** (fails in both modes): the booking payload now fails validation, so **the double-booking race test asserts nothing** (0 successes, 0 conflicts). Also failing: admin route protection, the OpenAPI MFA example, hospital/doctor CRUD `KeyError: 'id'`, and the 100-user load test.
3. **`set -e` in `run_tests.sh`** stops at the root suite, so the backend suite never runs via `npm test`.
4. **Side effects:** every run appends to git-tracked `backend/data/audit_traces.jsonl` and `crash_reports.jsonl`.

**Coverage:** 68% overall. Weakest areas: feedback 18–26%, dispensary 31%, `supabase_service` 31%, team 32%, TOTP 47%, scheduling route 51%.

**Untested critical guarantees:**
- Cross-tenant access on inventory, social, reviews, features and AI governance.
- Patient A → patient B on visits, invoices, orders and appointments.
- Payment idempotency, refunds and webhooks.
- Team/RBAC endpoints.
- Booking storm under more than one worker.
- RLS (no pgTAP tests).

**Static checks:**
- ruff: 17 import-sort errors (auto-fixable). 78 of 128 files are not formatted.
- `ruff.toml` targets py310 but the runtime is 3.14.
- `ruff` ships in runtime `requirements.txt`.

**Dependencies (pip-audit):**
- `certifi` 2026.7.22 → upgrade to 2026.10.18.
- `opentelemetry-api` 1.45.0 has 2 CVEs and is never imported, so remove it.
- No lock file or hashes; transitive dependencies are unpinned.

**Required gates before release:** GitHub Actions running ruff, both suites (hermetic, with `team_service` stubbed and `USE_MOCK_DATA` pinned per test), pip-audit, pgTAP RLS tests, a migration up/down/up check, a container build plus smoke test, and an OpenAPI ↔ frontend contract check.

---

## 9. Cross-check with FRONTEND_DASHBOARD_REVIEW.md

Of the 27 frontend review items that depend on the backend, **6 are satisfied, 5 are partial and 16 still need backend work** ([DOCS_SYNC §3](./backend-review/DOCS_SYNC.md)). The most important:

| Frontend item | Dashboard | Backend status |
|---|---|---|
| X-3 / PT-1 patient payment / payment-proof endpoint | Patient | **Missing** |
| X-10 `POST /audit-trail` | All | **Missing**; every client audit event is lost with a swallowed 404 |
| SA-1 authenticated list of all hospitals and reactivate | Super Admin | **Missing** |
| SA-3 onboarding provisioning confirmation | Super Admin | **Missing** |
| SA-11 public hospital/doctor reads | Super Admin | **Worse than the frontend review states**: raw doctor records, not a projection. Raise to P1 |
| AD-2 / AD-3 / AD-4 / AD-5 prescriptions, clinical media, dispatch API, atomic prescribe | Admin | **Missing** (or 503) |
| AD-15 server-side passcode and audit | Admin | **Missing** |
| PT-9 booking idempotency | Patient | **Missing** |
| PT-16 patient reschedule/cancel | Patient | **Missing** (admin-only and 503) |
| AD-6 capability source for tab gating | Admin | **Partial**: `/auth/session` returns `permissions`, but there is no feature-availability (503) capability flag |

**Reconciliation note:** four "missing route" gaps listed as open in older docs are actually closed, because their frontend callers were removed: `/events/stream`, `/tenants/{id}/config`, `/clinical-storage/upload` and the transcription route. Only `/audit-trail` remains.

---

## 10. Documentation sync

Of the 96 backend claims checked: **64 accurate, 13 stale, 17 wrong, 2 unverifiable**. Of the 57 prior backend findings, **11 are fixed, 26 partially fixed and 20 still open** ([DOCS_SYNC](./backend-review/DOCS_SYNC.md)).

Highest-impact corrections:
- **DOC-1:** Docs describe untracked files (migrations 007/008, `ai_governance.py`, `llm_config.py` and others). HEAD's `routes/hospital.py` imports two of them, so a clean clone is inconsistent. **Commit them.**
- **DOC-2:** Test status is stale in at least 10 places, which still blame `aiofiles` and Python 3.9. The real cause is the unmocked session-revocation lookup.
- **DOC-3/4/5:** The quick-start does not boot:
  - `JWT_SECRET` is empty in `.env.example`, so startup fails.
  - The default mode needs Postgres.
  - `/health` returns 404; the real path is `/api/v1/health`.
  - Compose doesn't publish the backend or Kong ports, and there is no Supabase Studio service.
- **Docs to consolidate:**
  - `STAFF_ENGINEERING_CODE_REVIEW.md` has 127 machine-absolute links and about 35 drifted line numbers.
  - There are two `FILE_HIERARCHY.md` files.
  - Four different frontend test counts appear across the docs.
  - Recommendation: one `doc/STATUS.md` holding a single dated snapshot and the open-findings list, with this review as the backend source of truth.

---

## 11. Remediation roadmap

Effort estimates assume 2–3 backend engineers. The phases overlap where noted.

### Phase 0: Stop the bleeding (≈ 1 week, no architecture change)
1. Fix the visit-summary leak: return only the saved record and add a regression test (B-5a).
2. Scope `/admin/alerts`, its SSE stream, `/sync/status` and `/health/detailed` to super admin, or filter by tenant. Add disconnect handling to the SSE stream (B-5b).
3. Add a public doctor DTO that honours `sharingPreferences` (B-5c).
4. Git-ignore and untrack `backend/data/`, rotate seeded credentials, and gate seeding behind an explicit dev flag (B-11).
5. Make mock mode allow-list only (B-8). Drop the MFA secret from password-only login responses and rotate existing secrets (H-1).
6. Hold one lock across load→mutate→save in every JSON mutator. Delete the `GET /appointments` mirror loop. Pin `WEB_CONCURRENCY=1` and one replica, and document why (B-2, B-7, H-10).
7. Rate-limit and size-cap `/telemetry/report`, guest booking and `/scheduling/availability`. Stop echoing card numbers from `/validate-payment` and require auth (H-2).
8. Make tests hermetic, fix the drifted tests, remove `set -e` masking, and add CI (B-10).
9. Upgrade `certifi`, remove `opentelemetry-api`, and pin images by digest (H-17).
10. Commit the untracked files and fix the quick-start docs (DOC-1..5).

### Phase 1: Schema and tenancy foundation (≈ 2–3 weeks)
- Adopt a migration tool with a ledger (Alembic, Sqitch or dbmate). Squash migrations 001–008 into a baseline and generate `schema.sql` from it (H-12).
- Tenancy hardening:
  - `hospital_id NOT NULL` with FKs everywhere.
  - A `patients` table.
  - Composite FKs.
  - An `EXCLUDE` overlap constraint.
  - Status enums or CHECK constraints.
  - `amount_minor BIGINT` and `currency`.
  - The indexes listed in [DATA_PERFORMANCE §6](./backend-review/DATA_PERFORMANCE.md).
- An `app_rw` role without BYPASSRLS, tenant RLS policies, and pgTAP negative tests (B-6).
- `outbox`, `audit_events` (partitioned, insert-only) and `tenant_integrations` (secret references) tables.

### Phase 2: Repository layer and domain cutover (≈ 3–4 weeks)
- Async DB layer through PgBouncer, one transaction per request with `SET LOCAL app.hospital_id` taken from the JWT.
- Port in risk order:
  1. Hospitals and doctors.
  2. **Appointments, blocked dates and availability** (constraint-backed booking with 409, outbox for side effects, a state machine and a production status endpoint).
  3. Invoices and orders (minor units, state machine, idempotency keys, gateway webhooks with signature verification).
  4. Visits and records (append-only with amendments).
  5. Inventory (atomic updates, `CHECK >= 0`).
- A real ETL from JSON to Postgres (dry run, checksums, re-runnable). Then delete the JSON writers, `supabase_fallback/` and the mock-persistence branches, and remove each 503 guard together with its cross-tenant tests (B-1, B-3).
- **Patient identity:** verified registration and login, patient↔hospital membership, patient-scoped guards on `patient_id`, `/me`, export and erasure, and patient cancel/reschedule (B-4).

### Phase 3: Shared state, files and async hygiene (≈ 1–2 weeks, parallel with Phase 2)
- Redis for rate limits, OTPs and attempt counters, the revocation cache, availability cache and alert pub/sub (H-10). Trust the proxy IP correctly (H-11).
- Object storage with SSE-KMS and presigned URLs for audio and images, with size and MIME limits (H-16, CODE-3).
- Remove blocking calls from the event loop: `asyncio.to_thread` for the Google SDK, the shared `httpx` pool everywhere, retries with backoff (H-9).
- Real communications: verified sender domain, WhatsApp templates, honest delivery status, HTML escaping, per-tenant credentials (H-3, H-4, H-5).

### Phase 4: Operability and compliance (≈ 1–2 weeks)
- TLS, HSTS and security headers, plus a Redis service in compose (B-9).
- Managed Postgres with PITR, documented RPO/RTO and **tested restore drills** (B-12).
- Structured JSON logs to a central sink, WORM audit retention, OpenTelemetry metrics and traces, SLO alerts, PII scrubbing in logs (OPS-14, OPS-15).
- Retention and erasure jobs, column encryption with KMS rotation for designated clinical fields.
- Load test (k6 or Locust): 10 tenants, 50k appointments, 200 concurrent users. A **booking storm on one slot must produce exactly 1 success and N−1 409s with replicas ≥ 2**. Availability p95 must be under 100 ms.
- External penetration test and a HIPAA/DPDP gap assessment.

---

## 12. Go/No-Go checklist

Every box must be ticked, with evidence, before real patient data is stored.

**Security & tenancy**
- [ ] B-4 patient identity implemented. Patient A → patient B negative tests pass for every PHI endpoint.
- [ ] B-5 cross-tenant leaks fixed (visit summaries, alerts, doctor PII), with regression tests.
- [ ] B-6 RLS enforced for a non-bypass role, with pgTAP cross-tenant tests passing.
- [ ] B-8 mock mode impossible outside development and test.
- [ ] H-1 MFA enrollment fixed. TOTP replay protection and per-account lockout in place.
- [ ] B-11 `backend/data` untracked, credentials rotated, history reviewed.
- [ ] Offboarding: suspend member, change role and revoke all sessions endpoints exist. Sessions have an absolute lifetime.
- [ ] External penetration test completed with no open High findings.

**Data & correctness**
- [ ] B-1 no business entity reads or writes local files.
- [ ] B-2 booking storm test passes with replicas ≥ 2.
- [ ] B-3 every dashboard feature either works in production mode or is hidden via a capability flag.
- [ ] Appointment and invoice state machines enforced server-side. Money stored in minor units. Idempotency keys honoured.
- [ ] Migrations reproducible from empty, tracked and reversible.

**Ops**
- [ ] B-9 TLS and HSTS live. Redis provisioned.
- [ ] B-10 CI green on every PR (lint, tests, audit, migrations, contract check).
- [ ] B-12 PITR enabled, restore drill completed. Audit log is append-only, retained and tenant-attributed from the JWT.
- [ ] Metrics, traces and alerting in place. Runbooks for DB outage, provider outage and key rotation.
- [ ] Load test meets SLOs at 10× expected volume.

**Product**
- [ ] Patient: sign-in, booking, cancel/reschedule, invoices, payments and records work end to end on real infrastructure.
- [ ] Admin: appointment lifecycle, billing, inventory, team and audit viewer work end to end.
- [ ] Super Admin: onboard, edit, deactivate/reactivate and list-all with durable storage.
- [ ] Docs: the quick-start boots, and `doc/STATUS.md` matches this review.

---

## Appendix: How to reproduce the evidence

```sh
# From the repo root. Run the suites in a disposable copy: they append to tracked backend/data/*.jsonl
PYTHONPATH=backend backend/venv/bin/python -m unittest discover -s backend/tests -p "test_*.py"
backend/venv/bin/python -m unittest discover -s test -p "test_*.py"
USE_MOCK_DATA=true PYTHONPATH=backend backend/venv/bin/python -m unittest discover -s backend/tests -p "test_*.py"

backend/venv/bin/ruff check backend test
backend/venv/bin/ruff format --check backend test
backend/venv/bin/pip-audit -r backend/requirements.txt
git ls-files backend/data
```

Each finding ID (`SEC-n`, `API-n`, `DB-n`, `PERF-n`, `FEAT-n`, `CODE-n`, `OPS-n`, `TEST-n`, `DOC-n`) has full evidence, impact and fix guidance in the linked appendix under [doc/backend-review/](./backend-review/).
