# Production-Readiness Review — Infra / Ops / Config / Observability / Tests

Repo: `Homo_project` (FastAPI multi-tenant EHR) · Reviewed 2026-11-30 · Reviewer scope: deployment, config, observability, dependency health, test execution.

## 1. Summary

**Verdict: NOT production-ready (4 × P0, 11 × P1, 8 × P2, 2 × P3).**

- **The test suites are red.** Backend `backend/tests`: 248 tests, **85 failures + 5 errors**. Root `test/`: 146 tests, **46 failures + 2 errors**. With `USE_MOCK_DATA=true` the counts are still 41F+1E and 28F+1E. No CI exists (`.github/` is missing), so nothing stops a merge or deploy. `npm test` (`test/run_tests.sh`) uses `set -e`. The root suite fails first, so **the backend suite never runs** through the official entry point.
- **The tests are not hermetic.** Most failures are `503 Authentication storage is unavailable`, because the tests make live calls to Supabase at `127.0.0.1:54321`. The tests also write to **git-tracked** files `backend/data/audit_traces.jsonl` and `backend/data/crash_reports.jsonl`.
- **Some critical guarantees are tested but currently fail:**
  - Double-booking race test: 0 successes and 0 conflicts. All requests return 422 because the payload no longer matches validation.
  - The 100-user load test.
  - Route protection for admin and patient.
  - Cross-tenant feedback, inventory, and clinical-scope tests (in default mode).
- **Some critical guarantees have no tests at all:**
  - Payment idempotency. No idempotency key exists anywhere in the code.
  - Refunds and webhooks.
  - The team/RBAC endpoints (0 of 6 referenced).
  - About 12 of 26 hospital/feature endpoints.
- **Some ops basics are missing:**
  - No TLS or HSTS at the edge. nginx serves plain HTTP on :5173, and the backend sets HSTS only when `APP_ENV=production` exactly.
  - No Redis in compose, even though production config requires it.
  - No metrics or tracing. `opentelemetry-api` is installed but never used, and it has 2 ReDoS CVEs.
  - No backups.
  - Audit logs are local files that the 2 uvicorn worker processes rotate independently.
  - The crash-report endpoint is unauthenticated, has no rate limit, and writes to a file that never rotates.
- **Dependencies:** 4 advisories in 2 packages (certifi and opentelemetry-api), both easy to fix. Base images are not pinned by digest. `node:20` and `kong:2.8.1` are EOL.
- **Lint:** ruff found 17 import-sort errors (all auto-fixable). 78 of 128 files are not formatted with `ruff format`.
- **Coverage:** 68% of statements, measured on a failing suite. Weakest areas: feedback (18–26%), dispensary (31%), supabase_service (31%), team (32%), audio (38%), TOTP/MFA (47%), scheduling route (51%).

## 2. Test Execution Results

Environment: `backend/venv`, Python 3.14.10. **pytest is not installed and is not in `requirements.txt`.** The suites are written for `unittest`, so I ran them the same way `test/run_tests.sh` does. Each run had a fresh random `JWT_SECRET`, and there was no `.env` file.

| # | Command (from repo root) | Ran | Fail | Error | Time |
|---|---|---|---|---|---|
| 1 | `PYTHONPATH=backend backend/venv/bin/python -m unittest discover -s backend/tests -p "test_*.py"` | 248 | **85** | **5** | 2.2 s (2.9 s wall) |
| 2 | `backend/venv/bin/python -m unittest discover -s test -p "test_*.py"` | 146 | **46** | **2** | 4.2–5.1 s (5.7 s wall) |
| 3 | #1 with `USE_MOCK_DATA=true` | 248 | 41 | 1 | 2.2 s |
| 4 | #2 with `USE_MOCK_DATA=true` | 146 | 28 | 1 | 4.2 s |
| 5 | `cd backend && ./venv/bin/python -m pytest -q tests` | — | — | — | Fails: `No module named pytest` |

The failure counts include `subTest` instances. The raw logs were kept outside the repository; reproduce them with the commands above.

### 2.1 Failures by class (default mode)

