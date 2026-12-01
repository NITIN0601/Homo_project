# Documentation ↔ Backend Code Sync Review — Homo_project

**Reviewed:** 2026-11-30 (working tree on top of HEAD `60528c8`; see note) · **Scope:** backend/, db/, infra/, scripts/, test/ vs. README.md, STAFF_ENGINEERING_CODE_REVIEW.md, EVALUATION_GUIDE.md, FILE_HIERARCHY.md, doc/*.md, db/README.md
**Method:** read every listed doc; dumped the live route table from the FastAPI app (`app.openapi()`, 98 operations under `/api/v1` + 2 hidden `/clinics` aliases); read the route/security/config/service code; ran both test suites against an isolated copy of the repo (so no project files were changed by the runs used for evidence); scripted link/anchor/path checks across all docs.

> Note on repository state: the docs describe the **working tree**, not HEAD (`60528c8`). 19 backend/db/doc files the docs depend on are **untracked** (e.g. `db/migrations/007_partner_inventory.sql`, `008_session_revocation.sql`, `backend/services/ai_governance.py`, `backend/core/llm_config.py`, 8 new `backend/tests/*`, `STAFF_ENGINEERING_CODE_REVIEW.md`, `doc/FRONTEND_DASHBOARD_REVIEW.md`). `routes/hospital.py:12,34` imports two of those untracked modules, so a fresh clone of HEAD + current docs is not a consistent pair (see DOC-1).

---

## 0. Executive summary

| Area | Result |
|---|---|
| Claims checked | 96 concrete backend claims (table §1) — **64 ACCURATE (several with caveats), 13 STALE, 17 WRONG, 2 UNVERIFIABLE** |
| Prior backend findings (§2) | 57 tracked across 3 docs — **11 FIXED, 26 PARTIALLY FIXED, 20 STILL OPEN** |
| Dashboard review backend dependencies (§3) | 27 items — 6 satisfied by existing backend, 5 partial, 16 open (backend work still required) |
| Biggest sync problems | (1) every doc's backend-test status is stale *and* the suites now fail for a new reason; (2) four "missing route" wiring gaps are documented as open but the frontend callers were removed; (3) quick-start/compose instructions do not produce a running backend (`/health` 404, empty `JWT_SECRET`, backend port not published, no Studio service); (4) several undocumented live gaps (JEV egress in mock mode, raw doctor records on public endpoints, tenant-unbound email/WhatsApp/alerts, unauthenticated unbounded telemetry). |
| Findings | 24 (DOC-1 … DOC-24): **8 × P1, 11 × P2, 5 × P3** (§5) |

### Actual backend test status (measured 2026-11-30, Python 3.14.10 venv, all `requirements.txt` deps incl. `aiofiles` present)

| Suite | Mode | Tests | Result |
|---|---|---:|---|
| `test/` (root, via `./test/run_tests.sh`) | default (`USE_MOCK_DATA=false`) | 146 | **FAILED** — 46 failures, 2 errors |
| `test/` | `USE_MOCK_DATA=true` | 146 | **FAILED** — 28 failures, 1 error |
| `backend/tests/` | default | 248 | **FAILED** — 85 failures, 5 errors |
| `backend/tests/` | `USE_MOCK_DATA=true` | 248 | **FAILED** — 41 failures, 1 error |

Dominant cause (115 log hits in the real-mode run): real-mode auth now calls `ensure_token_active()` → `team_service.is_session_token_revoked()` (`backend/core/security.py:205-233`), which hits PostgREST; the tests do not mock it, so routes return `503 "Authentication storage is unavailable."` before reaching the asserted behaviour (e.g. `test_appointment_status_safety` expects "durable", gets the auth-storage message). Other causes: `core/openapi.py:136-138` generates the example `"synthetic-example"` for `VerifyMfaRequest.code` (max 6 chars) → `test_openapi` error; 26 `test_clinical_ai_gate` sub-tests; `test_partner_inventory`, `test_hospital_doctor_crud` (403 vs 200). `test/run_tests.sh:30` runs with `set -e`, so **`backend/tests` never runs** under `npm run test:backend` while the root suite fails.

---

## 1. Claims table (doc file:line | claim | status | code evidence | correction)

Status key: **ACCURATE** (matches code) · **STALE** (was true, code moved) · **WRONG** (never/now false) · **UNVERIFIABLE** (needs live env/provider/DB).

### 1.1 Endpoints, ports, commands, URLs

| # | Doc:line | Claim | Status | Code evidence | Correction |
|---|---|---|---|---|---|
| 1 | README.md:307, :340 | Health check at `http://localhost:8000/health` | **WRONG** | `main.py:202` registers `/health` on `system_router`, mounted at `/api/v1` (`main.py:306`); legacy rewrite only touches paths starting `/api/` (`main.py:314`) → `/health` is 404 | `http://localhost:8000/api/v1/health` (readiness: `/api/v1/health/ready`) |
| 2 | README.md:306 / RUN_AND_TEST_GUIDE.md:37-38 | Swagger `/docs`, `/openapi.json` | ACCURATE | FastAPI defaults; confirmed in route dump | — |
| 3 | RUN_AND_TEST_GUIDE.md:35-36 | `/api/v1/health/ready`, `/api/v1/health` | ACCURATE | `main.py:191,202` | — |
| 4 | README.md:303, EVALUATION_GUIDE.md:38 | `uvicorn main:app --port 8000` from `backend/` | ACCURATE (command) | `package.json` `dev:backend`; `main.py:327` | Startup still fails without `JWT_SECRET` (see #30) |
| 5 | README.md:333-341 | `npm run dev:all` starts backend 8000 + Vite 5173 | ACCURATE | `package.json` `dev:all`, `dev:backend` | Health URL in same block is wrong (#1) |
| 6 | README.md:479, EVALUATION_GUIDE.md:120 | Supabase Studio GUI service (`http://localhost:54323`) | **WRONG** | `infra/docker-compose.yml:23-175` defines db, rest, auth, storage, kong, backend, frontend — **no studio** | Remove Studio rows or add the service |
| 7 | EVALUATION_GUIDE.md:28, :117; README.md:476 | Compose exposes backend on `http://localhost:8000` | **WRONG** | `docker-compose.yml:120-161` backend has **no `ports:`**; only db (`:29`, loopback) and frontend (`:170`, loopback 5173) are published; nginx proxies `/api/` → backend (`infra/nginx.conf:50-51`) | Under Compose use `http://localhost:5173/api/v1/...`; Swagger not reachable unless a port is published |
| 8 | RUN_AND_TEST_GUIDE.md:16 | DB/PostgREST at `http://127.0.0.1:54321` | **WRONG** | Kong/rest have no published ports (`docker-compose.yml:47-60,106-117`); only Postgres `127.0.0.1:${POSTGRES_PORT:-5432}` | `localhost:5432` (Postgres only); PostgREST is internal (`http://kong:8000/rest/v1`, `:136`) |
| 9 | README.md:480, EVALUATION_GUIDE.md:121 | Postgres `localhost:5432` | ACCURATE | `docker-compose.yml:29` (loopback-bound, configurable) | Mention `POSTGRES_PORT` |
| 10 | README.md:478 | Kong gateway routes database API traffic | ACCURATE | `docker-compose.yml:106-117`, backend `SUPABASE_REST_URL=http://kong:8000/rest/v1` (`:136`) | Internal only |
| 11 | README.md:451 | `docker compose ... up -d db rest` starts DB + PostgREST | ACCURATE (with prereq) | `:?` guards require `POSTGRES_PASSWORD`, `JWT_SECRET` (`docker-compose.yml:31,33,54,57`) | Say root `.env` is required first (Step 6 says it; Step 5 doesn't) |
| 12 | README.md:454, db/README.md:79-83 | Fresh volume runs `db/schema.sql` + seed only | ACCURATE | `docker-compose.yml:36-37` | — |
| 13 | API_TESTING_GUIDE.md:11 | Two `/clinics` GET aliases hidden from Swagger | ACCURATE | `routes/hospital.py:614,638` `include_in_schema=False` | — |
| 14 | API_TESTING_GUIDE.md:73; WIRING:17 | `POST /platform/toggle-dev-mode` removed | ACCURATE | absent from route dump | — |
| 15 | API_TESTING_GUIDE.md:131 | `GET /auth/session` "does not re-query account membership" | **WRONG** | `routes/auth.py:46-47` uses `get_current_user` → real mode `_resolve_current_identity` re-resolves membership + revocation (`core/security.py:205-218`) | "In real mode the session is re-validated against membership and revocation storage on every call" |
| 16 | API_TESTING_GUIDE.md:138 | `/calendar/holidays` `year` 2024-2030; `force` boolean | **WRONG** | `routes/scheduling.py:236-240`: `year` ge=2024, **le=2100**; params are `year`, `month` only | Remove `force`; range 2024-2100 |
| 17 | API_TESTING_GUIDE.md:133 | `GET /hospitals/{id}/inventory` needs `inventory.read` or super-admin, limit 1-500 default 100, 503 on missing partner | ACCURATE | `routes/dispensary.py:29-47` | — |
| 18 | API_TESTING_GUIDE.md:134 | Legacy `GET /inventory` 503 in real mode | ACCURATE | `routes/dispensary.py:62-63` | — |
| 19 | API_TESTING_GUIDE.md:132; WIRING:42 | `/logistics/track/{id}` authenticated; real mode 503 | ACCURATE | `routes/billing.py:331-337` | — |
| 20 | API_TESTING_GUIDE.md:128 | `GET /appointments` limit 1-200 default 50, optional `status` | ACCURATE | `routes/scheduling.py:532-537` | — |
| 21 | API_TESTING_GUIDE.md:76 | `GET /ai/providers` requires `clinical.records.manage`, `no-store` | ACCURATE | `routes/clinical_records.py:85-91` | — |
| 22 | API_TESTING_GUIDE.md:78; README.md:272 | parse/JEV require entitlement; parse rejects AI-key fields (incl. empty/nested); real mode 503 | ACCURATE | `clinical_records.py:63-82,94-107,474-485,495-505` | Note rejection is **400**, not 422 |
| 23 | API_TESTING_GUIDE.md:80 | `PUT /hospitals/{id}/ai-governance` accepts only `llmConfig.provider/modelId`, synthetic mode only | ACCURATE | `routes/hospital.py:406-437` | — |
| 24 | API_TESTING_GUIDE.md:250 | `/patients/{id}/upload-prescription` 503 after auth | ACCURATE | `clinical_records.py:461-470` | — |
| 25 | API_TESTING_GUIDE.md:24; WIRING:36 | All appointment status changes 503 in real mode | ACCURATE | `routes/scheduling.py:636-640` | — |
| 26 | API_TESTING_GUIDE.md:73 | Doctor `PUT` rejects `id`, `hospitalId`, `hospital_id` (422) | ACCURATE | `routes/hospital.py:467-470` | — |
| 27 | API_TESTING_GUIDE.md:228 | Invoice statuses lowercase, amount > 0, required fields | UNVERIFIABLE from docs alone; schema consistent | `schemas/billing.py` (create model) | — |
| 28 | API_TESTING_GUIDE.md:273, :295-298; WIRING:67; BACKEND_ARCH:23; CODE_AUDIT:18,38; IMPLEMENTATION_PLAN:23-26 | Frontend calls missing routes `/events/stream`, `/tenants/{id}/config`, `/clinical-storage/upload` (and STAFF #15 `/consultations/transcribe-and-structure`) | **STALE** | `grep` of `frontend/src` (non-test): only `/audit-trail` remains (`core/observability/auditClient.ts:67`); `tenantConfigService.ts:14-43` now calls `/hospitals*`; `clinicalStorageService.ts` no longer fetches; `voiceStudio.ts` no `/consultations` call | Keep only `/audit-trail` as open; move the rest to "resolved" |
| 29 | API_TESTING_GUIDE.md:179-189; RUN_AND_TEST_GUIDE.md:93-94 | Real-mode invite requires `role_id` + `send_email=true`; patients not invitable; accept returns `mfa_setup_token` | ACCURATE | `routes/auth.py:254-260, 337-353`; `schemas/auth.py:60,63` | — |

### 1.2 Environment variables & configuration

| # | Doc:line | Claim | Status | Code evidence | Correction |
|---|---|---|---|---|---|
| 30 | EVALUATION_GUIDE.md:37-38; README.md:249-258 | `cp .env.example .env` then `uvicorn` starts the backend | **WRONG** (Evaluation) / ACCURATE (README says set `JWT_SECRET`) | `backend/.env.example:30` `JWT_SECRET=` empty → `Settings.__init__` raises at import (`core/config.py:140-145`) | EVALUATION must add the secret-generation step |
| 31 | README.md:260 | "Synthetic local development can run without … PostgreSQL" | **WRONG** with shipped defaults | `.env.example:18` `USE_MOCK_DATA=false` → lifespan raises if PostgREST unreachable (`main.py:69-72`) | "…only with `USE_MOCK_DATA=true`" |
| 32 | README.md:25 | Production must configure admin allowlist, watermark secret, HTTPS CORS, Redis rate-limit storage | ACCURATE but incomplete | `core/config.py:147-185` also requires `MFA_ENCRYPTION_KEY` (Fernet), `POSTGRES_PASSWORD` ≥32, non-placeholder Supabase keys, `USE_MOCK_DATA=false` | List all 9 checks |
| 33 | README.md:258 | `backend/.env` overrides root `.env` | ACCURATE | `core/config.py:15-23` | — |
| 34 | README.md:258; STAFF:13 | JWT secret required in every environment, weak/default rejected | ACCURATE | `core/config.py:28-43,140-145` | — |
| 35 | STAFF:73-91 (#18) | Production CORS not validated | **STALE** | `core/config.py:176-179` rejects `*`/non-HTTPS in production | Mark remediated |
| 36 | WIRING:17; API_TESTING_GUIDE.md:73 | `USE_MOCK_DATA` loaded at startup; production rejects mock | ACCURATE | `core/config.py:49,180-181` | Settings are class attributes, still mutable in-process |
| 37 | README.md:121 (Google Reviews) | `GOOGLE_PLACES_API_KEY` server-side | ACCURATE | `core/config.py:119`; `.env.example:64`; compose `:149` | — |
| 38 | README.md:57 | `GOOGLE_APPOINTMENTS_CALENDAR_ID` separate from holiday feeds | ACCURATE | `core/config.py:117`; `services/google_calendar.py` | — |
| 39 | backend/.env.example:15-16, :48, :69-70 (doc-like template) | `HOST`, `PORT`, `OLLAMA_ENDPOINT`, `RATE_LIMIT_AI`, `RATE_LIMIT_UPLOAD` configure the app | **WRONG** (dead) | No consumer outside `core/config.py`; audio route hard-codes `"10/minute"` (`clinical_records.py:290`) | Wire or delete |
| 40 | backend/.env.example (absence) | All runtime settings listed | **STALE** | Missing `POSTGRES_PASSWORD` (prod-mandatory), `TYPESAFE_API_KEY` (enables outbound calls), `DEFAULT_TIMEZONE`, `HOSPITAL_*`, `DOCTOR_*` | Add with comments |
| 41 | .env.example (root) | `BACKEND_PORT`, `SUPABASE_PORT`, `VOICESTUDIO_PORT` | **WRONG** (dead) | not referenced in `infra/docker-compose.yml` | Remove or publish ports with them |
| 42 | — (undocumented) | `scripts/validate_env.py` | **STALE** script | checks `CLINIC_ADMIN_EMAIL` (no such setting) and omits `MFA_ENCRYPTION_KEY`, CORS, Redis (`scripts/validate_env.py:17-21`) | Reuse `Settings.validate_production()` |

### 1.3 Features said implemented / disabled

| # | Doc:line | Claim | Status | Code evidence | Correction |
|---|---|---|---|---|---|
| 43 | README.md:264; API_TESTING_GUIDE.md:77; STAFF:41 | Legacy scribe provider functions reject calls before creating a client | ACCURATE | `services/llm_scribe.py:43-48,63,85,104,124` | — |
| 44 | README.md:262; WIRING:38 | "does not configure or invoke" providers; mock output simulated | **WRONG** for JEV | `services/typesafe_jev_service.py:66-97`: if `TYPESAFE_API_KEY` is set, mock-mode `/ai/jev-classify|repertorize` POST the clinical state to `https://api.typesafe.ai/v1/classify` (sync `httpx` in async route), while the route still labels output `"simulated"` (`clinical_records.py:487-491`) | Gate/remove; document |
| 45 | README.md:268-270; STAFF:43 | Onboarding/config reject AI keys; only `llmConfig{provider,modelId,endpointUrl}` | ACCURATE | `routes/hospital.py:52-60` (`validate_llm_request`), `core/llm_config.py` | — |
| 46 | README.md:262; STAFF:42 | Audio/recording/watermark not implemented | ACCURATE | `clinical_records.py:286-327` all 503 | Swagger summaries still advertise "streaming watermark" (`:288`) |
| 47 | README.md:376-380 | Real-data prescription parsing, recordings, legacy patient-records, staff patient timelines unavailable | ACCURATE | `clinical_records.py:161-162,197-198,352-353,371-374` | — |
| 48 | README.md:396-398 | Visit-summary list restricts admins to tagged records | ACCURATE (mock only) | `clinical_records.py:377-404`; real mode 503 at `:381-385` | Say "in synthetic mode; real mode returns 503" |
| 49 | README.md:383-384 | Direct doctor account onboarding blocked | ACCURATE | `routes/hospital.py:219` | — |
| 50 | README.md:365-370 | Public registration & OTP unavailable in real mode; PG invitations, membership, password login, TOTP wired | ACCURATE (code) / UNVERIFIABLE (live DB) | `routes/auth.py:157-160,202-204,221-223`; `services/team_service.py` | — |
| 51 | README.md:48-49 | Registration and invoice/payment ops disabled in production | ACCURATE | `billing.py:49,67,140,179,197,255` 503 in real mode | — |
| 52 | README.md:49 | Backend test checks currency snapshot | ACCURATE | `backend/tests/test_currency_location.py` reads `currencyCatalog.generated.json` | — |
| 53 | README.md:54-57 | `sync_google_holidays.py --all-hospitals` reads `backend/data/hospitals.json`, exits nonzero | ACCURATE | `scripts/sync_google_holidays.py:170-171,198,201,224` | — |
| 54 | WIRING:39 | "Staff calendar operations are implemented in the isolated backend" | ACCURATE | `routes/scheduling.py:659-760` | JSON store only |
| 55 | WIRING:41; API_TESTING_GUIDE.md:299 | Hash registration only stores metadata | ACCURATE, incomplete | `clinical_records.py:128-153`; `supabase_service.py:168-231` | Hash store is **global (not tenant-scoped)** and silently falls back to local disk in real mode |
| 56 | WIRING:43 | Invoices 503 outside mock; validation shape-only | ACCURATE | `billing.py:49,159-169` | `/validate-payment` is unauthenticated |
| 57 | WIRING:47; STAFF:15 | Instagram dispatch tenant-bound | ACCURATE | `communications.py:119-126` `require_admin_hospital_scope` | — |
| 58 | WIRING:45 | Email/WhatsApp "service and route integrations exist" | ACCURATE but omits gap | `communications.py:30-80`: admin-only, **no tenant binding**; `/whatsapp/register-admin` overwrites one global `whatsapp_settings.json` | Document the gap |
| 59 | WIRING:46 | Feedback routes tenant-scoped | ACCURATE | `routes/feedback.py:71-150` | — |
| 60 | WIRING:47; README.md:119 | Google Reviews opt-in per tenant | ACCURATE | `routes/google_reviews.py:20` | — |
| 61 | README.md:560; WIRING:48 | `POST /telemetry/report` diagnostic ingestion | ACCURATE, omits risk | `routes/telemetry.py:38` — **no auth, no rate limit**, `stack_trace/component_stack/error_message` unbounded (`schemas/telemetry.py:63-67`), appends to tracked `backend/data/crash_reports.jsonl` | Document + bound |
| 62 | API_TESTING_GUIDE.md:149 | Order ID reuse → 409; tenant bound to identity | ACCURATE (mock) | `billing.py:194-245` | Real mode 503 |
| 63 | README.md:178 | "Zero-Config … JSON fallback enabling offline testing" | **WRONG** with default env | see #31 | Qualify with mock mode |
| 64 | JEV_AND_AI_ORCHESTRATION.md:14 | "Provider configuration UI and client code exist" | **STALE** | browser providers removed; `frontend/src/domains/clinical-ehr/api/modelProviders.ts` is 76 lines exposing only server catalog | Update row |
| 65 | JEV_AND_AI_ORCHESTRATION.md:12 | Text parsing/JEV gated 503 in production | ACCURATE | see #22 | Add #44 caveat |
| 66 | ROLE_AWARE_DASHBOARD_CUSTOMIZATION.md:97-107 | Permission catalog | **STALE** | `services/team_service.py:23-42` also has `billing.currency.override` | Add it |
| 67 | ROLE_AWARE_DASHBOARD_CUSTOMIZATION.md:36-38 | Clinical/reception groups start from `doctors.read`, `patients.read`, `patients.demographics.manage` | **WRONG** (implied enforcement) | no route enforces `doctors.*` or `patients.*` (grep of `require_permission`); doctor CRUD uses `require_admin_role` (`hospital.py:452,527,599`) | State these permissions are catalogued but unenforced |
| 68 | ROLE_AWARE:14 | Default roles tenant_admin, doctor, clinical_staff, receptionist, billing_staff, pharmacy_staff | ACCURATE | `team_service.py:46-94` | — |
| 69 | ROLE_AWARE:120-122 | No dashboard-preference API/table | ACCURATE | route dump / schema | — |

### 1.4 Security controls

| # | Doc:line | Claim | Status | Code evidence | Correction |
|---|---|---|---|---|---|
| 70 | STAFF:23; WIRING:20 | Real-mode shared auth deps recheck account/membership/revocation; direct verifier sites remain | ACCURATE | `security.py:189-251`; direct `verify_access_token` at `routes/auth.py:379,423`, `clinical_records.py:209,339,545`, `core/audit.py:142` | `verify_access_token` checks revocation **only in mock mode** (`security.py:170`) — state this explicitly |
| 71 | STAFF:23 | Real refresh tokens expire after 30 min; MFA challenges cannot refresh | ACCURATE | `auth.py:458-463`; `get_current_user` rejects `mfa_pending` (`security.py:245-250`) | — |
| 72 | STAFF:24; db/README.md:47-54 | Session revocation via migration 008, fail-closed | ACCURATE (code) / UNVERIFIABLE (DB) | `db/migrations/008_session_revocation.sql`; `security.py:221-233` | Also: this change broke ~90 real-mode tests (see §0) |
| 73 | README.md:171; STAFF:19 | Access checks exist on selected routes; tenant list filter uses authenticated tenant | ACCURATE | `security.py:337-377` | — |
| 74 | (implied by ARCHITECTURE:71, README) | Admins confined to their tenant for clinical reads | **WRONG** for one helper | `security.py:313-334` `require_patient_or_admin` lets **any** admin/super-admin read any patient (no tenant check) | Document or fix |
| 75 | STAFF:28 (#10) / API_TESTING_GUIDE.md:76 | "In isolated mock mode the existing admin permission shortcut applies" | ACCURATE | `security.py:284-285` | — |
| 76 | FRONTEND_DASHBOARD_REVIEW.md:187 (SA-11), :357 | Public `/hospitals*`, `/doctors` return a "public projection" | **WRONG** for doctors | hospitals use `_public_hospital` (`hospital.py:131-153`) but `GET /doctors`, `/doctors/{id}`, `/hospitals/{id}/doctors` return raw records (`hospital.py:648-669`) incl. `email`, `phone`, `licenseId`, `regNo`, `calendarId`, `consultationFee` | Restore P1; apply `_public_doctor` |
| 77 | BACKEND_ARCH:39; db/README.md:70 | RLS `USING (true)` policies + broad grants allow direct access | **STALE (partly)** | `db/schema.sql:400-416` policies remain, grants at `:419-430`, but `:441` `REVOKE ALL ON ALL TABLES … FROM anon, authenticated, PUBLIC` | "Ordinary roles revoked at end of schema; `USING(true)` policies remain latent; service_role bypasses RLS" |
| 78 | README.md:170; db/README.md:60-65 | Slot uniqueness `(hospital_id, doctor_id, start_time)` | ACCURATE (schema) | `db/schema.sql:91-93`; migration 004 | Migration 001 had a different index (`001:69-71`) — upgrade path relies on 004 |
| 79 | README.md:172 | Request/trace metadata recorded in local logs | ACCURATE | `core/audit.py` middleware; `main.py:185` | Logs are git-tracked (`git ls-files backend/data`) |
| 80 | BACKEND_ARCH:48 | Process-local OTP/attempt/revocation/rate-limit state | PARTIALLY STALE | OTP still process-local (`auth_service.py:33-34`) but real-mode OTP is 503; rate limiter uses `RATE_LIMIT_STORAGE_URI` (`core/dependencies.py:18`) and prod requires Redis (`config.py:182`); admin alerts process-local (`supabase_service.py:37`) with 2 workers (`backend/Dockerfile:37`) | Update |
| 81 | README.md:36 (implicit) / STAFF:26 | Demo creds only in mock | ACCURATE (backend) | seeds `Admin@12345`/`Patient@12345` in `auth_service.py:84-115` used only by mock `authenticate_user` (`auth.py:79-81`); prod rejects mock | Tracked `backend/data/hospital_accounts.json` still contains 11 demo accounts with hashes |

### 1.5 Tests, counts, DB, files

| # | Doc:line | Claim | Status | Code evidence | Correction |
|---|---|---|---|---|---|
| 82 | BACKEND_ARCH:22; CODE_AUDIT:17,37; ARCHITECTURE:84; WIRING:71; IMPLEMENTATION_PLAN:13; EVALUATION_GUIDE.md:134; README.md:17,521; FRONTEND_ARCHITECTURE_REVIEW:19; DEVELOPER_CHEATSHEET:43 | Backend tests blocked: 23 errors, missing `aiofiles`, invalid Fernet key, Python 3.9/3.12 | **STALE** | `aiofiles==25.1.0` in `requirements.txt` and importable in `backend/venv` (3.14.10); suites run | Replace with §0 table |
| 83 | STAFF:876-877 | `run_tests.sh` ran 57 tests, 22 modules failed to load | **STALE** | root suite 146 tests, all modules load | — |
| 84 | STAFF:13,20,23,24 etc. | "Seventeen/Forty-two/Thirty-four/Forty-one focused tests passed" | UNVERIFIABLE / not reproducible in full suite | 12 backend test modules have failures now (see §0) | Record exact command + results per slice |
| 85 | STAFF (header caveat, line ~59) | `test_auth_readiness` invitation expects 503, gets 400 | ACCURATE (still failing) | `test_real_invitation_activation_is_unavailable` fails in both modes | — |
| 86 | RUN_AND_TEST_GUIDE.md:122 | `npm run test:backend` runs root **and** backend tests | **WRONG** in practice | `test/run_tests.sh:30` `set -e` aborts before `:31-34` when the root suite fails | Remove `set -e` or document |
| 87 | README.md:200 | `backend/tests` are unittest modules | ACCURATE | `run_tests.sh:33` `unittest discover` | — |
| 88 | README.md:207; FILE_HIERARCHY.md:35, :122-128 | Migrations 001–006 | **STALE** | `db/migrations/007_partner_inventory.sql`, `008_session_revocation.sql` (both **untracked**) | 001–008 and commit them |
| 89 | db/README.md:12 | Migrations 001–008 | ACCURATE (working tree) | files exist | Untracked in git |
| 90 | db/README.md:22-41 | Table list (19 tables/views) | ACCURATE | `db/schema.sql` CREATE TABLE list (17 tables) + `mobile_patient_view` | — |
| 91 | db/README.md:30 | `orders` indexed on customer and status | **WRONG** | no `CREATE INDEX` on `public.orders` in `schema.sql` | Remove or add indexes |
| 92 | db/README.md:26 | blocked dates "see schema" | ACCURATE but hides conflict | `schema.sql:103` `date DATE NOT NULL UNIQUE` — one block per day globally, incompatible with per-doctor/per-slot blocks the API supports (`scheduling.py:675-740`) | Document; fix schema before PG migration |
| 93 | FILE_HIERARCHY.md:4 | 396 frontend / 109 backend tracked paths | **STALE** (frontend) | `git ls-files frontend` = 399; backend = 109 tracked but 136 on disk (19 untracked) | Refresh or drop counts |
| 94 | FRONTEND_DASHBOARD_REVIEW.md:58, :143-144 | 70 frontend endpoints → 67 match; only `/audit-trail` missing | ACCURATE (missing route) / UNVERIFIABLE (count) | route dump has no `/audit-trail`; grep finds no other orphan targets | — |
| 95 | API_TESTING_GUIDE.md:3, :303 | Route contracts reviewed 2026-11-25 | STALE date | routes changed since (holidays/sync, ai-governance, partner inventory) | Re-date |
| 96 | MULTI_HOSPITAL_DESIGN_SYSTEM_PLAN.md:33-34 | Hospital/doctor schema in 002/004, team in 006 | ACCURATE | migrations | — |

---

## 2. Prior backend findings — current status

### 2.1 STAFF_ENGINEERING_CODE_REVIEW.md

| Finding (doc line) | Doc status | Current status | Evidence |
|---|---|---|---|
| #1 Default JWT secret (:13, :410-431) | Remediated | **FIXED** | `core/config.py:64,140-145`; `validate_production` `:152-153`. Evidence lines in doc (`config.py:47`, `security.py:135`) are stale anchors |
| #2 Invoice export HTML injection (:14, :433-453) | Partial | **PARTIALLY FIXED** | Escaping `billing.py:271-279,296-302`; client-supplied `id` still accepted (`schemas/billing.py:33`, `billing.py:69-70` only generates if absent); export 503 in real mode (`:255`) |
| #3 Instagram tenant isolation (:15, :455-471) | Remediated | **FIXED** | `communications.py:126` |
| #4 Public shipment tracking (:16, :473-489) | Remediated (mock) | **FIXED** | `billing.py:331-337` auth + real-mode 503 |
| #5 Frontend role trust (:17) | Partial | PARTIALLY FIXED (backend side) | `/auth/session` re-validates in real mode (`auth.py:46`, `security.py:205-218`) |
| P1.3 Runtime mock switching (:18; P1 #3 :682-697) | HTTP switch removed | **PARTIALLY FIXED** | no route mutates `USE_MOCK_DATA` (grep); settings still mutable class attrs (`config.py:46-50`); mixed per-request branching remains (`security.py:170,195,207,224,284`) |
| Doctor partner assignment (:19) | Remediated for tested paths | **FIXED** (tested paths) | `hospital.py:467-470`; `validate_doctor_hospital_assignment` |
| Doctor transfer (:20) | Not implemented | STILL OPEN | no transfer route |
| Tenant-scoped list/clinical write (:21) | Partial | **PARTIALLY FIXED** | `security.py:337-377`; appointment reads still load all then filter (`scheduling.py:532-558`) |
| Account-based partner selection (:22) | Partial | PARTIALLY FIXED | `auth.py:79-80` → `authenticate_database_user(..., req.hospital_id)`; multi-membership selection open |
| Connected session authorization (:23) | Partial | **PARTIALLY FIXED** | direct verifier sites remain (§1 #70) |
| Connected session revocation (:24) | Implemented; DB unverified | PARTIALLY FIXED + **regression** | code present; ~90 real-mode tests now fail with auth-storage 503 |
| P0.1 Provider catalog (:40) | In progress | PARTIALLY FIXED | `GET /ai/providers` (`clinical_records.py:85`) |
| P0.1 Legacy provider egress (:41) | Gated | **FIXED** for llm_scribe; **OPEN** for TypeSafe JEV | `llm_scribe.py:43-48`; `typesafe_jev_service.py:78-97` |
| P0.1 AI keys in tenant config (:43) | Partial | PARTIALLY FIXED | rejection `hospital.py:52-60`; existing keys not migrated (unverifiable) |
| P0.1 Partner AI governance (:45) | Partial | PARTIALLY FIXED | `services/ai_governance.py:16-17`, `hospital.py:378-437` |
| P0.1 Client keys in parsing (:46) | Remediated | **FIXED** | `clinical_records.py:63-82` |
| Appointment status (:47) | Real-mode gated | **FIXED** (gate) | `scheduling.py:636-640` |
| Inventory ownership (:50) | Partial | PARTIALLY FIXED | `dispensary.py:29-47`, migration 007 (untracked) |
| #7 Billing idempotency (:518-532) | Open | **STILL OPEN** | no idempotency handling in backend (`grep -i idempotency` → none) |
| #8 Appointment JSON/Supabase split (:534-548) | Open | **STILL OPEN** | `scheduling.py:584-587` saves JSON then `sync_appointment_to_supabase`; real-mode booking not gated (`:316-488`) |
| #10 Demo/real selection (:566-580) | Partial | PARTIALLY FIXED | see P1.3 |
| #15 VoiceStudio route missing (:348-360) | Open | **FIXED (caller removed)** | no `/consultations/transcribe-and-structure` in frontend |
| #16 Weak response typing (:362-376) | Open | **STILL OPEN** | only a handful of `response_model=` (`clinical_records.py:85`, `scheduling.py:154,503,614`, `google_reviews.py:11`); `/visit-summaries` POST takes `dict` (`:408`) |
| #17 Public/auth route mix (:378-392) | Open | PARTIALLY FIXED | tracking & Instagram fixed; `/validate-payment` still unauthenticated (`billing.py:159`); email/WhatsApp not tenant-bound (`communications.py:30-80`) |
| #18 Production CORS (:73-91) | Open | **FIXED** | `config.py:176-179` |
| #25 WhatsApp URL duplication (backend part :255-257) | Open | STILL OPEN | builders in `social_media_service.py`, `hospital_service.py`, `onboarding_service.py` |
| #26 / P2 #9 Demo credentials seeded (:262-275, :775-787) | Open | PARTIALLY FIXED | mock-only use; production rejects mock; still hard-coded `auth_service.py:91-92` |
| #27 Compatibility aliases (:277-293) | Open | STILL OPEN | `/api/*` rewrite `main.py:310-321`; `/orders/create`+`/orders` `billing.py:190-191`; `/prescriptions/upload` `clinical_records.py:532`; `/clinics*` |
| #28 Currency formatting divergence (backend part) | Open | STILL OPEN | `core/currency_utils.py` + raw symbol concat in export |
| P0 #2 Tenant isolation not proven (:657-670) | Open | STILL OPEN | JSON stores primary (`services/data_store.py:92-145`), `require_patient_or_admin` cross-tenant (`security.py:313-334`) |
| P1 #5 JSON persistence (:715-727) | Open | STILL OPEN | `data_store.py` fcntl + `os.replace`; cache only in mock (`:100`) |
| P2 #7 Broad exception handling (:745-755) | Open | STILL OPEN | 45 `except Exception` in non-test backend code |
| P2 #10 Module size (:789-801) | Open | STILL OPEN (worse) | `supabase_service.py` 891, `scheduling.py` 763, `hospital.py` 714, `team_service.py` 675, `auth_service.py` 570 lines |

### 2.2 doc/BACKEND_ARCHITECTURE_REVIEW.md (rows :37-53)

| Finding | Current status | Evidence |
|---|---|---|
| P0 Clinical route auth inconsistent (:37) | **PARTIALLY FIXED** | all clinical routes now authenticate and most 503 in real mode (`clinical_records.py:161,197,286-327,352,371,381,465`); direct-verifier sites skip real-mode revocation (`:209,339,545`); `require_patient_or_admin` cross-tenant |
| P0 Tenant ownership inconsistent (:38) | PARTIALLY FIXED | list filters (`security.py:337-377`), inventory scope, invoice create tenant check (`billing.py:72-80`); public doctor reads unscoped; email/WhatsApp unscoped |
| P0 Direct DB bypass / `USING(true)` (:39) | **PARTIALLY FIXED** | `schema.sql:441` revokes anon/authenticated; policies still `USING(true)` (`:400-416`) |
| P0 Tracked runtime datasets (:40) | **STILL OPEN** | `git ls-files backend/data` → 19 files incl. `hospital_accounts.json`, `visits_sync.json`, `audit_traces.jsonl`, `crash_reports.jsonl`, `supabase_fallback/patient_records.json` |
| P0 Public config may include private fields (:41) | **PARTIALLY FIXED** | hospital DTO allowlist `hospital.py:79-153`; doctor endpoints return raw records `:648-669` |
| P0 AI/media send/fabricate content (:42) | PARTIALLY FIXED | parse/audio gated; JEV egress (`typesafe_jev_service.py:78-97`) |
| P1 Production config valid-path test (:43) | **FIXED** | `validate_production` uses same `_weak_jwt_secret` (`config.py:152`); config tests exist |
| P1 Route/service contract drift (:44) | PARTIALLY FIXED | audio 503; Google invite acceptance mock-only (`auth.py:397-398`); OpenAPI MFA example invalid (`core/openapi.py:136-138` → `test_openapi` error) |
| P1 JSON writes not transactions (:45) | STILL OPEN | `data_store.py` |
| P1 Scheduling sync/conflicts (:46) | PARTIALLY FIXED | per-doctor capacity + inter-process lock (`scheduling.py:65,92,573-586`); PG index per doctor (`schema.sql:91-93`); split persistence remains |
| P1 Fallbacks blur empty/failed (:47) | PARTIALLY FIXED | records use either Supabase or fallback (`supabase_service.py:358-360`); hash check silently falls back to disk in real mode (`:205-231`) |
| P1 Distributed auth/runtime state (:48) | PARTIALLY FIXED | see §1 #80 |
| P1 Feature flags not enforced (:49) | PARTIALLY FIXED | only `enableGoogleReviews` (`google_reviews.py:20`), `enableFollowupFeedback` (`feedback.py:80`), `enableAIGovernance` (`ai_governance.py:16-17`) enforced; `enableCustomerPayments`, `enablePatientMedicalRecords`, `enableBillingHistory`, `enableTelemedicine` not checked by any route |
| P1 Deployment files (:50) | PARTIALLY FIXED | ports loopback-bound (`docker-compose.yml:29,170`); GoTrue autoconfirm/signup on (`:78-79`); readiness healthcheck present |
| P1 Schema/migration divergence (:51) | STILL OPEN | Compose runs `schema.sql` only (`:36-37`); no migration ledger; 001 vs 004 index; `migrate_json_to_db.py` undocumented |
| P1 Audit/telemetry PHI (:52) | STILL OPEN | regex scrub only; unauthenticated, unbounded `/telemetry/report` |
| P1 Readiness/CI (:53) | STILL OPEN | no `.github/` CI; suites failing |

### 2.3 doc/CODE_AUDIT_AND_PRODUCTION_READINESS.md (:34-42)

| Item | Current status | Evidence |
|---|---|---|
| 1 Frontend boundary failure (:36) | FIXED (per ARCHITECTURE.md:86, FRONTEND_DASHBOARD_REVIEW.md:56) | doc still lists as open |
| 2 Backend tests reproducible (:37) | **STILL OPEN — different cause** | deps fine; 90/248 + 48/146 fail (§0) |
| 3 API/client contract gaps (:38) | **MOSTLY FIXED** | only `/audit-trail` + raw `AppContext` fetches (`AppContext.tsx:220,385-435`) + billing permission mismatch remain |
| 4 Resource-level authorization (:39) | STILL OPEN | §2.2 P0 rows |
| 5 Persistence/migrations (:40) | STILL OPEN | — |
| 6 Providers gated (:41) | PARTIALLY FIXED | JEV egress exception |
| 7 Privacy/ops review (:42) | STILL OPEN | telemetry/logs tracked in git |

---

## 3. FRONTEND_DASHBOARD_REVIEW.md — backend-dependent items

| ID (line) | Dashboard | Backend dependency | Backend status today | Evidence |
|---|---|---|---|---|
| X-1 (:120) | all | Backend seeds `Admin@12345`/`Patient@12345` | PARTIAL — mock-only path, prod rejects mock; seeds and tracked hashed accounts remain | `auth_service.py:84-115`; `backend/data/hospital_accounts.json` |
| X-2 (:121) | admin/patient | `PUT /consultation-invoices/{id}` requires `billing.manage`; auth via header only | CONFIRMED — and returns **503 in real mode** regardless (`billing.py:137-140`); no `/api/visit-summaries` write in real mode (503 via `check_phi_access_permission`) | — |
| X-3 (:122) | patient | Patient-scoped payment-proof endpoint | **MISSING** — no `/consultation-invoices/{id}/payment-proof` in route table | route dump |
| X-10 (:129) | all | `POST /audit-trail` route | **MISSING** | route dump |
| X-10 (:129) | all | Telemetry endpoint | exists but unauthenticated/unbounded | `telemetry.py:38` |
| Reconciliation (:143-146) | all | 67/70 endpoints match | consistent with route dump (only `/audit-trail` absent) | — |
| SA-1 (:177) | super admin | Authenticated `GET /super-admin/hospitals` (all states) + reactivate | **MISSING** — `GET /hospitals?active_only=false` is public and returns the public projection; `DELETE …?permanent=false` soft-deactivates but no reactivate route (PUT update may set `isActive`; unverified) | `hospital.py:299-376,501-516,613-617` |
| SA-3 (:179) | super admin | Onboarding provisioning/invite confirmation in response | MISSING — `/super-admin/onboard-hospital` creates JSON records only | `hospital.py:253-268` |
| SA-11 (:187) | super admin | Public hospital/doctor reads | **WORSE than stated** — doctor reads are raw records (email/phone/licence/calendarId), not a projection; no rate limit | `hospital.py:648-669` |
| Super-admin status (:166) | super admin | `GET /config/status` | EXISTS, super-admin only | `main.py:224-235` |
| Feature mgmt (:170) | super admin | `PUT /super-admin/hospitals/{id}/features` | EXISTS | `hospital.py:271-297` |
| AD-1 (:220) | admin | Authoritative invoice update | blocked by X-2 / real-mode 503 | `billing.py:137-140` |
| AD-2 (:221) | admin | Prescription persistence API | **MISSING** (upload routes return 503) | `clinical_records.py:461-470,533-548` |
| AD-3 (:222) | admin | Clinical media storage/listing API | **MISSING** (recordings 503; no media list route) | `clinical_records.py:306-327` |
| AD-4 (:223) | admin | Dispatch/delivery write API | **MISSING** (no PUT/PATCH on `/orders`) | route dump |
| AD-5 (:224) | admin | Atomic prescribe command | MISSING; visit summaries 503 in real mode | `clinical_records.py:408-436` |
| AD-6 (:225) | admin | Capability source for tab gating | PARTIAL — `/auth/session` returns `permissions` (`auth.py:63-64`); backend checks `billing.read` on lists (`billing.py:46-55` via scope helper) | — |
| Staff workspace (:213) | admin/staff | `inventory.read` partner read | EXISTS | `dispensary.py:29-47` |
| Team tab (:212) | admin | `/team/*`, `/auth/invite` | EXISTS (real-mode PG) | `routes/team.py:47-120` |
| AD-15 (:236) | admin | Server-side passcode/audit | MISSING | no route |
| PT-1 (:266) | patient | Patient payment endpoint | MISSING (X-3) | — |
| PT-3 (:268) | patient | `GET /orders/mine` server-scoped | PARTIAL — `GET /orders` already patient-scoped in mock (`billing.py:172-188` via `scope_items_to_patient_or_admin`), 503 in real mode; guests get `[]` | — |
| PT-4 (:269) | patient/worker | Server authority for `/patient-records?view=mobile`, `/ai/parse-homeopathy` | ENFORCED server-side (auth required; real mode 503) | `clinical_records.py:193-236,94-107` |
| PT-9 (:274) | patient | Booking idempotency/dedupe | **MISSING** — no idempotency key handling; only slot capacity check | `scheduling.py:316-488` |
| PT-10 (:275) | patient | Server returns slot instants | PARTIAL — `/scheduling/availability` returns typed model (`scheduling.py:154`); `/book-appointment` accepts client `start_time/end_time` | — |
| PT-16 (:282) | patient | Patient reschedule/cancel API | MISSING — status route requires `appointments.manage` and is 503 in real mode | `scheduling.py:630-640` |
| Google reviews / feedback (:257-258) | patient | `/hospitals/{id}/google-reviews`, `/feedback` | EXIST | `google_reviews.py:11`; `feedback.py:71-150` |

---

## 4. Broken links, missing files, duplicates, consolidation

### 4.1 Link/path check results

| Doc:line | Problem | Detail |
|---|---|---|
| STAFF_ENGINEERING_CODE_REVIEW.md (127 links) | **Machine-absolute links** `/Users/nitin.dunday/Desktop/Github/Homo_project/...` | Break on GitHub and any other machine |
| STAFF:517-520, :651-653 | Line anchors beyond EOF | `modelProviders.ts:961/975/492/588` — file is now 76 lines |
| STAFF:77,88,90,323,326,414-417,435-438,476-478,553,587,667-668,688,717,750,765,779,832 | **Drifted line anchors** (file exists, line points elsewhere) | e.g. `config.py:47` → `# Environment Mode` (claimed JWT default); `main.py:162` → error-handler JSON (claimed CORS; actual `main.py:175`); `security.py:230` → revocation handler (claimed mock admin permission; actual `:284`); `billing.py:316` → HTML `<tbody>` (claimed tracking route; actual `:331`); `hospital.py:627` → docstring |
| doc/API_TESTING_GUIDE.md:8 | Anchor `RUN_AND_TEST_GUIDE.md#test-account-setup` | resolves ✓ |
| All other relative links (README, doc/*, db/README, EVALUATION, FILE_HIERARCHY) | OK | scripted check: 0 missing files/anchors outside STAFF |
| References to files untracked in git | `db/migrations/007_*.sql`, `008_*.sql` (db/README.md:45-54), `backend/services/ai_governance.py`, `backend/core/llm_config.py`, `doc/FRONTEND_DASHBOARD_REVIEW.md` (linked from FRONTEND_ARCHITECTURE_REVIEW.md:6), `STAFF_ENGINEERING_CODE_REVIEW.md` (linked from FRONTEND_DASHBOARD_REVIEW.md:8) | Valid locally, **404 on GitHub** until committed |
| README.md:258 `backend/.env` | intentional (user-created) | — |

### 4.2 Duplicated / conflicting docs

| Topic | Docs | Conflict |
|---|---|---|
| Repository hierarchy | `FILE_HIERARCHY.md` (root, 140 lines) and `doc/FILE_HIERARCHY.md` (7-line pointer) | Not conflicting, but redundant; root copy is stale (001–006, counts, "one cross-domain import" at :61) |
| Readiness / status | `doc/CODE_AUDIT_AND_PRODUCTION_READINESS.md`, `doc/BACKEND_ARCHITECTURE_REVIEW.md`, `STAFF_ENGINEERING_CODE_REVIEW.md` (tracker), `doc/IMPLEMENTATION_PLAN.md`, snapshot paragraphs in `ARCHITECTURE.md:82-88`, `WIRING:69-71`, `doc/README.md:35`, `README.md:17,521`, `EVALUATION_GUIDE.md:134`, `DEVELOPER_CHEATSHEET.md:43`, `MULTI_HOSPITAL…:251` | ≥10 independent dated snapshots |
| Frontend test counts | README.md:17 (54 files/257), README.md:521 & ARCHITECTURE:84 & WIRING:71 & doc/README:35 (44/233), STAFF (270 → 371), FRONTEND_DASHBOARD_REVIEW:56 (72/371) | Four different numbers presented as "latest" |
| `check:arch` | README.md:521, CODE_AUDIT:16,36, PORTALS:62, DEVELOPER_CHEATSHEET:32, FILE_HIERARCHY:61 say **failing**; ARCHITECTURE:86, IMPLEMENTATION_PLAN:15, FRONTEND_DASHBOARD_REVIEW:56 say **passing** | Direct contradiction |
| Wiring gaps | API_TESTING_GUIDE §6, WIRING:67, BACKEND_ARCH:23, CODE_AUDIT:38, IMPLEMENTATION_PLAN:21-28 vs FRONTEND_DASHBOARD_REVIEW:144 | 5 docs say 4-5 missing routes; newest says 1 |
| Route table | PORTALS:18-30 uses `routes.config.ts` paths (`/superadmin`, `/privacy`) which FRONTEND_DASHBOARD_REVIEW X-5 (:124) says are dead/incorrect | Conflict |
| Ports | README Compose table vs EVALUATION ports vs RUN_AND_TEST ports vs `docker-compose.yml` | 3 different stories |

Doc index gaps: `doc/README.md` does not index `CODE_AUDIT_AND_PRODUCTION_READINESS.md`, `FILE_HIERARCHY.md`, `FRONTEND_DASHBOARD_REVIEW.md`, `IMPLEMENTATION_PLAN.md`; root `README.md` never links `STAFF_ENGINEERING_CODE_REVIEW.md`. Undocumented live endpoints (0 doc mentions): `/health/detailed`, `/sync/status`, `/sync/reconcile`, `/admin/alerts/stream`, `/calendar/holidays/sync`, `/team/invitations/{id}/resend`, `/super-admin/hospitals/{id}/customization-policy`, `/hospitals/active`, `/hospitals/{id}/booking-policies`, `/appointments/{id}/available-doctors`, `/auth/{admin-login,google,register,send-otp,verify-otp,accept-invite-google,logout,refresh}`, `/prescriptions/upload`, `/recordings/{id}/verify-watermark`, `/whatsapp/register-admin`.

### 4.3 Recommended consolidation

1. **One status source of truth:** create `doc/STATUS.md` (generated or hand-maintained) holding *the only* dated verification snapshot (frontend tests/build/arch, backend suites by mode, commit SHA, Python/Node versions) and the open-findings register (merge STAFF tracker + BACKEND_ARCH table + CODE_AUDIT gaps, keyed by stable IDs). Replace every other snapshot paragraph with a link.
2. **Retire/merge:** fold `CODE_AUDIT_AND_PRODUCTION_READINESS.md` + `IMPLEMENTATION_PLAN.md` into STATUS (gaps + roadmap); keep `BACKEND_ARCHITECTURE_REVIEW.md` for architecture rationale only; move `STAFF_ENGINEERING_CODE_REVIEW.md` to `doc/reviews/2026-11-29-staff-review.md` as a dated, frozen artifact with repo-relative links.
3. **Delete `doc/FILE_HIERARCHY.md`** (pointer) and regenerate root `FILE_HIERARCHY.md` from `git ls-files` in CI (drop hand counts).
4. **API reference:** make `/openapi.json` the contract; reduce `API_TESTING_GUIDE.md` to auth/flow recipes + known gaps, and add a CI check that every documented path exists in `app.openapi()` (the script used here) and that frontend literal paths exist (removes the stale wiring lists).
5. **Ports/run:** a single "Run locally" section (README) with a ports table generated from `docker-compose.yml`; EVALUATION_GUIDE and RUN_AND_TEST_GUIDE link to it.
6. **Index:** `doc/README.md` lists every doc with an owner and "last verified" date; archive `doc/slices/*` under `doc/archive/`.

---

## 5. Findings

| ID | Sev | Finding | Evidence | Fix |
|---|---|---|---|---|
| **DOC-1** | P1 | Docs describe an **uncommitted** working tree: 19 backend/db/doc files they rely on are untracked (migrations 007/008, `ai_governance.py`, `llm_config.py`, `ai_provider_catalog.py`, `synthetic_provider_harness.py`, `holiday_utils.py`, 8 backend tests, `test_compose_isolation.py`, `generate_currency_catalog.py`, both newest reviews). HEAD `routes/hospital.py` imports two of them. A clone of HEAD + these docs is inconsistent; links 404 on GitHub. | `git status --short` (`??` list); `routes/hospital.py:12,34` | Commit together with doc updates; add CI doc-link check |
| **DOC-2** | P1 | Backend test status is stale in ≥10 places (aiofiles/Python 3.9/23 errors/57 tests). Actual: deps present, suites run and **fail** (root 46F+2E / backend 85F+5E real; 28F+1E / 41F+1E mock), mainly because real-mode session-revocation lookup is unmocked (503). `run_tests.sh` `set -e` hides `backend/tests`. Staff-review "N focused tests passed" claims are not reproducible in the full suite. | §0; `security.py:205-233`; `test/run_tests.sh:6,30-34`; `core/openapi.py:136-138` | Update STATUS; mock `is_session_token_revoked` in fixtures; drop `set -e` or run both suites; fix OpenAPI MFA example |
| **DOC-3** | P1 | Quick-start does not produce a running backend: EVALUATION step copies `.env.example` with empty `JWT_SECRET` (import-time RuntimeError); default `USE_MOCK_DATA=false` requires PostgREST at startup, contradicting README "run without PostgreSQL". | `.env.example:18,30`; `config.py:140-145`; `main.py:69-72`; EVALUATION_GUIDE.md:37; README.md:178,260 | Add secret generation + `USE_MOCK_DATA=true` for zero-config |
| **DOC-4** | P1 | Health URL documented as `/health` (404). | README.md:307,340 vs `main.py:202,306,314` | `/api/v1/health` |
| **DOC-5** | P1 | Compose topology misdocumented: backend/Kong ports not published, no Supabase Studio, 54321/54323 not exposed. | `docker-compose.yml:25-175`; README.md:474-481; EVALUATION_GUIDE.md:28,114-121; RUN_AND_TEST_GUIDE.md:16 | Correct tables or publish ports |
| **DOC-6** | P1 | Undocumented clinical-text egress: mock-mode JEV routes call TypeSafe Cloud when `TYPESAFE_API_KEY` is set (blocking `httpx.post`), but are labelled `simulated`; docs state no provider is invoked. Key absent from `.env.example`. | `typesafe_jev_service.py:66-97`; `clinical_records.py:474-491`; README.md:262; WIRING:38 | Gate behind the same reject helper or document |
| **DOC-7** | P1 | Public doctor endpoints return raw doctor records (email, phone, licenceId, regNo, calendarId); dashboard review downgraded SA-11 to P2 on the false premise of a "public projection". | `hospital.py:648-669` vs `_public_doctor` `:118-122`; FRONTEND_DASHBOARD_REVIEW.md:187,357 | Apply `_public_doctor`; re-raise to P1 |
| **DOC-8** | P1 | Five docs list `/events/stream`, `/tenants/{id}/config`, `/clinical-storage/upload`, `/consultations/transcribe-and-structure` as open wiring gaps; frontend callers were removed — only `/audit-trail` remains. Readers will chase fixed issues. | §1 #28 | Move to resolved |
| **DOC-9** | P2 | `GET /auth/session` documented as not re-querying membership (it does in real mode). | API_TESTING_GUIDE.md:131 vs `auth.py:46`, `security.py:205-218` | Fix row |
| **DOC-10** | P2 | `/calendar/holidays` params wrong (`force` doesn't exist; year ≤2100). `POST /calendar/holidays/sync` undocumented. | API_TESTING_GUIDE.md:138 vs `scheduling.py:235-271` | Fix |
| **DOC-11** | P2 | Migrations documented as 001–006 (README, FILE_HIERARCHY); file counts stale. | README.md:207; FILE_HIERARCHY.md:4,35,122-128 | 001–008; generate tree |
| **DOC-12** | P2 | RLS P0 wording stale: ordinary roles revoked at end of schema; `USING(true)` policies remain latent; Compose never applies migrations. | BACKEND_ARCH:39 vs `schema.sql:400-441`; compose `:36-37` | Reword; keep migration-ledger item open |
| **DOC-13** | P2 | db/README index claims wrong (orders indexes) and hides `doctor_blocked_dates.date UNIQUE` conflict with per-doctor blocks. | db/README.md:26,30; `schema.sql:101-109` | Fix schema/doc |
| **DOC-14** | P2 | Tenant-unbound admin operations not documented: `/email/send` (any address), `/whatsapp/register-admin` (global settings file), `/admin/alerts` + SSE stream (platform-wide, process-local with 2 workers), `/validate-payment` unauthenticated. | `communications.py:30-58`; `main.py:256-287`; `supabase_service.py:37,82-84`; `backend/Dockerfile:37`; `billing.py:159` | Document in WIRING/STATUS; scope by tenant |
| **DOC-15** | P2 | Telemetry ingestion is unauthenticated, unrate-limited, unbounded, and writes to a git-tracked file — docs only say "not an audit ledger". | `telemetry.py:20-35,38`; `schemas/telemetry.py:63-67`; `git ls-files backend/data` | Document + bound/limit |
| **DOC-16** | P2 | `require_patient_or_admin` grants any admin/super-admin access to any patient (no tenant check) — contradicts tenant-isolation narrative; `verify_access_token` skips revocation in real mode at 6 direct call sites. | `security.py:170,313-334`; `clinical_records.py:209,339,545`; `auth.py:379,423`; `audit.py:142` | Document as open; fix |
| **DOC-17** | P2 | Env drift: dead vars (`HOST`, `PORT`, `OLLAMA_ENDPOINT`, `RATE_LIMIT_AI`, `RATE_LIMIT_UPLOAD`; root `BACKEND_PORT`, `SUPABASE_PORT`, `VOICESTUDIO_PORT`); missing (`POSTGRES_PASSWORD` prod-mandatory, `TYPESAFE_API_KEY`, `DEFAULT_TIMEZONE`, `HOSPITAL_*`, `DOCTOR_*`); README production list incomplete; `scripts/validate_env.py` checks non-existent `CLINIC_ADMIN_EMAIL`. | §1 #32, #39-42 | Single env reference table |
| **DOC-18** | P2 | Conflicting status snapshots (frontend test counts ×4, `check:arch` pass vs fail ×8 docs). | §4.2 | Consolidate (§4.3) |
| **DOC-19** | P2 | Server-side feature-flag enforcement overstated as "not consistent" without listing: only 3 flags enforced; payments/records/billing-history/telemedicine flags have no backend effect. | `google_reviews.py:20`; `feedback.py:80`; `ai_governance.py:16-17`; `hospital.py:70-77` | Add flag→enforcement matrix |
| **DOC-20** | P3 | STAFF review: 127 machine-absolute links; ~35 drifted line anchors; 8 anchors past EOF. | §4.1 | Repo-relative links + permalinks to a SHA |
| **DOC-21** | P3 | Role-aware doc permission catalog missing `billing.currency.override`; `doctors.*`/`patients.*` permissions are catalogued but enforced nowhere. | `team_service.py:23-42`; grep of `require_permission` | Update doc; enforce or remove |
| **DOC-22** | P3 | `JEV_AND_AI_ORCHESTRATION.md:14` still says provider configuration UI/client code exist. | `modelProviders.ts` (76 lines, server catalog only) | Update |
| **DOC-23** | P3 | ~25 live endpoints have no documentation mention (list in §4.2). | route dump vs docs | Point to OpenAPI; add CI path check |
| **DOC-24** | P3 | Doc index incomplete (`doc/README.md` misses 4 docs; root README doesn't link STAFF review); redundant `doc/FILE_HIERARCHY.md`. | §4.2 | Consolidate |

---

## Appendix A — Live route inventory (from `app.openapi()`, `/api/v1` prefix)

System: `GET /health/ready`, `GET /health`, `GET /health/detailed` (admin), `GET /config/status` (super-admin), `GET /sync/status` (admin), `POST /sync/reconcile` (super-admin; 503 real), `GET|DELETE /admin/alerts`, `GET /admin/alerts/stream`.
Auth: `GET /auth/session`, `POST /auth/{login,admin-login,google,register,send-otp,verify-otp,invite,accept-invite,mfa/verify,accept-invite-google,logout,refresh}`.
Team: `GET /team/permissions`, `GET|POST /team/roles`, `GET /team/members`, `GET /team/invitations`, `POST /team/invitations/{id}/resend`.
Scheduling: `GET /hospitals/{id}/booking-policies`, `GET /scheduling/availability`, `GET /geo/detect`, `GET /calendar/holidays`, `POST /calendar/holidays/sync`, `GET /calendar/check-date`, `POST /book-appointment`, `GET /scheduling/continuity-preference`, `GET|POST /appointments`, `PUT /appointments/{id}/doctor`, `GET /appointments/{id}/available-doctors`, `PUT /appointments/{id}/status`, `GET|POST /blocked-dates`, `DELETE|PATCH /blocked-dates/{id}`.
Clinical: `GET /ai/providers`, `POST /ai/parse-homeopathy`, `POST /upload/check-file-hash`, `POST|GET /patient-records`, `POST /ai/upload-and-parse-audio`, `GET /recordings/{id}/verify-watermark`, `GET|DELETE /recordings/{id}`, `GET|POST /visit-summaries`, `GET /patients/{id}/visits`, `GET /remedies/prescribed/{id}`, `POST /patients/{id}/upload-prescription`, `POST /ai/jev-classify`, `POST /ai/jev-repertorize`, `POST /prescriptions/upload`.
Dispensary: `GET /hospitals/{id}/inventory`, `GET /inventory`, `PUT /inventory/{id}`, `POST /inventory/{id}/restock`.
Billing: `GET|POST /consultation-invoices`, `PUT /consultation-invoices/{id}`, `POST /validate-payment`, `GET|POST /orders`, `POST /orders/create`, `GET /consultation-invoices/{id}/export`, `GET /logistics/track/{id}`.
Communications: `POST /email/send`, `POST /whatsapp/register-admin`, `POST /whatsapp/send-message`, `GET /social/{id}/profiles`, `PUT /social/{id}`, `POST /social/{id}/instagram/send`.
Hospital: `GET /currency-options`, `PUT /super-admin/hospitals/{id}/customization-policy`, `POST /onboard`, `POST /super-admin/onboard-hospital`, `PUT /super-admin/hospitals/{id}/features`, `PUT|DELETE /super-admin/hospitals/{id}`, `GET|PUT /hospitals/{id}/ai-governance`, `GET|PUT|DELETE /doctors/{id}`, `PUT|DELETE /super-admin/hospitals/{id}/doctors/{doctorId}`, `PUT /hospitals/{id}/customization`, `GET|POST /hospitals`, `GET|POST /doctors`, `GET /hospitals/active`, `GET /hospitals/{id}`, `GET /hospitals/{id}/doctors`, `GET|PATCH /hospitals/{id}/features`; hidden `GET /clinics`, `GET /clinics/{id}`.
Feedback/Reviews/Telemetry: `GET|POST /feedback`, `PATCH|DELETE /feedback/{id}`, `GET /hospitals/{id}/google-reviews`, `POST /telemetry/report`.

## Appendix B — Reproduction

```bash
# route dump (no server needed)
cd backend && JWT_SECRET=$(python3 -c 'print("a"*64)') venv/bin/python -c \
 "import main;[print(' '.join(v).upper(),p) for p,v in main.app.openapi()['paths'].items()]"
# suites (run in a disposable copy: they append to backend/data/*.jsonl)
JWT_SECRET=$(python3 -c 'import secrets;print(secrets.token_hex(32))') \
 PYTHONPATH=backend backend/venv/bin/python -m unittest discover -s backend/tests -p 'test_*.py'
```

*Caveat:* an initial in-place `./test/run_tests.sh` run during this review appended entries to `backend/data/audit_traces.jsonl` / `crash_reports.jsonl`; entries timestamped from this session were removed afterwards and all evidence runs used an isolated copy. Pre-existing uncommitted changes in those files were left as found.