| Suite | Test class | Failing tests | Dominant cause |
|---|---|---|---|
| backend | test_multi_doctor_scheduling.TestMultiDoctorScheduling | 18 | 503 auth storage (live Supabase session check) |
| backend | test_clinical_ai_gate (Credentials + ProviderCatalog) | 4 (27 incl. subTests) | `503 != 400` |
| backend | test_partner_inventory | 5 | 503, and messages don't match (`'Authentication storage is unavailable.' != 'Partner inventory is unavailable.'`) — fails in mock mode too |
| backend | test_clinical_access_scope | 5 | 503 instead of 403/200 (scope enforcement not verified) |
| backend | test_feedback_routes (tenant-scoped) | 4 | 503 (cross-tenant feedback not verified) |
| backend | test_auth_readiness | 4 | 503; `'durable' not found` (×6) |
| backend | test_audit_security_fixes | 3 | 503 |
| backend | test_openapi | 2 | Example validation error on `POST /auth/mfa/verify`; fails in mock mode too |
| backend | test_hospital_doctor_crud | 2 | `KeyError: 'id'`; fails in mock mode too |
| backend | test_ai_governance, test_social_media, test_appointment_status_safety | 4 | 503 |
| root | test_end_to_end_scenarios | 9 | 503 / 401 / `Hospital not found` |
| root | test_route_protection | 8 | 503; admin gets **403** reading patient visits |
| root | test_api_endpoints | 8 | 503 / 401 |
| root | test_platform_management | 6 | 503 on super-admin create-hospital |
| root | test_security_patches | 3 | 503 (unauthenticated invoice/order leak tests not verified) |
| root | test_concurrent_booking | 3 | **422 "End time must follow the start…"**; race test: 0 successes and 0 conflicts. Fails in mock mode too |
| root | test_continuity_of_care, test_jev_model, test_hospital_doctor_services, test_feature_flags | 9 | 401 / 403 / assertion drift |
| root | test_load_100_users | 1 | Surge assertion fails (also in mock mode) |
| root | test_ehr | 1 | `RuntimeError: Clinical record persistence failed` / mobile redaction record missing |

### 2.2 Root causes

1. **Not hermetic (≈ 60% of failures).** Every authenticated request calls `ensure_token_active` and `resolve_session_identity` (`backend/core/security.py:204-233`). Those query Supabase over HTTP, and with no Supabase running they raise 503. The tests don't stub `services.team_service`. They also don't pin `USE_MOCK_DATA`, so results depend on the shell environment.
2. **Tests and code have drifted apart (fail in both modes):**
   - Booking payloads now violate the slot-end rule (422).
   - Admin gets 403 where 200 is expected (`test_route_protection.py:113`).
   - Error messages don't match (partner inventory).
   - OpenAPI examples don't validate (`/auth/mfa/verify`).
   - Hospital/doctor CRUD responses are missing `id`.
   - Load-test thresholds fail.
3. **Side effects on the working tree.** `core/audit.py:27-29` and `routes/telemetry.py:20-22` hard-code `backend/data/`. Every test run appends to **git-tracked** `backend/data/audit_traces.jsonl` and `backend/data/crash_reports.jsonl`; I saw +238 lines in the diff. Other JSON stores under `backend/data/` were rewritten during the runs but ended up byte-identical to HEAD. I backed up and restored the two log files around the coverage run. I could not undo the appends from the first runs because the file already had entries from other sessions.
4. **Network:** No external internet calls were seen. The default-mode runs do attempt TCP connections to `127.0.0.1:54321` (Supabase).

### 2.3 Coverage

Command: `coverage run` over both suites in default mode. coverage 7.18 was installed into the venv.
**Total: 6469 statements, 68% covered.**

Lowest-covered modules:

| Module | Cover |
|---|---|
| services/feedback_service.py | 18% |
| routes/feedback.py | 26% |
| routes/dispensary.py | 31% |
| services/supabase_service.py | 31% |
| routes/team.py | 32% |
| services/audio_manager.py | 38% |
| services/email_service.py | 42% |
| core/totp.py | 47% |
| services/llm_scribe.py | 47% |
| routes/scheduling.py | 51% |
| services/scheduling_service.py | 53% |
| services/auth_service.py | 55% |
| services/team_service.py | 58% |
| routes/auth.py | 62% |
| routes/clinical_records.py | 65% |
| main.py | 75% |

## 3. Lint Results

- `ruff check backend test` (ruff 0.16.10, `ruff.toml`): **17 errors, all I001 unsorted imports**, all auto-fixable. Files: `backend/main.py:13`, `routes/{auth,clinical_records,dispensary,feedback,hospital,scheduling,team}.py`, `services/{continuity,feedback}_service.py`, `core/google_review_links.py`, 4 backend tests, 2 root tests.
- `ruff format --check backend test`: **78 files would be reformatted** (50 already formatted).
- `ruff.toml` sets `target-version = "py310"`, but the runtime and Docker image are Python 3.14. pyupgrade rules (UP) are therefore aimed at the wrong version.
- `ruff==0.16.10` is listed in the **runtime** `requirements.txt` and gets installed into the production image.

## 4. Dependency and Vulnerability Results

`pip-audit -r backend/requirements.txt` (pip-audit 2.10.1, installed into the venv; needed the system CA bundle because of a TLS-intercepting proxy):

| Package | Version | Advisory | Fix | Notes |
|---|---|---|---|---|
| certifi | 2026.7.22 | PYSEC-2026-4320 / GHSA-6q48-6c7w-9gw2 | 2026.10.18 | Trusts the emSign ECC Root G3, which has compromised intermediates. Enables TLS MITM on outbound calls (LLM, Resend, Google, WhatsApp). **P1** |
| opentelemetry-api | 1.45.0 | CVE-2026-114603 (tracestate ReDoS) | 1.45.1 | Installed but **never imported**. Remove it or upgrade |
| opentelemetry-api | 1.45.0 | CVE-2026-126360 (traceparent ReDoS) | 1.45.2 | Same as above |

Auditing the installed environment gave the same 4 findings. The installed packages match the pins in `requirements.txt` exactly (no drift).

Hygiene issues:
- Only top-level packages are pinned. Transitive dependencies (`limits`, `wrapt`, `deprecated`, `uvicorn` extras, etc.) are not, and there are no hashes or lock file.
- Dev tools are mixed into runtime dependencies: `ruff`, and `watchfiles` (pulled in by uvicorn[standard]).
- `pytest` is not listed anywhere, but `test/conftest.py` calls itself "Pytest / Unittest".
- Image tags:
  - `python:3.14-slim` and `nginx:alpine` use floating tags.
  - `node:20-alpine` reached **EOL in April 2026**.
  - `kong:2.8.1` is EOL.
  - `supabase/postgres:15.1.1.78`, `gotrue v2.158.1`, `postgrest v12.0.1`, `storage-api v1.0.6` are pinned but old.

## 5. Test-Coverage Gaps by Dashboard / Critical Flow

| Dashboard / flow | Existing tests | Status / gap |
|---|---|---|
| **Cross-tenant isolation (admin A → hospital B)** | `test_cross_tenant_override_rejected`, `test_staff_cannot_select_another_hospital`, `test_denies_unassigned_and_cross_hospital_admins`, `test_sync_cannot_target_another_hospital`, tenant-scoped feedback tests | Several **fail with 503** in default mode, so they are unverified. Nothing tests cross-tenant access for dispensary inventory restock (`POST /inventory/{id}/restock`), `GET /hospitals/{id}/inventory`, `GET /social/{hospital_id}/profiles`, `GET /hospitals/{id}/google-reviews`, or `PUT/PATCH /hospitals/{id}/features`/customization/ai-governance. No DB-level RLS negative tests (`db/README.md:100` admits this). Admin SSE alert stream (`main.py:268`) is global across tenants and untested. |
| **Patient sees only own data** | `test_patient_sees_only_own_file`, `test_patient_can_access_own_visits` | `test_patient_can_access_own_visits` **fails (503)**. `GET /patients/{patient_id}/visits` and `POST /patients/{id}/upload-prescription` have no negative tests (patient A → patient B). Nothing tests patient access to other patients' invoices, orders, or appointments by ID. |
| **Payments / billing** | `test_payment_validator`, `test_payment_dispatch`, `test_invoices`, `test_invoice_currency_safety` | **No idempotency**: no idempotency key exists anywhere in `routes/` or `services/`, and nothing tests duplicate submission. `POST /validate-payment` and `POST /orders/create` have no endpoint tests (service-level only). No tests for refunds, webhook signatures, or replays. `GET /consultation-invoices/{id}/export` is untested (PHI export). |
| **Scheduling / booking** | concurrent booking, multi-doctor | Double-booking race test **fails** (422 payload drift), so the guarantee is unverified. Not tested: `PUT /appointments/{id}/status`, `PUT /appointments/{id}/doctor`, `GET /appointments/{id}/available-doctors`, booking policies. |
| **Super-admin / platform** | test_platform_management | Create-hospital **fails**. Not tested: super-admin doctor PUT/DELETE, customization-policy, features. |
| **Team / RBAC (admin dashboard)** | none | **0 of 6 endpoints referenced** (`/team/roles`, `/team/members`, `/team/invitations`, `/team/permissions`, resend invitation). `routes/team.py` coverage is 32%. |
| **Auth / MFA / sessions** | OTP, JWT expiry/claims, revocation, MFA | TOTP coverage is 47%. OpenAPI MFA example is broken. No test that rate limiting still works behind the proxy (see OPS-6). |
| **Clinical / EHR / audio** | test_ehr, clinical scope, AI gate | Not tested: watermark verification, file-hash dedup, audio upload. Upload size limits are not tested (and not implemented in the app). |
| **Telemetry / crash ingest** | test_telemetry | No abuse tests: no size limit, no rate limit, unauthenticated. |
| **Infra** | test_compose_isolation, test_config_validation | Good start. Missing: a test that `scripts/validate_env.py` matches `Settings.validate_production`, and a container smoke test. |

## 6. Findings

Severity: **P0** = blocks go-live, **P1** = high, **P2** = medium, **P3** = low.

### Tests and CI

**TEST-1 (P0) — No CI, and the test suite is red.**
- Evidence: no `.github/` directory. Section 2 counts: 85F+5E (backend) and 46F+2E (root).
- Impact: no gate on merge or deploy; regressions in tenant isolation and booking guarantees ship silently.
- Fix:
  - Add CI (GitHub Actions) that runs both suites with an explicit env and fails on any error.
  - Add `ruff check`, `ruff format --check`, `pip-audit`, a coverage threshold, and `docker build` + a container smoke test.
  - Get the suites green before any production deploy.

**TEST-2 (P0) — Tests are not hermetic and depend on a live Supabase or ambient env.**
- Evidence: `backend/core/security.py:204-233` makes every authenticated call go through `team_service` over HTTP. No test fixture stubs it or pins `USE_MOCK_DATA`.
- Impact: the same commit passes or fails depending on the machine, and authorization tests "fail closed" with 503 instead of checking the actual 401/403 logic.
- Fix: add a shared fixture that patches `is_session_token_revoked` / `resolve_session_identity` (or uses an in-memory team store) and sets env vars explicitly. Run a separate integration suite against a disposable Supabase in compose.

**TEST-3 (P1) — `test/run_tests.sh` hides the backend suite.**
- Evidence: `test/run_tests.sh:9` (`set -e`), with the root suite run first at line 31.
- Impact: when the root suite fails, the backend suite never runs, so the failure count is under-reported.
- Fix: run both suites, collect the exit codes, and fail at the end. Or switch to pytest with a single invocation and add `pytest` and `pytest-cov` to a `requirements-dev.txt`.

**TEST-4 (P1) — Tests write to tracked data and audit files.**
- Evidence: `backend/core/audit.py:27-29` and `backend/routes/telemetry.py:20-22` hard-code `backend/data`. These files are tracked in git: `audit_traces.jsonl`, `crash_reports.jsonl`, `*_sync.json`, `supabase_fallback/patient_records.json`, `revoked_tokens.json`, `hospital_accounts.json`, `user_invites.json`. `.gitignore:60-61` ignores only the lock files and rotated audit files.
- Impact:
  - Test runs pollute the repo and the audit trail.
  - Clinical-shaped data and audit logs live in VCS.
  - Tests can interfere with each other.
- Fix:
  - Make `DATA_DIR` configurable (env var) and point tests at a temp directory.
  - `git rm --cached` everything under `backend/data/`, ship seeds from `db/seeds` instead, and add `backend/data/` to `.gitignore`.

**TEST-5 (P1) — Critical guarantees lack tests or have failing tests.**
- Evidence: payment idempotency, refunds, webhooks, team RBAC, and patient-A→patient-B negative tests are absent. The double-booking race test fails (`test/test_concurrent_booking.py`, all requests return 422).
- Impact: core money and safety invariants are unverified.
- Fix: add focused negative tests for each flow in section 5, starting with cross-tenant reads/writes on every `{hospital_id}` route, patient IDOR checks, and duplicate payment submission.

**TEST-6 (P2) — The load test runs in the unit suite and fails.**
- Evidence: `test/test_load_100_users.py:151` (100 threads with a TestClient).
- Impact: flaky, and it doesn't reflect production (single process, no nginx/uvicorn workers).
- Fix: move it to a separate perf job (k6 or Locust against the compose stack) with SLOs.

### Deployment and Infrastructure

**OPS-1 (P0) — No TLS or HSTS at the edge; PHI travels over plain HTTP.**
- Evidence:
  - `infra/nginx.conf:2` (`listen 5173`, no `ssl`).
  - `infra/docker-compose.yml:72-75`: GoTrue uses `http://` URLs and `sslmode=disable` (line 74).
  - HSTS is set only by the backend, and only when `APP_ENV` is exactly `production` (`backend/core/audit.py:195`).
- Impact: credentials, JWTs, and PHI are sniffable on the clinic Wi-Fi the design targets (`docker-compose.yml:4`). This is a HIPAA transmission-security failure.
- Fix: terminate TLS at nginx (443, modern ciphers, HSTS) or at a managed load balancer. Redirect HTTP to HTTPS. Use `wss`/`https` for all `*_URL` settings.

**OPS-2 (P0) — Production config requires Redis, but the stack doesn't provide it; config validation can be bypassed.**
- Evidence:
  - `backend/core/config.py:182` requires `redis://`, but compose defines no redis service.
  - `IS_PRODUCTION` is true only when `APP_ENV.lower() == "production"` (`config.py:50`). `prod`, `staging`, or a typo skips every check in `validate_production`.
- Impact: either the production compose deploy can't start, or someone sets `APP_ENV=prod` and runs with in-memory rate limits per worker, HTTP CORS origins, placeholder secrets, and no HSTS.
- Fix:
  - Add a `redis:7` service (with password, `127.0.0.1`/internal only, persistence off).
  - Make `APP_ENV` an enum: reject unknown values and treat anything other than `development`/`test` as production.

**OPS-3 (P1) — The pre-deploy validator disagrees with runtime validation.**
- Evidence: `scripts/validate_env.py:16-22` requires `CLINIC_ADMIN_EMAIL`, which doesn't exist in `Settings` or either `.env.example`. It doesn't check `MFA_ENCRYPTION_KEY`, `CORS_ORIGINS`, `RATE_LIMIT_STORAGE_URI`, `POSTGRES_PASSWORD`, `CLINICAL_WATERMARK_SECRET`, or `USE_MOCK_DATA`.
- Impact: the script blocks valid deploys or passes invalid ones. Operators will learn to ignore it.
- Fix: have the script import `core.config.Settings` and call `validate_production()` with `APP_ENV=production` forced, so there is one source of truth. Add a test for this.

**OPS-4 (P1) — `backend/.env` silently overrides orchestrator env vars.**
- Evidence: `backend/core/config.py:21-25` calls `load_dotenv(backend_env, override=True)` and then `load_dotenv()` searches from the CWD.
- Impact: a stale `.env` on a VM or bare-metal host overrides secrets injected by the platform (Vault/K8s), which leads to split-brain config and possibly dev secrets in production.
- Fix: never use `override=True`. In production, skip dotenv loading entirely (gate it on `APP_ENV`).

**OPS-5 (P1) — Multi-worker uvicorn with per-process state.**
- Evidence:
  - `backend/Dockerfile:37` uses `--workers ${WEB_CONCURRENCY:-2}`.
  - Admin alerts are kept in process memory (`services/supabase_service.py:37-59`).
  - The SSE stream (`main.py:268-281`) loops forever, never checks for client disconnect, and its `len(alerts) != last_count` check stops emitting once the list reaches `_MAX_ALERTS`.
  - JSON file stores use blocking `fcntl.flock` inside async handlers (`services/data_store.py:42-75`).
- Impact:
  - Admins see different alerts depending on which worker serves them.
  - SSE connections leak and block graceful shutdown.
  - Flock waits stall the event loop under load.
- Fix:
  - Move alerts to Redis pub/sub or the DB.
  - Check `await request.is_disconnected()` in the SSE loop and use an id cursor instead of a count.
  - Run file I/O through `anyio.to_thread`, or better, retire the JSON stores in favour of Postgres.

**OPS-6 (P1) — Client IP handling breaks rate limiting and audit attribution.**
- Evidence:
  - `backend/core/dependencies.py:14-15` trusts `X-Real-IP` from any caller.
  - nginx sets that header for `/api/` (`infra/nginx.conf:57`) but **not** for the SSE location (lines 63-71).
  - uvicorn runs without `--proxy-headers --forwarded-allow-ips`, so `request.client.host` (`core/audit.py:166`) is the nginx container's IP.
- Impact:
  - If the backend is reachable directly (dev, Vercel-style hosting, or any deployment without this nginx), anyone can spoof `X-Real-IP` to dodge the 5/min auth limit and brute-force OTP/passwords.
  - Audit logs record the proxy IP instead of the user's.
- Fix: in uvicorn, set `--proxy-headers --forwarded-allow-ips=<nginx subnet>`. Use `request.client.host` as the only key. Strip or overwrite `X-Real-IP`/`X-Forwarded-For` at the edge.

**OPS-7 (P1) — Crash-report ingestion lets anyone fill the disk.**
- Evidence:
  - `backend/routes/telemetry.py:38-47` has no auth and no `@limiter.limit`.
  - `schemas/telemetry.py:56-71`: `error_message`, `stack_trace`, `component_stack`, `url`, `incident_id`, `error_name`, `source`, `route` have no `max_length`.
  - Only some fields are scrubbed (`error_name`, `source`, `route`, `incident_id`, `user_action` are not).
  - The crash file is appended forever with no rotation (`telemetry.py:26-35`).
  - nginx allows up to 201 MB bodies (`nginx.conf:8`).
- Impact: an unauthenticated user can fill the disk, which takes down the audit log, booking stores, and the DB volume host. PHI can also be logged through the unscrubbed fields.
- Fix:
  - Add `max_length` to every field and a ~32 KB body cap for this route.
  - Add an IP rate limit (e.g. 10/min) and scrub every string field.
  - Use a `RotatingFileHandler` or ship reports to Sentry/OTel instead of a local file.

**OPS-8 (P1) — Audit trail is not reliable or tamper-evident.**
- Evidence:
  - `backend/core/audit.py:68-77`: a `RotatingFileHandler` on a shared file, used by N worker processes. Python's rotation is not multi-process safe, so entries are lost or clobbered on rotation.
  - The `threading.Lock` (line 31) only protects within one process.
  - The audit log sits on the same writable volume as the app (`/app/data`) and is not shipped anywhere.
  - `hospital_id` in the audit entry comes from client headers `X-Hospital-ID`/`X-Tenant-ID` (lines 123-128), not from the authenticated identity, and is echoed back unvalidated in a response header (line 194).
  - The 403 → admin-alert path (lines 171-181) has no throttle.
- Impact:
  - HIPAA §164.312(b) audit controls are not met: logs can be lost or forged.
  - Tenant attribution in logs can be spoofed.
  - An attacker can flood alerts.
- Fix:
  - Write audit events to an append-only store (a Postgres table with insert-only grants, or stdout → a log shipper → WORM/S3 Object Lock).
  - Take `hospital_id` from the verified token.
  - Validate or drop client-supplied IDs.
  - Rate-limit alerts.

**OPS-9 (P1) — No backups or disaster recovery.**
- Evidence: no `pg_dump` or backup service in compose or scripts. Data lives in Docker volumes `db_data`, `storage_data`, `recordings_data`, `backend_data` (`docker-compose.yml:11-21`), plus authoritative JSON files under `/app/data`. `README.md:23` and `db/README.md:100` admit backup/restore has never been tested.
- Impact: losing the disk or host means permanent loss of the EHR. Retention requirements can't be met.
- Fix: scheduled encrypted off-host backups (WAL-G/pgBackRest or `pg_dump` plus volume snapshots), with RPO/RTO targets and a quarterly restore drill. Include recordings and audit logs.

**OPS-10 (P1) — Vulnerable and dead dependencies.**
- Evidence: section 4; `backend/requirements.txt:34-41`.
- Fix:
  - Bump `certifi` to 2026.10.18 or later.
  - Remove `opentelemetry-api` (it isn't used) or upgrade to 1.45.2+.
  - Add `pip-audit` to CI.
  - Generate a hashed lock file (`pip-compile --generate-hashes` or `uv lock`).
  - Split dev dependencies (`ruff`, `pytest`, `coverage`) into `requirements-dev.txt`.

**OPS-11 (P2) — Container hardening and reproducibility.**
- Evidence:
  - Floating base tags (`backend/Dockerfile:6`, `infra/Dockerfile:22`); EOL `node:20` (`infra/Dockerfile:8`).
  - Single-stage image (`backend/Dockerfile:18`): build tools, ruff, and watchfiles end up in the runtime image.
  - The CMD uses `sh -c` (line 37), so signals may not reach uvicorn. There is no `exec` and no `--timeout-graceful-shutdown`.
  - The frontend nginx runs as root.
  - Compose sets no `read_only`, `cap_drop`, or `security_opt: no-new-privileges`, and no memory/CPU limits.
- Fix:
  - Pin images by digest.
  - Use a multi-stage build with `--require-hashes`.
  - Use exec-form `CMD ["uvicorn", …]` or gunicorn with `-k uvicorn.workers.UvicornWorker --graceful-timeout 30 --timeout 60 --max-requests 1000`.
  - Use `nginxinc/nginx-unprivileged`.
  - Add `cap_drop: [ALL]`, `read_only: true` with tmpfs, and resource limits.

**OPS-12 (P2) — Health probes disagree and have gaps.**
- Evidence:
  - The image HEALTHCHECK hits `/api/v1/health` (static, `backend/Dockerfile:33-34`), but compose overrides it with `/health/ready` (`docker-compose.yml:154-159`). `/health/ready` calls Supabase every 15 s.
  - The backend uses `depends_on` on `rest`/`kong` with only `service_started` (lines 128-131), and the lifespan aborts startup if the DB is not yet reachable (`main.py:69-72`). Startup therefore races and crash-loops.
  - `rest`, `auth`, `storage`, and `kong` have no healthchecks.
  - The frontend depends on `backend: service_started`, not `service_healthy`.
- Fix: add healthchecks to every service and use `service_healthy`. Retry the DB connection during startup with backoff. Keep liveness (`/health`) separate from readiness (`/health/ready`).

**OPS-13 (P2) — Gaps in the nginx and HTTP security posture.**
- Evidence:
  - `location /api/` defines its own `add_header` (`infra/nginx.conf:60`). nginx then drops the server-level `X-Content-Type-Options`/`X-Frame-Options`/`Referrer-Policy` headers for every API response.
  - No `Content-Security-Policy`, no `Permissions-Policy`, no HSTS.
  - `Connection 'upgrade'` is forced on every API request.
  - nginx timeouts are left at defaults, with no `proxy_read_timeout` for long AI/audio calls.
  - nginx allows 201 MB bodies, but the app has no per-route limit (`services/audio_manager.py:167-174` streams with no size cap).
  - The backend has no TrustedHost or GZip middleware.
  - Swagger `/docs` and `/openapi.json` are enabled in production (`main.py:82-97`). They are only reachable if the backend port is exposed.
- Fix:
  - Repeat the security headers inside each location (or use an `include` snippet), and add CSP and HSTS.
  - Use a `map $http_upgrade $connection_upgrade`.
  - Add per-location `client_max_body_size` (1 MB default; large only for upload routes) and enforce size caps in the app as well.
  - Disable docs in production (`docs_url=None`).

**OPS-14 (P2) — No metrics or tracing; logs are unstructured.**
- Evidence:
  - `main.py:55` uses `logging.basicConfig` with a plain-text format.
  - No request logs carry the trace ID.
  - No Prometheus/OTel exporter, no Sentry. `opentelemetry-api` is unused (a grep found no imports).
  - Trace IDs come from client `X-Trace-ID` without validation (`core/audit.py:116`).
- Impact: no error-rate or latency dashboards and no alerting. Incident response depends on SSH-ing in and grepping JSONL files.
- Fix:
  - Use JSON logs to stdout (structlog or python-json-logger) with `trace_id`, `hospital_id`, `user_id` (hashed), and `route` template (not the raw path).
  - Add OTel SDK auto-instrumentation (FastAPI + httpx) with an OTLP exporter and a `/metrics` endpoint.
  - Set up SLO alerts (5xx rate, p95 latency, readiness).
  - Validate the trace-ID format.

**OPS-15 (P2) — PII in logs.**
- Evidence:
  - Emails and phone numbers are logged in plain text: `services/notification_service.py:176,355`, `services/social_media_service.py:155` (logs the raw `resp.text` from Meta), `services/social_media_service.py:175` (`clean_phone`).
  - Audit entries record the raw `request.url.path`, which includes IDs (`core/audit.py:161`).
  - `telemetry.py:63` logs the client-supplied `url` and `error_name`.
- Fix: add a logging filter that runs `scrub_phi_pii` on every record. Log route templates and hashed identifiers.

**OPS-16 (P2) — The global exception handler can fail, and 500 responses lack CORS headers.**
- Evidence:
  - `main.py:143` calls `record_crash_report`, which **re-raises** on I/O errors (`routes/telemetry.py:35`). A full disk therefore turns every 500 into an unhandled crash in the handler.
  - The handler runs in `ServerErrorMiddleware`, outside `CORSMiddleware`, so browsers see an opaque CORS error instead of the incident ID.
  - Sync file I/O runs on the event loop.
- Fix: wrap crash and audit writes in try/except inside the handler. Add a CORS-aware error middleware or return the error from an inner middleware.

**OPS-17 (P2) — Insecure auth service defaults in compose.**
- Evidence: `docker-compose.yml:77-79`:
  - `GOTRUE_JWT_EXP: 604800` (7 days).
  - `GOTRUE_DISABLE_SIGNUP: "false"`.
  - `GOTRUE_MAILER_AUTOCONFIRM: "true"`.

  Also `ACCESS_TOKEN_EXPIRE_DAYS=7` (`config.py:66`).
- Impact: 7-day bearer tokens for PHI access, and open self-signup without email confirmation.
- Fix: access tokens of 15–60 minutes with refresh tokens; disable signup or require confirmation in production.

**OPS-18 (P3) — Config hygiene.**
- Evidence:
  - The root `.env.example:35` ships a realistic-looking `POSTGRES_PASSWORD=agastya_local_secure_pwd_2026`.
  - `int(os.getenv(...))` crashes with an unhelpful traceback on bad input (`config.py:66,75-77`).
  - `CLINICAL_WATERMARK_SECRET` has no length check (`config.py:166`).
  - `GOOGLE_APPLICATION_CREDENTIALS` defaults to a path relative to the CWD (`config.py:118`).
  - The Kong declarative config applies no `key-auth`/ACL plugins even though they are enabled (`kong.yml`, `docker-compose.yml:113`). Any container on `clinic-network` can call PostgREST and GoTrue directly.
- Fix:
  - Use pydantic-settings for typed validation.
  - Leave the example password blank.
  - Require at least 32 bytes for the watermark secret.
  - Configure Kong `key-auth`/ACL, or drop Kong and use network policies.

**OPS-19 (P3) — `vercel.json` deploys the frontend demo only.**
- Evidence: `vercel.json`.
- Impact: the "free URL" has no backend. Make sure no real PHI is entered (the README already warns about this). Security headers are not set on Vercel.
- Fix: add a `headers` block (CSP, HSTS, X-Frame-Options) to `vercel.json`.

## 7. Production Deployment Checklist

**Gate 0 — must pass before go-live**
- [ ] CI pipeline (GitHub Actions) runs both suites hermetically, plus `ruff check` / `ruff format --check`, `pip-audit`, a coverage threshold (≥ 75%, and ≥ 90% on `core/security.py`, `routes/billing.py`, `services/team_service.py`), `docker build`, and a container smoke test. Merges are blocked on red. (TEST-1/2/3)
- [ ] All 394 tests green. Tests stop writing to `backend/data`, and `backend/data/` is removed from git. (TEST-4)
- [ ] New tests for cross-tenant access (every `{hospital_id}` route), patient IDOR, payment idempotency (with an `Idempotency-Key` implemented), team RBAC, and the booking race. (TEST-5)
- [ ] TLS terminated at the edge, HSTS on, HTTP redirects to HTTPS, internal DB `sslmode=require` where it crosses hosts. (OPS-1)
- [ ] Redis provisioned. `APP_ENV` is a strict enum. `validate_env.py` calls `Settings.validate_production()`. Production starts fail-fast on bad config. (OPS-2/3)
- [ ] Encrypted off-host backups for Postgres, storage, recordings, and audit logs, with a restore drill performed and documented. (OPS-9)
- [ ] Audit log in an append-only store, tenant taken from the token, multi-process safe. (OPS-8)

**Gate 1 — high priority**
- [ ] `certifi` ≥ 2026.10.18. Remove or upgrade `opentelemetry-api`. Hashed lock file. Dev dependencies split out. (OPS-10)
- [ ] uvicorn `--proxy-headers --forwarded-allow-ips`. Rate limit keyed on the trusted client IP. (OPS-6)
- [ ] Telemetry endpoint: size caps, rate limit, rotation, or ship to Sentry. (OPS-7)
- [ ] No `override=True` dotenv loading in production. (OPS-4)
- [ ] Alerts and SSE moved to shared state, with disconnect handling. JSON stores off the event loop or migrated to Postgres. (OPS-5)
- [ ] Short-lived access tokens. GoTrue signup and autoconfirm off. (OPS-17)

**Gate 2 — hardening and operability**
- [ ] Images pinned by digest. Multi-stage build. Non-root nginx. `cap_drop`, `read_only`, and resource limits. Exec-form CMD with a graceful-shutdown timeout (or gunicorn+UvicornWorker). (OPS-11)
- [ ] Healthchecks on every service, `service_healthy` dependencies, DB retry with backoff on startup. (OPS-12)
- [ ] nginx: security headers repeated in every location, CSP/HSTS, per-route body limits, proxy timeouts. Swagger disabled in production. (OPS-13)
- [ ] JSON structured logs to stdout, OTel traces and metrics, dashboards and SLO alerts (5xx, p95, readiness, disk usage). (OPS-14)
- [ ] PII scrubbing filter on all loggers. (OPS-15)
- [ ] Exception handler cannot fail on I/O. CORS headers on 5xx. (OPS-16)
- [ ] Log rotation and retention policy for all files under `/app/data`. Disk-usage alerting.
- [ ] Load or perf test against the deployed stack, with SLOs documented. (TEST-6)

## 8. Notes on Actions Taken

- Installed `coverage 7.18.0` and `pip-audit 2.10.1` (plus their dependencies) into `backend/venv` only. No project source files were changed.
- Before the coverage run I backed up `backend/data/audit_traces.jsonl` and `backend/data/crash_reports.jsonl`, and restored them afterwards. The earlier plain test runs had already appended test entries to these tracked files, as every test run does (see TEST-4). Those appends could not be separated from entries already there from other sessions, so they remain.
- Temporary files (CA bundle, backups, `.coverage`) were deleted. The test logs are kept next to this report.
