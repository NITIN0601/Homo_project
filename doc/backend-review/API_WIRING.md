# Production-Readiness Review — API Design & Frontend↔Backend Wiring

**Project:** `Homo_project` (FastAPI backend `backend/`, React frontend `frontend/src`)
**Scope:** REST design, endpoint inventory, per-dashboard wiring (Super Admin / Admin / Patient / Public-Shared), contract drift, missing endpoints, DTO leakage.
**Method:** Static read of `backend/main.py`, `backend/routes/*.py`, `backend/schemas/*.py`, `backend/core/{openapi,security,config}.py`, relevant `backend/services/*`, and every frontend HTTP call site (`frontend/src/core/api/**`, `frontend/src/domains/*/api/**`, plus direct `apiFetch`/`fetch` usages in pages/stores). No project files were modified.

---

## 1. Executive summary

* **113 route registrations** (incl. aliases) are mounted under `/api/v1` (`main.py:306`), plus a legacy rewrite middleware that maps `/api/*` → `/api/v1/*` (`main.py:310-321`).
* **The production configuration disables most of the dashboards.** `Settings.validate_production()` refuses to boot with `USE_MOCK_DATA=true` (`core/config.py:180-181`), and **~30 handlers return 503 whenever `USE_MOCK_DATA` is false**. These include invoices, orders, appointment status changes, visit summaries, patient timelines, patient records, inventory writes, registration, OTP, Google sign-in and AI parsing. In production, Admin billing/inventory/appointment-status and the whole Patient records/invoices/orders experience **cannot work** (API-1).
* **Patient portal:** about half of its actions are frontend-only or demo-only. Payments, orders, order tracking, profile edits and prescription upload never reach the backend. Patient appointment cancel calls an admin-only endpoint (403) (API-3). The "resend confirmation email" button calls an admin-only endpoint (API-15).
* **Super Admin dashboard** is the best-wired. All 11 client functions match their backend handlers. The gaps are missing capabilities: no audit-log viewer, no usage metrics, no tenant restore and no platform-user management.
* **Contract hygiene is weak:**
  * Only 5 of 113 routes declare `response_model`.
  * Only 3 request models use `extra="forbid"`.
  * 10 handlers accept raw `dict` bodies.
  * List endpoints return bare arrays with no totals.
  * There are 4+ success envelopes and 3 error envelopes.
  * The frontend sends `X-Idempotency-Key`, but the backend ignores it.
* **Data-exposure issues:**
  * Public doctor endpoints return raw roster records (`licenseId`, private email/phone, `calendarId`) (API-6).
  * `POST /visit-summaries` returns the **entire** visit-summary store for all patients and tenants (API-2). This is reachable in mock/demo deployments.
  * `/admin/alerts`, `/sync/status` and `/health/detailed` give every hospital admin platform-wide data (API-5).
  * `/whatsapp/register-admin` writes one **global** plaintext credential file that any tenant admin can overwrite, and echoes the token back (API-4).

### Wiring counts per dashboard

| Dashboard | WIRED (of which prod-503 † / unused by UI) | MISMATCH | FRONTEND-ONLY | BACKEND-ONLY |
|---|---|---|---|---|
| Public / Shared | 23 (5 † / 3 unused) | 4 | 1 | 12 |
| Patient | 5 (4 † / 4 unused) | 2 | 5 | 4 |
| Admin | 35 (9 † / 4 unused) | 7 | 3 | 15 |
| Super Admin | 11 (0 † / 2 unused) | 0 | 0 | 3 |
| **Total** | **74** | **13** | **9** | **34** |

† = the method, path and payload match, but the backend handler returns **503 when `USE_MOCK_DATA=false`**. That is always the case in production (`core/config.py:180`).

### Findings by severity

| Severity | Count | IDs |
|---|---|---|
| P0 blocker | 1 | API-1 |
| P1 high | 13 | API-2, 3, 4, 5, 6, 9, 11, 12, 15, 18, 20, 28, 29 |
| P2 medium | 18 | API-7, 8, 10, 13, 14, 16, 17, 19, 21, 22, 25, 26, 27, 30, 31, 34, 35, 37 |
| P3 low | 5 | API-23, 24, 32, 33, 36 |

---

## 2. Global API characteristics

| Aspect | Observation | Evidence |
|---|---|---|
| Versioning | All routers are mounted once under `/api/v1`. Unversioned `/api/*` is silently rewritten by a middleware that scans every route on every request. There is no deprecation header. The version string `2.0.0` is hard-coded in 3 places. | `main.py:306`, `main.py:310-321`, `main.py:96`, `main.py:205` |
| Auth model | Bearer JWT (HS256). Dependencies: `get_current_user`, `get_current_user_optional`, `require_admin_role`, `require_super_admin_role`, `require_permission(perm)`. Clinical routes parse `Authorization` by hand instead. | `core/security.py:189-311`; `routes/clinical_records.py:205-215, 335-340, 535-543` |
| Mock-mode bypass | In mock mode, `require_permission` lets any `admin` through regardless of permissions. Token revocation is checked only in mock mode inside `verify_access_token` (prod uses `ensure_token_active`). | `core/security.py:285-286`, `core/security.py:171-173`, `core/security.py:221-233` |
| Error envelope | (a) `{"detail": str}` from `HTTPException`; (b) `{"detail": [ {type,loc,msg,input,...} ]}` for 422; (c) `{"detail","incident_id","message"}` for 500; (d) `{"detail","retry_after": <limit string>}` for 429. | `main.py:103-176`; `core/dependencies.py:21-28` |
| Success envelope | `{"status":"success",...}`, `{"success":true,...}`, `{"status":"created"}`, `{"status":"updated"}`, `{"status":"deleted"}`, `{"status":"recorded"}`, bare arrays and bare dicts. The frontend's `ApiResponse<T>` contract (`core/api/contracts/ApiResponse.ts`) is never used. | throughout routes |
| Pagination | `limit`/`offset` exist only on `/appointments`, `/consultation-invoices`, `/orders`, `/inventory` and `/hospitals/{id}/inventory`, and they return bare arrays (no `total`, no `next`). Every other list is unbounded. The frontend's `PaginatedResult<T>` is unused. | `scheduling.py:534-535`; `billing.py:44-45,174-175`; `dispensary.py:32-33,58-59`; `core/api/contracts/Pagination.ts` |
| Idempotency | The frontend can send `X-Idempotency-Key` (`httpClient.ts:53-58`). The backend has **no** reader for it (grep: 0 hits in `backend/`). | — |
| Validation strictness | Only `PatientFeedbackCreate`, `HolidayCalendarSchema` and `HospitalLLMSchema` use `extra="forbid"`. `WhatsAppRegisterRequest` uses `extra="allow"`. Emails are plain `str` (no `EmailStr`) and most strings have no `max_length`. | `schemas/feedback.py:7`, `schemas/hospital.py:13`, `core/llm_config.py:10`, `schemas/communications.py:23` |
| Raw `dict` bodies (10) | `POST /visit-summaries`, `PUT /social/{id}`, `POST /social/{id}/instagram/send`, `POST /onboard`, `PUT /super-admin/hospitals/{id}`, `PUT /hospitals/{id}/ai-governance` (`request.json()`), `PUT /doctors/{id}` and its super-admin alias, `PUT /hospitals/{id}/customization`, `PATCH /hospitals/{id}/features` (`dict[str,bool]`) | `clinical_records.py:408`; `communications.py:97,122`; `hospital.py:204,302,411-413,450,548,686` |
| Response models | Only 5 routes declare one: `/ai/providers`, `/scheduling/availability`, `/scheduling/continuity-preference`, `/appointments/{id}/available-doctors` and `/hospitals/{id}/google-reviews`. | `clinical_records.py:85`; `scheduling.py:154,500,614`; `google_reviews.py:11` |
| Blocking I/O in `async def` | The JSON-file datastore (`load_json`/`save_json` with `fcntl.flock`) is called from async handlers. `with _booking_lock:` blocks on an OS-level flock. Telemetry appends to a file synchronously. | `services/data_store.py:53-75,92,123`; `scheduling.py:65,345,575,593,639,678,743,756`; `telemetry.py:26-35` |
| Sync handlers | `def list_currency_options` (runs in the threadpool, which is fine) | `hospital.py:183-185` |
| OpenAPI | Custom builder adds BearerAuth and synthetic examples, **including example credentials**. Docs are enabled by default with no prod guard. | `core/openapi.py:142-227` (credentials at :197-202) |

---

## 3. Full endpoint inventory (all under `/api/v1`)

Auth legend: **PUB** = no auth · **OPT** = optional bearer · **AUTH** = any valid bearer · **ADM** = admin or super_admin · **SA** = super_admin · **PERM:x** = tenant permission (super_admin is allowed when noted with `+SA`) · **MAN** = Authorization header parsed manually · **RL** = rate-limited.
"503-prod" = the handler raises 503 when `USE_MOCK_DATA` is false. "always-503" = a stub.

### 3.1 System (`main.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Pag. | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 1 | GET | /health/ready | main.py:191 | PUB | – | dict | 200/503 | – | readiness |
| 2 | GET | /health | main.py:202 | PUB | – | dict | 200 | – | static version |
| 3 | GET | /health/detailed | main.py:208 | ADM | – | dict | 200/401/403 | – | config booleans exposed to **any tenant admin** |
| 4 | GET | /config/status | main.py:224 | SA | – | dict | 200 | – | |
| 5 | GET | /sync/status | main.py:238 | ADM | – | dict | 200 | – | platform-wide, not tenant-scoped |
| 6 | POST | /sync/reconcile | main.py:249 | SA | – | dict | 200/503 | – | 503-prod |
| 7 | GET | /admin/alerts | main.py:256 | ADM | `limit` 1–100 | `{count,alerts}` | 200 | limit only | global in-memory list, per-worker |
| 8 | GET | /admin/alerts/stream | main.py:268 | ADM | – | SSE | 200 | – | header auth (EventSource can't send it); 3 s poll loop |
| 9 | DELETE | /admin/alerts | main.py:284 | SA | – | dict | 200 | – | |

### 3.2 Auth (`routes/auth.py`, prefix `/auth`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Notes |
|---|---|---|---|---|---|---|---|---|
| 10 | GET | /auth/session | auth.py:46 | AUTH | – | `{profile}` | 200/401 | `Cache-Control: no-store` |
| 11 | POST | /auth/login | auth.py:72 | PUB, RL | `LoginRequest` | mock `{status,token,profile}` / prod `{status:mfa_required\|mfa_setup_required, challenge_token, profile, secret?}` | 200/401/422/429/503 | shape differs by mode (`services/team_service.py:513-518`) |
| 12 | POST | /auth/admin-login | auth.py:93 | PUB, RL | `LoginRequest` | + `portal` | 200/401/403/503 | **unused by the frontend** |
| 13 | POST | /auth/google | auth.py:121 | PUB, RL | `GoogleAuthRequest` | dict | 200/400/403/503 | 503-prod |
| 14 | POST | /auth/register | auth.py:150 | PUB, RL | `RegisterRequest` (no max lengths) | dict | 200/400/403/503 | 503-prod; returns 200, not 201 |
| 15 | POST | /auth/send-otp | auth.py:196 | PUB, RL | `SendOtpRequest` | `{status,message,expires_in_seconds}` | 200/400/503 | 503-prod |
| 16 | POST | /auth/verify-otp | auth.py:215 | PUB, RL | `VerifyOtpRequest` | `{valid}` | 200/400/503 | 503-prod |
| 17 | POST | /auth/invite | auth.py:230 | ADM | `InviteUserRequest` | dict | 200/403/404/422/502/503 | not rate-limited; patient invite is 503-prod (:254-255) |
| 18 | POST | /auth/accept-invite | auth.py:337 | PUB | `VerifyInviteRequest` | dict incl. `authenticator_secret` | 200/400/503 | **no rate limit** |
| 19 | POST | /auth/mfa/verify | auth.py:370 | challenge bearer, RL | `VerifyMfaRequest` | dict | 200/401/503 | |
| 20 | POST | /auth/accept-invite-google | auth.py:394 | PUB | `AcceptGoogleInviteRequest` | dict | 200/400/503 | 503-prod; no rate limit |
| 21 | POST | /auth/logout | auth.py:417 | OPT | – | dict | 200/401/503 | |
| 22 | POST | /auth/refresh | auth.py:438 | AUTH (calls the dependency function directly) | – | `{status,token,token_type}` | 200/401/503 | no rate limit; 30-minute tokens (:463) |

### 3.3 Team (`routes/team.py`, prefix `/team`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Notes |
|---|---|---|---|---|---|---|---|---|
| 23 | GET | /team/permissions | team.py:47 | PERM:team.read+SA | – | `{permissions}` | 200/403 | |
| 24 | GET | /team/roles | team.py:54 | PERM:team.read+SA | `?hospital_id` | `{roles}` | 200/403/422/503 | unpaginated |
| 25 | POST | /team/roles | team.py:66 | PERM:roles.manage+SA | `CreateTenantRoleRequest` | `{role}` | **201**/422/503 | |
| 26 | GET | /team/members | team.py:87 | PERM:team.read+SA | `?hospital_id` | `{members}` | 200/503 | unpaginated; no member update/suspend/remove endpoint |
| 27 | GET | /team/invitations | team.py:99 | PERM:team.read+SA | `?hospital_id` | `{invitations}` | 200/503 | no revoke endpoint |
| 28 | POST | /team/invitations/{id}/resend | team.py:111 | PERM:team.manage+SA, RL | – | dict | 200/404/409/502/503 | |

### 3.4 Scheduling (`routes/scheduling.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Pag. | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 29 | GET | /hospitals/{id}/booking-policies | scheduling.py:135 | OPT | – | dict | 200/404/503 | – | |
| 30 | GET | /scheduling/availability | scheduling.py:154 | PUB | `hospital_id,date,days≤3,doctor_id` | `SchedulingAvailabilityResponse` ✓ | 200/404/422/503 | – | |
| 31 | GET | /geo/detect | scheduling.py:184 | PUB | headers | dict | 200 | – | trusts `X-Forwarded-For`; guesses timezone |
| 32 | GET | /calendar/holidays | scheduling.py:235 | PUB (tenant from headers) | `year,month` | dict | 200/404/409/502 | – | |
| 33 | POST | /calendar/holidays/sync | scheduling.py:264 | PERM:appointments.manage+SA | `year` | dict | 200/403/502 | – | returns `storage_file` (internal) |
| 34 | GET | /calendar/check-date | scheduling.py:295 | PUB | `date` | dict | 200/502 | – | |
| 35 | POST | /book-appointment | scheduling.py:316 | OPT | `BookAppointmentRequest` (no length limits) | dict incl. full record + provider delivery blobs | **201**/400/403/404/409/412/422/502/503 | – | not idempotent |
| 36 | GET | /scheduling/continuity-preference | scheduling.py:500 | OPT | query | `ContinuityPreferenceResponse` ✓ | 200/403/404 | – | |
| 37 | GET | /appointments | scheduling.py:532 | OPT | `limit≤200,offset,status` | bare list | 200 (unauth → `[]`) | offset | **GET writes**: mirrors Supabase rows to the local file (:540-545) |
| 38 | POST | /appointments | scheduling.py:561 | PERM:appointments.manage+SA | `DirectAppointmentCreateRequest` | record | 200/404/409/422/503 | – | should be 201 |
| 39 | PUT | /appointments/{id}/doctor | scheduling.py:591 | PERM:appointments.manage+SA | `AppointmentDoctorAssignment` | record | 200/404/409 | – | |
| 40 | GET | /appointments/{id}/available-doctors | scheduling.py:614 | PERM:appointments.read+SA | – | `AvailableConsultationSlot` ✓ | 200/404/422 | – | |
| 41 | PUT | /appointments/{id}/status | scheduling.py:630 | PERM:appointments.manage+SA | `AppointmentStatusUpdate` | record | 200/404/409/**503-prod** | – | |
| 42 | GET | /blocked-dates | scheduling.py:659 | OPT | `hospital_id` | list | 200 (unauth/no-perm → `[]`) | none | |
| 43 | POST | /blocked-dates | scheduling.py:675 | PERM:appointments.manage+SA | `list[BlockedCalendarDateRequest]` (bulk upsert) | list | 200/404/409/422 | – | |
| 44 | DELETE | /blocked-dates/{id} | scheduling.py:741 | PERM | – | list (whole tenant list) | 200/404 | – | not 204 |
| 45 | PATCH | /blocked-dates/{id} | scheduling.py:753 | PERM | `BlockNoticeUpdate` | list | 200/404 | – | |

### 3.5 Clinical & AI (`routes/clinical_records.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Notes |
|---|---|---|---|---|---|---|---|---|
| 46 | GET | /ai/providers | :85 | PERM:clinical.records.manage | – | `AIProviderCatalog` ✓ | 200 | |
| 47 | POST | /ai/parse-homeopathy | :94 | PERM + JSON-only guard | `TextParseRequest` | dict | 200/400/415/500/503-prod | **ignores the input text** (:110-113) |
| 48 | POST | /upload/check-file-hash | :128 | PERM | `FileHashRequest` | dict | 200/400/409 | works in prod |
| 49 | POST | /patient-records | :156 | PERM | `PatientRecordCreate` (accepts client file paths) | dict | 200/500/503-prod | no patient/hospital id stored |
| 50 | GET | /patient-records | :189 | MAN | `view=mobile\|admin` | `{status,view,count,records}` | 200/401/403/500/503-prod | unpaginated |
| 51 | POST | /ai/upload-and-parse-audio | :286 | PERM, RL | multipart | – | always-503 | |
| 52 | GET | /recordings/{id}/verify-watermark | :306 | PERM | – | – | always-503 | |
| 53 | GET | /recordings/{id} | :314 | PERM | – | – | always-503 | |
| 54 | DELETE | /recordings/{id} | :322 | PERM | – | – | always-503 | |
| 55 | GET | /visit-summaries | :376 | AUTH | – | `{patientId: file}` map | 200/403/503-prod | unbounded map |
| 56 | POST | /visit-summaries | :407 | MAN | **raw `dict`** | `{status, record: <ENTIRE STORE>, followup_dispatch}` | 200/400/401/403/503-prod | see API-2 |
| 57 | GET | /patients/{id}/visits | :439 | MAN | – | dict | 200/401/403/404/503-prod | |
| 58 | GET | /remedies/prescribed/{id} | :451 | MAN | – | list | 200/401/403/503-prod | |
| 59 | POST | /patients/{id}/upload-prescription | :460 | MAN | multipart | – | always-503 | |
| 60 | POST | /ai/jev-classify | :473 | PERM | `TypeSafeJevClassifyRequest` | dict | 200/503-prod | |
| 61 | POST | /ai/jev-repertorize | :494 | PERM | `JevRepertorizeRequest` | dict | 200/503-prod | |
| 62 | POST | /prescriptions/upload | :532 | MAN | multipart | – | always-503 | alias of #59 |

### 3.6 Dispensary (`routes/dispensary.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Pag. | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 63 | GET | /hospitals/{id}/inventory | :29 | PERM:inventory.read+SA | `limit≤500,offset` | bare list | 200/403/503 | offset | the prod path |
| 64 | GET | /inventory | :55 | OPT | `limit,offset` | bare list | 200/403/503-prod | offset | legacy |
| 65 | PUT | /inventory/{id} | :82 | PERM:inventory.manage+SA | `UpdateInventoryItemRequest` | item | 200/403/404/503-prod | – | field names drift (API-13) |
| 66 | POST | /inventory/{id}/restock | :105 | PERM:inventory.manage+SA | `RestockRequest?` | `{success,item}` | 200/404/503-prod | – | non-idempotent increment |

### 3.7 Billing & orders (`routes/billing.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Pag. | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 67 | GET | /consultation-invoices | :42 | OPT | `limit≤200 (default 50),offset` | bare list | 200/503-prod | offset | |
| 68 | POST | /consultation-invoices | :60 | PERM:billing.manage+SA | `CreateConsultationInvoiceRequest` | record | 200/403/404/409/422/503-prod | – | timestamp-ms ID (:70) |
| 69 | PUT | /consultation-invoices/{id} | :133 | PERM:billing.manage+SA | `UpdateConsultationInvoiceRequest` | record | 200/403/404/409/503-prod | – | PUT with PATCH semantics |
| 70 | POST | /validate-payment | :159 | **PUB** | `PaymentValidateRequest` (card PAN) | dict | 200 | – | no auth, no rate limit |
| 71 | GET | /orders | :172 | OPT | `limit,offset` | bare list | 200/503-prod | offset | |
| 72 | POST | /orders/create | :190 | AUTH | `CreateOrderRequest` | dict | 200/403/409/503-prod | – | verb in path |
| 73 | POST | /orders | :191 | AUTH | same | same | same | – | alias |
| 74 | GET | /consultation-invoices/{id}/export | :248 | PERM:billing.read+SA | – | text/html | 200/403/404/503-prod | – | patients excluded |
| 75 | GET | /logistics/track/{id} | :331 | AUTH | – | dict | 200/403/404/503-prod | – | |

### 3.8 Communications (`routes/communications.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Notes |
|---|---|---|---|---|---|---|---|---|
| 76 | POST | /email/send | :30 | ADM | `EmailNotificationRequest` | dict | 200 | `body` ignored; always reports "delivered" |
| 77 | POST | /whatsapp/register-admin | :47 | ADM | `WhatsAppRegisterRequest` (extra=allow) | `{config}` echoes `accessToken` | 200 | global file, never read |
| 78 | POST | /whatsapp/send-message | :60 | ADM | `WhatsAppMessageRequest` | dict | 200 | `message` ignored |
| 79 | GET | /social/{id}/profiles | :83 | PUB | – | dict | 200 | |
| 80 | PUT | /social/{id} | :94 | ADM | raw dict | dict | 200/403/404 | |
| 81 | POST | /social/{id}/instagram/send | :119 | ADM | raw dict | dict | 200/400/403 | |

### 3.9 Hospital & doctor tenancy (`routes/hospital.py`)

| # | Method | Path | Handler | Auth | Request | Response | Codes | Notes |
|---|---|---|---|---|---|---|---|---|
| 82 | GET | /currency-options | :183 | PUB | – | catalog | 200 | sync `def` |
| 83 | PUT | /super-admin/hospitals/{id}/customization-policy | :188 | SA | `AdminCustomizationPolicyRequest` | dict | 200/404/422 | |
| 84 | POST | /onboard?target= | :202 | ADM | raw dict | service dict | 200/400/403/422/503 | RPC-style |
| 85 | POST | /super-admin/onboard-hospital | :253 | SA | `HospitalOnboardRequest` | **raw hospital record** | 200/400 | API-8 |
| 86 | PUT | /super-admin/hospitals/{id}/features | :271 | SA | `HospitalFeaturesUpdateRequest` | dict | 200/404/422 | |
| 87 | PUT | /super-admin/hospitals/{id} | :299 | SA | raw dict (arbitrary key merge) | `_public_hospital` | 200/400/404/422 | mass assignment |
| 88 | GET | /hospitals/{id}/ai-governance | :378 | ADM | – | dict | 200/403/404 | |
| 89 | PUT | /hospitals/{id}/ai-governance | :406 | ADM | `request.json()` | dict | 200/400/403/503-prod | |
| 90 | PUT | /super-admin/hospitals/{h}/doctors/{d} | :444 | **ADM** (not SA) | raw dict | raw doctor | 200/403/404/422 | path says super-admin |
| 91 | PUT | /doctors/{id} | :447 | ADM | raw dict | raw doctor | same | `doc.update(payload)` (:479) |
| 92 | DELETE | /super-admin/hospitals/{id} | :501 | SA | `permanent` | dict | 200/404 | no restore endpoint |
| 93 | DELETE | /super-admin/hospitals/{h}/doctors/{d} | :519 | ADM | `permanent` | dict | 200/403/404 | |
| 94 | DELETE | /doctors/{id} | :522 | ADM | `hospital_id?,permanent` | dict | 200/403/404 | |
| 95 | PUT | /hospitals/{id}/customization | :545 | ADM | raw dict | `_public_hospital` | 200/400/403/404/422 | |
| 96 | POST | /hospitals | :582 | SA | `HospitalCreateRequest` | `{status:"created",hospital}` | 200/400 | should be 201 |
| 97 | POST | /doctors | :596 | ADM | `DoctorCreateRequest` | `{status:"created",doctor}` (raw) | 200/400/403 | |
| 98 | GET | /hospitals | :613 | PUB | `active_only` | list `_public_hospital` | 200 | public caller may pass `active_only=false`; unpaginated |
| 99 | GET | /clinics | :614 | PUB | same | same | 200 | hidden alias |
| 100 | GET | /hospitals/active | :620 | PUB | headers | dict | 200/404 | |
| 101 | GET | /hospitals/{id} | :637 | PUB | – | `_public_hospital` | 200/404 | |
| 102 | GET | /clinics/{id} | :638 | PUB | – | same | 200/404 | alias |
| 103 | GET | /hospitals/{id}/doctors | :648 | PUB | `active_only` | **raw doctor records** | 200 | API-6 |
| 104 | GET | /doctors | :654 | PUB | `hospital_id?,active_only` | **raw, cross-tenant** | 200 | API-6 |
| 105 | GET | /doctors/{id} | :663 | PUB | – | **raw** (also matches `licenseId`) | 200/404 | API-6 |
| 106 | GET | /hospitals/{id}/features | :672 | PUB | – | dict | 200/404 | |
| 107 | PATCH | /hospitals/{id}/features | :683 | ADM | `dict[str,bool]` | dict | 200/403/404/422 | |

### 3.10 Feedback, reviews, telemetry

| # | Method | Path | Handler | Auth | Request | Response | Codes | Notes |
|---|---|---|---|---|---|---|---|---|
| 108 | POST | /feedback | feedback.py:71 | AUTH (patient), RL | `PatientFeedbackCreate` (forbid ✓) | DTO ✓ | **201**/403/404/422/503 | best-designed endpoint |
| 109 | GET | /feedback | feedback.py:106 | ADM | `hospital_id` | list DTO | 200/403/404/422/503 | unpaginated |
| 110 | PATCH | /feedback/{id} | feedback.py:120 | ADM | `FeedbackStatusUpdate` | DTO | 200/404 | |
| 111 | DELETE | /feedback/{id} | feedback.py:138 | ADM | – | `{status:"deleted"}` | 200/404 | hard delete |
| 112 | GET | /hospitals/{id}/google-reviews | google_reviews.py:11 | PUB, RL | – | `GooglePlaceReviews` ✓ | 200/404/503 | |
| 113 | POST | /telemetry/report | telemetry.py:38 | **PUB** | `CrashReportPayload` | dict | 200/500 | no rate limit; sync file write |

---

## 4. Per-dashboard wiring matrices

Frontend transport: `apiFetch(path)` = `coreFetch(BASE=VITE_BACKEND_URL ?? "/api/v1", path)` (`core/api/client/httpClient.ts:109`, `core/config/env.ts:23`). `serverFetch` and raw `fetch` use **no base** (`httpClient.ts:108`).
`USE` = `!USE_MOCK_DATA`. Mock mode is the **default in dev** when `VITE_USE_MOCK_DATA` is unset (`core/config/env.ts:6-12`). In mock mode most services short-circuit to local/demo data (`demoScheduling.ts`, `demoTeamService.ts`, `frontend/src/mocks/*`, `app/store/appInitialState.ts:159`).

### 4.1 Public / Shared (auth, tenant bootstrap, booking, shared background poll)

| # | Frontend function (file:line) | HTTP | Backend handler | Status | Notes |
|---|---|---|---|---|---|
| P1 | `authService.login` (iam-auth/api/authService.ts:21) | POST /auth/login | auth.py:72 | WIRED | handles `challenge_token` |
| P2 | `authService.verifyMfa` (authService.ts:39) | POST /auth/mfa/verify | auth.py:370 | WIRED | |
| P3 | `authService.register` (authService.ts:52), used in AppointmentConfirmationBanner.tsx:51 | POST /auth/register | auth.py:150 | WIRED † | 503 in prod |
| P4 | `authService.google` (authService.ts:99) | POST /auth/google | auth.py:121 | WIRED † | 503 in prod |
| P5 | `authService.acceptInvite` (authService.ts:88) | POST /auth/accept-invite | auth.py:337 | WIRED | |
| P6 | `authService.acceptInviteWithGoogle` (authService.ts:123) | POST /auth/accept-invite-google | auth.py:394 | WIRED † | |
| P7 | `authService.getSession` (authService.ts:152) | GET /auth/session | auth.py:46 | WIRED | |
| P8 | `authService.logout` (authService.ts:179) | POST /auth/logout | auth.py:417 | WIRED | |
| P9 | `authService.refresh` (authService.ts:166) | POST /auth/refresh | auth.py:438 | WIRED (unused) | never called → API-19 |
| P10 | `authService.sendOtp` (authService.ts:66) | POST /auth/send-otp | auth.py:196 | **MISMATCH** | client expects `{success}`; server returns `{status,message,expires_in_seconds}`; unused; 503 in prod |
| P11 | `authService.verifyOtp` (authService.ts:147) | POST /auth/verify-otp | auth.py:215 | WIRED † (unused) | |
| P12 | `fetchRemoteTenantConfig` (core/tenancy/configuration/tenantConfigService.ts:14) | GET /hospitals/{id} | hospital.py:637 | WIRED | |
| P13 | `fetchRemoteTenantDirectory` (tenantConfigService.ts:29) | GET /hospitals?active_only=true | hospital.py:613 | WIRED | |
| P14 | `loadCurrencyCatalog` (core/api/currencyCatalog.ts:16) | GET /currency-options | hospital.py:183 | WIRED | |
| P15 | `fetchGoogleReviews` (patient-engagement/api/googleReviewsService.ts:29) | GET /hospitals/{id}/google-reviews | google_reviews.py:11 | WIRED | |
| P16 | `hospitalService.hospitals.getFeatures` (tenant-governance/api/hospitalService.ts:7) | GET /hospitals/{id}/features | hospital.py:672 | WIRED (unused) | |
| P17 | `appointments.getBookingPolicies` (scheduling/api/schedulingService.ts:54) | GET /hospitals/{id}/booking-policies | scheduling.py:135 | WIRED | demo in mock mode |
| P18 | `appointments.getAvailability` (schedulingService.ts:94) | GET /scheduling/availability | scheduling.py:154 | WIRED | |
| P19 | `appointments.book` (schedulingService.ts:69) | POST /book-appointment | scheduling.py:316 | WIRED | client fields `phone` and `patient_id` are silently ignored |
| P20 | `appointments.checkContinuityPreference` (schedulingService.ts:100) | GET /scheduling/continuity-preference | scheduling.py:500 | WIRED | sends `identifier=""` when absent |
| P21 | `fetchPublicHolidays` (scheduling/api/holidayService.ts:110) | GET /calendar/holidays | scheduling.py:235 | WIRED | |
| P22 | poll `calendar.getBlockedDates` (useAppLifecycle.ts:91 → schedulingService.ts:119) | GET /blocked-dates | scheduling.py:659 | WIRED | |
| P23 | poll `appointments.getAll` (useAppLifecycle.ts:110 → schedulingService.ts:59) | GET /appointments?limit=200&offset= | scheduling.py:532 | WIRED | loops pages correctly |
| P24 | poll `apiFetch("/consultation-invoices")` (app/store/useAppLifecycle.ts:117) | GET /consultation-invoices | billing.py:42 | **MISMATCH** | no `limit`/loop → silently truncated to 50; 503 in prod |
| P25 | poll `apiFetch("/visit-summaries")` (useAppLifecycle.ts:127) | GET /visit-summaries | clinical_records.py:376 | WIRED † | unbounded map |
| P26 | `communicationService.geo.detect` (patient-engagement/api/communicationService.ts:50) | GET **/api/geo/detect** via `serverFetch` (no base) | scheduling.py:184 via alias main.py:310 | **MISMATCH** | bypasses `VITE_BACKEND_URL`; depends on the legacy rewrite |
| P27 | `sendCrashReport` (core/observability/telemetry.ts:171,185) | POST **/api/v1/telemetry/report** (hard-coded, raw `fetch`/`sendBeacon`) | telemetry.py:38 | **MISMATCH** | ignores `VITE_BACKEND_URL`; breaks cross-origin |
| P28 | `auditService.log` (core/observability/auditClient.ts:67) | POST /audit-trail | **none** | **FRONTEND-ONLY** | 404 swallowed; every client audit event is lost |

**Backend-only (public):** `/health` (#2), `/health/ready` (#1), `/calendar/check-date` (#34), `/hospitals/active` (#100), `/clinics` (#99), `/clinics/{id}` (#102), `/hospitals/{id}/doctors` (#103), `GET /doctors` (#104), `GET /doctors/{id}` (#105), `/social/{id}/profiles` (#79), `/validate-payment` (#70), `/auth/admin-login` (#12) → **12**.

**Counts:**
* WIRED: 23 (P1–P9, P11–P23, P25). Of these, 5 are † (P3, P4, P6, P11, P25) and 3 are unused (P9, P11, P16).
* MISMATCH: 4 (P10, P24, P26, P27).
* FRONTEND-ONLY: 1 (P28).
* BACKEND-ONLY: 12.

### 4.2 Patient portal (appointments, records, invoices, orders, feedback)

| # | Frontend function / UI action | HTTP | Backend handler | Status | Notes |
|---|---|---|---|---|---|
| Pt1 | Cancel appointment: `cancelAppointment` (app/store/AppContext.tsx:339-344) → `appointments.updateStatus` (schedulingService.ts:82) | PUT /appointments/{id}/status | scheduling.py:630 | **MISMATCH** | requires `appointments.manage` → **403 for patients**; also 503 in prod. No patient-scoped cancel/reschedule endpoint exists. |
| Pt2 | `feedbackService.submit` (patient-engagement/api/feedbackService.ts:20), PatientFeedbackTab | POST /feedback | feedback.py:71 | WIRED | `recoveryStatus` alias OK |
| Pt3 | "Resend confirmation" `api.email.sendNotification` (scheduling/components/AppointmentConfirmationBanner.tsx:93) | POST /email/send | communications.py:30 | **MISMATCH** | admin-only → 403 for patients/guests; `body` ignored |
| Pt4 | Pay invoice: PayConsultationModal.tsx:65 → `paymentGatewayService.processPayment` (billing-finance/api/paymentGatewayService.ts:44) → local `submitConsultationPayment` | none | – | **FRONTEND-ONLY** | throws when the backend is enabled (:46-48). No patient payment endpoint (PUT invoice needs `billing.manage`). |
| Pt5 | Place medicine order: `placeOrder` local dispatch (AppContext.tsx:209), Cart/OrderMedicinePage | none | – | **FRONTEND-ONLY** | backend `/orders` is never called |
| Pt6 | Order history / tracking modal (mocks/orders.ts, AppContext state) | none | – | **FRONTEND-ONLY** | |
| Pt7 | `clinicalService.patient.uploadPrescription` (clinical-ehr/api/clinicalService.ts:47) | none (mock OCR) | (#59, #62 always-503) | **FRONTEND-ONLY** | |
| Pt8 | Profile edit `updatePatientMedicalFile` (AppContext.tsx:227) | none | – | **FRONTEND-ONLY** | no `/me` or patient profile endpoint |
| Pt9 | `dispensaryService.orders.create` (dispensary-pharmacy/api/dispensaryService.ts:6) | POST /orders/create | billing.py:190 | WIRED † (unused) | untyped `Record` payload |
| Pt10 | `dispensaryService.orders.trackShipment` (dispensaryService.ts:11) | GET /logistics/track/{id} | billing.py:331 | WIRED † (unused) | |
| Pt11 | `clinicalService.patient.getMedicalFile` (clinicalService.ts:42) | GET /patients/{id}/visits | clinical_records.py:439 | WIRED † (unused) | |
| Pt12 | `clinicalService.remedies.getPrescribed` (clinicalService.ts:9) | GET /remedies/prescribed/{id} | clinical_records.py:451 | WIRED † (unused) | |

The patient invoices and records tabs (PatientInvoicesTab, PatientRecordsTab, MedicalRecordsTab, VisitSummaryPage) render state filled by the shared poll (P24, P25). In production both endpoints return 503, so these tabs are empty.

**Backend-only (patient-facing):** `GET /orders` (#71), `POST /orders` alias (#73), `POST /prescriptions/upload` (#62), `POST /patients/{id}/upload-prescription` (#59) → **4**.

**Counts:**
* WIRED: 5 (Pt2, Pt9–Pt12). 4 are † and 4 are unused.
* MISMATCH: 2 (Pt1, Pt3).
* FRONTEND-ONLY: 5 (Pt4–Pt8).
* BACKEND-ONLY: 4.

### 4.3 Admin (hospital staff: doctors, scheduling, billing, dispensary, team, communications, clinical)

| # | Frontend function (file:line) | HTTP | Backend handler | Status | Notes |
|---|---|---|---|---|---|
| A1 | `tenantTeamService.permissions` (iam-auth/api/tenantTeamService.ts:36) | GET /team/permissions | team.py:47 | WIRED | demo service in mock mode |
| A2 | `.roles` (:41) | GET /team/roles | team.py:54 | WIRED | |
| A3 | `.createRole` (:48) | POST /team/roles | team.py:66 | WIRED | |
| A4 | `.members` (:59) | GET /team/members | team.py:87 | WIRED | |
| A5 | `.invitations` (:66) | GET /team/invitations | team.py:99 | WIRED | |
| A6 | `.resendInvitation` (:73) | POST /team/invitations/{id}/resend | team.py:111 | WIRED | |
| A7 | `authService.invite` (authService.ts:71), from TeamManagementTab and PatientInviteModal | POST /auth/invite | auth.py:230 | WIRED | patient invites are 503 in prod (:254) |
| A8 | `appointments.save` (schedulingService.ts:76), from AppContext.tsx:331 | POST /appointments | scheduling.py:561 | **MISMATCH** | `BookedAppointment.status` allows `"In Consultation"` (core/types/index.ts:337), which `DirectAppointmentCreateRequest` rejects (schemas/scheduling.py:62). `patientEmail` is optional in the frontend (index.ts:325) but required in the backend (schemas/scheduling.py:56). |
| A9 | `appointments.updateStatus` (schedulingService.ts:82), from AppContext.tsx:347 | PUT /appointments/{id}/status | scheduling.py:630 | WIRED † | admin cannot confirm/complete in prod |
| A10 | `appointments.assignDoctor` (:88), AppointmentsTab | PUT /appointments/{id}/doctor | scheduling.py:591 | WIRED | |
| A11 | `appointments.getAssignableDoctors` (:92) | GET /appointments/{id}/available-doctors | scheduling.py:614 | WIRED | |
| A12 | `calendar.saveBlockedDates` (:121), AppContext.tsx:275 | POST /blocked-dates | scheduling.py:675 | WIRED | `hospitalId` is optional in the frontend type (index.ts:436) but required in the backend |
| A13 | `calendar.deleteBlockedDate` (:125) | DELETE /blocked-dates/{id} | scheduling.py:741 | WIRED | |
| A14 | `calendar.updateBlockedDate` (:127) | PATCH /blocked-dates/{id} | scheduling.py:753 | WIRED | |
| A15 | Holiday sync (scheduling/components/CalendarPicker.tsx:103) | POST /calendar/holidays/sync | scheduling.py:264 | WIRED | |
| A16 | `invoices.create` (billing-finance/api/billingService.ts:12), AdminDashboard.tsx:460 | POST /consultation-invoices | billing.py:60 | WIRED † | |
| A17 | `invoices.update` (billingService.ts:19), AdminDashboard.tsx:532 | PUT /consultation-invoices/{id} | billing.py:133 | WIRED † | `paidAt` comes from `formatDateTime()` (not ISO). Frontend `patientUpiId`/`selectedBank` vs backend `customPatientUpi`/`bankName`. |
| A18 | `platform.getHospital` (hospitalService.ts:85), AdminDashboard.tsx:92 | GET /hospitals/{id} | hospital.py:637 | WIRED | |
| A19 | `platform.createDoctor` (hospitalService.ts:76), AdminDashboard.tsx:97 | POST /doctors | hospital.py:596 | WIRED | |
| A20 | `platform.updateDoctor` (hospitalService.ts:60), AdminDashboard.tsx:421 | PUT /super-admin/hospitals/{h}/doctors/{d} | hospital.py:444 | WIRED | admin uses a "super-admin" path (API-25) |
| A21 | `dispensaryService.inventory.getForHospital` (dispensaryService.ts:19), usePartnerInventory | GET /hospitals/{id}/inventory | dispensary.py:29 | WIRED | loops until an empty page (one extra request) |
| A22 | `inventory.update` (dispensaryService.ts:38) | PUT /inventory/{id} | dispensary.py:82 | **MISMATCH** | sends `stockQty/formulation/batchNumber`; server expects `stock/form/supplierBatch` → silently dropped; unused; 503 in prod |
| A23 | `inventory.restock` (:43) | POST /inventory/{id}/restock | dispensary.py:105 | WIRED † (unused) | |
| A24 | `inventory.getAll` (:33) | GET /inventory | dispensary.py:55 | WIRED † (unused) | |
| A25 | Inventory edits / requisition batch (`updateInventory` AppContext.tsx:234, useRequisitionBatch.ts) | none | – | **FRONTEND-ONLY** | inventory is `readOnly` in prod (AdminDashboard.tsx:274) |
| A26 | MobileWorkerPage parse (clinical-ehr/pages/MobileWorkerPage.tsx:164) | POST /ai/parse-homeopathy | clinical_records.py:94 | **MISMATCH** | server discards `text/provider/model` and returns a canned demo analysis (:110-113); 503 in prod |
| A27 | MobileWorkerPage save (:190) | POST /patient-records | clinical_records.py:156 | WIRED † | |
| A28 | MobileWorkerPage records (:227) | GET /patient-records?view=mobile | clinical_records.py:189 | WIRED † | |
| A29 | `processSecureImageUpload` (clinical-ehr/api/imageUploadPipeline.ts:138) | POST /upload/check-file-hash | clinical_records.py:128 | WIRED | |
| A30 | `listServerModelProviders` (clinical-ehr/api/modelProviders.ts:15) | GET /ai/providers | clinical_records.py:85 | WIRED | |
| A31 | AIGovernance load (app/admin/AIGovernance.tsx:37) | GET /hospitals/{id}/ai-governance | hospital.py:378 | WIRED | |
| A32 | AIGovernance save (AIGovernance.tsx:57) | PUT /hospitals/{id}/ai-governance | hospital.py:406 | WIRED † | |
| A33 | `feedbackService.list` (feedbackService.ts:28), CustomizationTab | GET /feedback | feedback.py:106 | WIRED | |
| A34 | `feedbackService.updateStatus` (:33) | PATCH /feedback/{id} | feedback.py:120 | WIRED | |
| A35 | `feedbackService.delete` (:48) | DELETE /feedback/{id} | feedback.py:138 | WIRED | |
| A36 | `hospitalService.hospitals.updateFeatures` (hospitalService.ts:10), CustomizationTab (non-super) | PATCH /hospitals/{id}/features | hospital.py:683 | WIRED | a duplicate copy exists in schedulingService.ts:133 |
| A37 | `platform.updateHospitalCustomization` (hospitalService.ts:111), CustomizationTab | PUT /hospitals/{id}/customization | hospital.py:545 | WIRED | a duplicate also exists in tenantConfigService.ts:39 (unused) |
| A38 | `whatsapp.registerAdminBusiness` (communicationService.ts:6) | POST /whatsapp/register-admin | communications.py:47 | WIRED (unused) | see API-4 |
| A39 | `whatsapp.sendMessage` (communicationService.ts:17) | POST /whatsapp/send-message | communications.py:60 | **MISMATCH** | `message` is ignored by the server (:70); unused |
| A40 | `clinicalService.ai.jevClassify` (clinicalService.ts:17) | POST /ai/jev-classify | clinical_records.py:473 | WIRED † (unused) | |
| A41 | `addVisitSummary` raw `fetch("/api/visit-summaries")` (app/store/AppContext.tsx:219) | POST /api/visit-summaries (alias) | clinical_records.py:407 | **MISMATCH** | **no Authorization header** → always 401. Body `{patientId, visit}` would be stored as a nested record (data_store.py:262). Mock-only path. |
| A42 | `clinicalService.visits.save` (clinicalService.ts:81) | POST /api/visit-summaries (serverFetch) | clinical_records.py:407 | **MISMATCH** | same nesting; no base URL; errors swallowed; unused |
| A43 | `clinicalService.visits.getAll` (clinicalService.ts:74) | GET /api/visit-summaries (serverFetch) | clinical_records.py:376 | **MISMATCH** | no base URL; errors swallowed; unused |
| A44 | Dispatches tab (dispensary-pharmacy/pages/DispatchesTab.tsx) | none | – | **FRONTEND-ONLY** | mock orders only |
| A45 | Clinical media / prescription upload (ClinicalMediaUploadModal, clinicalStorageService.ts:8) | none | – | **FRONTEND-ONLY** | demo placeholder URIs |

**Backend-only (admin-relevant):** `/health/detailed` (#3), `/sync/status` (#5), `GET /admin/alerts` (#7), `/admin/alerts/stream` (#8), `/consultation-invoices/{id}/export` (#74), `PUT /social/{id}` (#80), `/social/{id}/instagram/send` (#81), `POST /onboard` (#84), `/ai/jev-repertorize` (#61), `/ai/upload-and-parse-audio` (#51), `/recordings/*` (#52–54), `PUT /doctors/{id}` (#91) → **15** (the 3 recording routes are counted separately).

**Counts:**
* WIRED: 35. Of these, 9 are † (A9, A16, A17, A23, A24, A27, A28, A32, A40) and 4 are unused (A23, A24, A38, A40).
* MISMATCH: 7 (A8, A22, A26, A39, A41, A42, A43).
* FRONTEND-ONLY: 3 (A25, A44, A45).
* BACKEND-ONLY: 15.

### 4.4 Super Admin (platform, partners, hospital onboarding, governance)

| # | Frontend function (hospitalService.ts line) | HTTP | Backend handler | Status | Notes |
|---|---|---|---|---|---|
| SA1 | `platform.getEnvironmentStatus` (:21) | GET /config/status | main.py:224 | WIRED | |
| SA2 | `platform.listHospitals` (:82) | GET /hospitals?active_only= | hospital.py:613 | WIRED | the same endpoint is public (API-7) |
| SA3 | `platform.getHospital` (:85) | GET /hospitals/{id} | hospital.py:637 | WIRED | |
| SA4 | `platform.onboardHospital` (:24), SuperAdminDashboard.tsx:323 | POST /super-admin/onboard-hospital | hospital.py:253 | WIRED | payload keys match `HospitalOnboardRequest`; the response leaks the internal record (API-8) |
| SA5 | `platform.updateHospitalFeatures` (:38), SuperAdminDashboard and CustomizationTab.tsx:213 | PUT /super-admin/hospitals/{id}/features | hospital.py:271 | WIRED | |
| SA6 | `platform.updateHospital` (:50) | PUT /super-admin/hospitals/{id} | hospital.py:299 | WIRED | raw dict merge |
| SA7 | `platform.updateDoctor` (:60) | PUT /super-admin/hospitals/{h}/doctors/{d} | hospital.py:444 | WIRED | |
| SA8 | `platform.createDoctor` (:76) | POST /doctors | hospital.py:596 | WIRED | |
| SA9 | `platform.deleteHospital` (:88) | DELETE /super-admin/hospitals/{id}?permanent= | hospital.py:501 | WIRED | |
| SA10 | `platform.deleteDoctor` (:98) | DELETE /super-admin/hospitals/{h}/doctors/{d} or /doctors/{d} | hospital.py:519/522 | WIRED (unused) | |
| SA11 | `platform.createHospital` (:70) | POST /hospitals | hospital.py:582 | WIRED (unused) | |

**Backend-only:** `PUT /super-admin/hospitals/{id}/customization-policy` (#83), `POST /sync/reconcile` (#6), `DELETE /admin/alerts` (#9) → **3**.

**Counts:** WIRED 11 (2 unused), MISMATCH 0, FRONTEND-ONLY 0, BACKEND-ONLY 3.

In mock mode the Super Admin dashboard uses `getAllHospitalTenants()` and local state (SuperAdminDashboard.tsx:36-40, 151, 173, 274-275). That path is demo-only by design.

---

## 5. Findings

### API-1 — P0 — Production mode disables the core Admin and Patient dashboard APIs
* **Evidence:** `core/config.py:180-181` refuses to start in production with `USE_MOCK_DATA=true`. With it false, the following return 503:
  * invoices: `billing.py:49,65,138,253`
  * orders: `billing.py:179,195,336`
  * appointment status: `scheduling.py:636-640`
  * visit summaries / timelines / remedies: `clinical_records.py:380-384, 356-361, 364-369`
  * patient records: `clinical_records.py:160-161, 194-195`
  * inventory legacy and writes: `dispensary.py:62-63, 88-89, 111-112`
  * AI governance PUT: `hospital.py:421-422`
  * register / OTP / Google: `auth.py:127,156,202,221,398`
  * the clinical AI endpoints
* **Impact:** In production:
  * Admins cannot confirm, complete or cancel appointments.
  * Admins cannot issue or reconcile invoices, export invoices, or edit stock.
  * Patients see no invoices, no visit records and no orders, and cannot self-register.
  * The frontend has no capability check, so users hit raw 503s from the background poll every 15–20 s (`useAppLifecycle.ts:117,127,145`).
* **Fix:**
  * Implement durable, tenant-scoped repositories (Postgres/Supabase with RLS) for invoices, orders, appointments and visits.
  * Until then, publish a `GET /capabilities` endpoint (per tenant) and have the frontend hide or disable features.
  * Stop polling endpoints known to be unavailable.

### API-2 — P1 — `POST /visit-summaries` returns every patient's clinical file; untyped body; corrupt nesting
* **Evidence:**
  * `clinical_records.py:407-436` accepts `payload: dict[str, Any]` and returns `"record": saved`.
  * `services/data_store.py:256-266` `save_visit_summary` returns `current`, which is the **whole store, across all tenants**.
  * The frontend sends `{patientId, visit}` (`AppContext.tsx:222`, `clinicalService.ts:83`). The backend inserts the entire payload as the visit (`data_store.py:262`), so stored visits have the shape `{patientId, visit:{…}}`, which does not match `VisitSummaryRecord`.
* **Impact:** PHI disclosure to any staff caller (reachable in mock/staging deployments today, and in production once the 503 gate is lifted). The timeline data is also corrupted.
* **Fix:**
  * Define a `VisitSummaryCreate` model with `extra="forbid"` and a `patientId` path parameter (`POST /patients/{id}/visits`).
  * Return only the created visit DTO with 201.
  * Write an audit record (already present) plus the tenant id.

### API-3 — P1 — Patients cannot cancel or reschedule appointments
* **Evidence:**
  * The frontend `cancelAppointment` → `PUT /appointments/{id}/status` (`AppContext.tsx:339-344`, `schedulingService.ts:82`).
  * The backend requires `appointments.manage` (`scheduling.py:634`).
  * There is no patient-scoped route.
* **Impact:** The cancel button always fails for patients (403, or 503 in prod).
* **Fix:** Add `POST /me/appointments/{id}/cancel` and `.../reschedule`. Enforce ownership (`patientId == sub`), apply a cancellation-window policy, and make them idempotent.

### API-4 — P1 — Global, cross-tenant WhatsApp credential store with secret echo
* **Evidence:**
  * `communications.py:47-57` calls `save_whatsapp_config(req.model_dump())` and returns `"config": saved`.
  * `data_store.py:328-345` writes a single `whatsapp_settings.json` with no tenant key.
  * `schemas/communications.py:23` sets `extra="allow"`.
  * Nothing reads the file (grep: `get_whatsapp_config` has no callers).
* **Impact:** Any hospital admin can overwrite platform-wide config with arbitrary keys. Access tokens are stored in plaintext and returned in the response.
* **Fix:** Remove the endpoint, or move it to `PUT /hospitals/{id}/integrations/whatsapp` with a strict model, tenant scoping, secret encryption, and write-only secrets (never returned).

### API-5 — P1 — Platform-wide operational data exposed to every tenant admin
* **Evidence:**
  * `/admin/alerts`, `/admin/alerts/stream`, `/sync/status` and `/health/detailed` use `require_admin_role` (`main.py:208-281`).
  * `get_admin_alerts` returns a global in-memory list (`services/supabase_service.py:82-84`).
* **Impact:** Cross-tenant leakage of incident data and configuration posture. Alerts are also per-worker (they are lost and inconsistent behind multiple workers).
* **Fix:** Restrict to `require_super_admin_role`, or filter by `hospital_id`. Persist alerts in shared storage.

### API-6 — P1 — Public doctor endpoints leak internal roster fields and enumerate all tenants
* **Evidence:**
  * `hospital.py:648-669` return `list_doctors(...)` and `get_doctor(...)` raw.
  * The stored records contain `licenseId`, `email`, `phone`, `calendarId`, `availability` and `hospitalId` (checked in `data/doctors.json`).
  * `GET /doctors` with no `hospital_id` returns every tenant's doctors; `active_only=false` also returns deactivated ones.
  * `GET /doctors/{id}` also matches on `licenseId` (`services/doctor_service.py:80`).
  * By contrast, `/hospitals/{id}` sanitizes through `_public_doctor` (`hospital.py:111-121`). Note that `_public_doctor` itself still exposes `email`/`phone` without honouring `sharingPreferences.shareDirectEmail/Phone` (`hospital.py:90-94`).
* **Fix:**
  * Return `_public_doctor` DTOs on public routes and honour the sharing preferences.
  * Require `hospital_id` on the public list.
  * Move `active_only=false` behind admin auth.

### API-7 — P2 — Public tenant directory reveals deactivated tenants
* **Evidence:** `GET /hospitals?active_only=false` is unauthenticated (`hospital.py:613-617`).
* **Fix:** Ignore `active_only=false` unless the caller is a super admin.

### API-8 — P2 — Onboarding response returns the raw internal hospital record
* **Evidence:**
  * `hospital.py:266` → `onboarding_service.py:296-302` return `"hospital": created_hospital`. This includes `deployment.backendUrl/frontendUrl`, `llmConfig`, `featureLimits` and the raw `socialMedia` structure (`onboarding_service.py:158-177`).
  * `POST /hospitals` correctly uses `_public_hospital` (`hospital.py:592`).
* **Fix:** Serialize through an admin DTO and never return integration secrets.

### API-9 — P1 — Pagination is inconsistent, lossy, or missing
* **Evidence:**
  * Bare arrays with no `total` (`scheduling.py:557`, `billing.py:57,187`, `dispensary.py:79`).
  * The frontend calls `/consultation-invoices` without `limit` (`useAppLifecycle.ts:117`, `billingService.ts:8`), so results are **silently truncated to 50** (`billing.py:44`).
  * Unbounded lists: `/hospitals`, `/doctors`, `/feedback`, `/team/*`, `/visit-summaries` (the whole map), `/patient-records`, `/blocked-dates`.
  * `getForHospital` stops only on an empty page (`dispensaryService.ts:29`).
  * The frontend has a `PaginatedResult` contract that is never used (`core/api/contracts/Pagination.ts`).
* **Fix:**
  * Standardize on `{items, total, next_cursor}` (keyset pagination for appointments, invoices and audit).
  * Add `limit` defaults and maximums everywhere.
  * Update the frontend to iterate using `next_cursor`.

### API-10 — P2 — Error and success envelopes are inconsistent; the frontend mis-renders 422s
* **Evidence:**
  * The envelope variants are listed in section 2.
  * `httpClient.ts:83-85` uses `errorDetails?.detail`. For 422 this is an array, so the user sees `"[object Object]"`.
  * There are two different `ApiError` classes (`httpClient.ts:15` and `contracts/ApiError.ts:6`), and the latter's `code`/`details` are never populated.
  * `retry_after` holds the limit string, not seconds, and no `Retry-After` header is sent (`core/dependencies.py:26`).
* **Fix:**
  * Adopt RFC 9457 `application/problem+json` (`type,title,status,detail,instance,errors[],request_id`) via custom `HTTPException` and `RequestValidationError` handlers.
  * Return plain resources or `{items,...}` on success.
  * Use a single frontend `ApiError` that parses `errors[]`.

### API-11 — P1 — No server-side idempotency for creates and payments
* **Evidence:**
  * The frontend can send `X-Idempotency-Key` (`httpClient.ts:53-58`), but the backend never reads it.
  * `/book-appointment` always mints a new id (`scheduling.py:392`).
  * Invoice IDs are millisecond timestamps (`billing.py:70`), so they collide and produce 409s.
  * `restock` increments blindly (`dispensary.py:120-121`).
  * `POST /orders` trusts a client-supplied `id`.
* **Impact:** Double-submits create duplicate bookings or stock increments. Retries after network errors are unsafe.
* **Fix:** Add idempotency-key middleware (key + tenant + route → stored response, 24 h TTL) for POST /book-appointment, /appointments, /consultation-invoices, /orders, /inventory/*/restock and future payments. Use UUIDv7 server IDs.

### API-12 — P1 — Weak input contracts and mass-assignment
* **Evidence:**
  * 10 raw-dict bodies (section 2).
  * `PUT /doctors/{id}` runs `doc.update(payload)` (`hospital.py:479`).
  * `PUT /super-admin/hospitals/{id}` assigns any key (`hospital.py:362-369`), including `isActive`, `featureLimits`, `llmConfig` and `socialMedia`.
  * No `max_length` on `BookAppointmentRequest`, `LoginRequest`, `RegisterRequest`, `InviteUserRequest`, `DirectAppointmentCreateRequest` or `EmailNotificationRequest` (`schemas/scheduling.py:50-94`, `schemas/auth.py`, `schemas/communications.py`).
  * Emails are `str`, not `EmailStr`.
  * Unknown fields are silently ignored almost everywhere, which hides drift (API-13, P19).
* **Fix:**
  * Typed `*Update` models with `model_config = ConfigDict(extra="forbid", str_max_length=…)` and allow-listed fields.
  * Use PATCH for partial updates.
  * Validate emails with `EmailStr`.

### API-13 — P2 — Inventory contract drift (two stock fields)
* **Evidence:**
  * The frontend `InventoryItem` uses `stockQty, formulation, batchNumber` (`core/types/index.ts:87-101`) and is sent as-is (`dispensaryService.ts:39`).
  * `UpdateInventoryItemRequest` uses `stock, form, supplierBatch` (`schemas/dispensary.py:29-39`).
  * `restock` writes `stockQty` (`data_store.py:320`), while update would write `stock`.
* **Fix:** Use one canonical DTO shared by read and write (the camelCase `PartnerInventoryRow`-derived shape at `supabase_service.py:502-527`). Generate the frontend types from OpenAPI.

### API-14 — P2 — `/ai/parse-homeopathy` ignores its input
* **Evidence:** `clinical_records.py:110-113` passes `text=""` and `provider="demo"`. `MobileWorkerPage.tsx:164-177` presents the result as a parse of the user's text.
* **Fix:** Either honour the request or rename it to `/ai/demo/parse` and have the UI label it clearly. Return 501 when no provider is configured.

### API-15 — P1 — `/email/send` misleading contract; called from patient UI
* **Evidence:**
  * `communications.py:35-44` ignores `req.body` and the hospital scope, and returns `"Email delivered to …"` regardless of `res`.
  * It is admin-only, yet called from the patient/guest `AppointmentConfirmationBanner.tsx:93`.
* **Impact:** Patients get 403. Admins get false delivery claims. Admins can also send arbitrary-recipient mail with platform branding.
* **Fix:**
  * Replace with `POST /me/appointments/{id}/resend-confirmation` (owner-scoped, rate-limited).
  * Restrict the admin endpoint to the tenant's patients.
  * Report the real provider status.

### API-16 — P2 — `/whatsapp/send-message` ignores `message`; super-admin has no tenant
* **Evidence:** `communications.py:66-71` sends canned text, and `h_id` is `None` for super admins.
* **Fix:** Use templated message types with an explicit `hospital_id`, and validate the recipient belongs to the tenant.

### API-17 — P2 — Base-URL bypass and reliance on the legacy alias
* **Evidence:**
  * `serverFetch` and raw `fetch` with absolute `/api/...` paths: `communicationService.ts:50`, `clinicalService.ts:74,81`, `AppContext.tsx:219`, `telemetry.ts:171,185`.
  * The alias middleware rewrites them (`main.py:310-321`) and does an O(routes) scan per request.
  * `AppContext.tsx:219` sends **no Authorization header**.
* **Impact:** Breaks when the API is on a different origin (`VITE_BACKEND_URL`). Silent 401s.
* **Fix:** Route every call through `apiFetch`. Remove the alias after a deprecation window (send a `Deprecation` header meanwhile).

### API-18 — P1 — Audit trail is not wired and cannot be viewed
* **Evidence:**
  * The frontend posts to `/audit-trail` (`auditClient.ts:67`); no such route exists and the 404 is swallowed.
  * The backend writes `audit_traces.jsonl` (`core/audit.py`) with no read API.
  * Neither the Admin nor the Super Admin dashboard has an audit viewer.
* **Impact:** HIPAA/DPDP access-logging requirements are not met. Client-side audit events are lost.
* **Fix:**
  * `POST /audit-events` (authenticated, server-stamped actor and tenant; the client cannot set `actorId`).
  * `GET /audit-events?hospital_id&actor&action&from&to&cursor` (Admin: own tenant; Super Admin: all), plus export.

### API-19 — P2 — Session lifecycle is not wired
* **Evidence:**
  * `authService.refresh` (`authService.ts:166`) is never called.
  * Prod tokens last 30 minutes (`auth.py:463`).
  * `handleUnauthorizedResponse` (`responseInterceptors.ts:3`) is never used by `coreFetch`.
  * `/auth/refresh` reads the header manually and is not rate-limited (`auth.py:438-441`).
* **Fix:**
  * Silent refresh before expiry, or move to an httpOnly refresh cookie.
  * Centralized 401 → re-auth handling.
  * Rate-limit `/auth/refresh`.

### API-20 — P1 — Blocking I/O in async handlers; GET with side effects
* **Evidence:**
  * The JSON file store with `fcntl.flock` (`data_store.py:53-75,92,123`) is called from `async def` handlers.
  * `with _booking_lock` (`scheduling.py:345,575,593,639,678,743,756`) blocks the event loop while waiting on an OS lock held by another worker.
  * `GET /appointments` fetches **all** appointments platform-wide from Supabase and then writes each row back to the local file per request (`scheduling.py:538-545`).
  * Telemetry does synchronous file appends (`telemetry.py:26-35`).
* **Impact:** Latency spikes and head-of-line blocking under load. Read endpoints mutate state.
* **Fix:**
  * Move to an async DB driver with row-level locking, or `SELECT … FOR UPDATE` / an exclusion constraint for slot capacity.
  * Make file and lock calls `def` handlers or `run_in_threadpool`.
  * Push the tenant filter into the query and remove the write-on-read.

### API-21 — P2 — Unauthenticated, unthrottled telemetry ingest
* **Evidence:** `telemetry.py:38-47`, with no limiter and a disk append.
* **Fix:** Add `@limiter.limit`, a payload size cap, and a shared sink (log pipeline) instead of a local file.

### API-22 — P2 — Inconsistent auth enforcement on clinical routes
* **Evidence:**
  * `verify_access_token` is used directly (`clinical_records.py:205-215, 335-340, 535-543`). This skips `_resolve_current_identity` (session revocation and membership re-validation, `security.py:205-233`).
  * Today this is masked by the 503 gates.
* **Fix:** Use the `get_current_user` / `require_permission` dependencies consistently so OpenAPI security metadata is also correct.

### API-23 — P3 — Unauthenticated list calls return `200 []`
* **Evidence:** `security.py:347-348` (`scope_items_to_patient_or_admin`) and `scheduling.py:665-669`.
* **Impact:** Masks auth bugs; the UI shows "no data" instead of prompting a login.
* **Fix:** Return 401 for protected collections.

### API-24 — P3 — REST semantics and naming
* **Evidence:**
  * Creates return 200: `/appointments`, `/consultation-invoices`, `/hospitals`, `/doctors`, `/orders`, `/visit-summaries`, `/patient-records`.
  * DELETEs return bodies or whole lists (`scheduling.py:751`).
  * PUT is used for partial updates (`billing.py:133`, `hospital.py:447`).
  * Verbs in paths: `/orders/create`, `/book-appointment`, `/email/send`, `/validate-payment`, `/upload/check-file-hash`.
  * RPC-style `/onboard?target=`.
  * Duplicate aliases: `/clinics*`, `/orders` + `/orders/create`, `/prescriptions/upload`.
* **Fix:** 201 + `Location` for creates, 204 for deletes, PATCH for partial updates, noun resources. Remove aliases.

### API-25 — P2 — Route namespace and authorization mismatch for doctor management
* **Evidence:**
  * `PUT` and `DELETE /super-admin/hospitals/{h}/doctors/{d}` are gated by `require_admin_role` (`hospital.py:444-452, 519-527`), even though the summary says "Super Admin only".
  * The Admin dashboard calls these super-admin paths (`AdminDashboard.tsx:421` → `hospitalService.ts:60-65`).
  * `PUT /doctors/{id}` takes `hospital_id` as an optional query parameter but is unused.
* **Fix:** Use tenant-scoped `/hospitals/{h}/doctors/{d}` for Admin, and reserve `/super-admin/*` for SA-only dependencies.

### API-26 — P2 — No response DTOs; internal fields in booking response; frontend types hand-maintained
* **Evidence:**
  * Only 5 routes have a `response_model`.
  * `/book-appointment` returns the full internal record plus `policyAcceptance` evidence, `calendar_event` errors, and `email_delivery`/`whatsapp_delivery` provider responses (`scheduling.py:462-469`).
  * There are two conflicting `AppointmentStatus` types in the frontend: lowercase in `core/types/index.ts:279-283` and capitalized in `BookedAppointment` (`index.ts:337`). Neither includes the backend's `"No-Show"` (`schemas/scheduling.py:11`).
* **Fix:** Add `response_model` to every route, return DTOs that exclude internal fields, and generate TypeScript types from OpenAPI (e.g., `openapi-typescript`) in CI.

### API-27 — P2 — Direct appointment create contract drift
* **Evidence:** See A8. `schemas/scheduling.py:56,62` vs `core/types/index.ts:325,337`.
* **Fix:** Align the enums and required fields. Have the backend return 422 with field-level problem details.

### API-28 — P1 — Patient payments and orders are frontend-only; no endpoints exist for them
* **Evidence:**
  * `paymentGatewayService.ts:46-48` throws when the backend is enabled.
  * `PayConsultationModal.tsx:65-75` updates only local state.
  * `PUT /consultation-invoices/{id}` requires `billing.manage`.
  * Orders are created by local dispatch (`AppContext.tsx:209`). `GET /orders` is unused and returns 503 in prod.
* **Fix:**
  * `POST /me/invoices/{id}/payment-intents` (idempotent) plus a gateway webhook `POST /webhooks/payments/{provider}` with signature verification.
  * `GET/POST /me/orders`, `GET /me/orders/{id}/tracking`.

### API-29 — P1 (grouped) — Missing endpoints a production dashboard needs

| Dashboard | Missing capability | Suggested endpoint |
|---|---|---|
| Patient | Self profile read/update (the `enablePatientProfileEdit` feature exists, but there is no API) | `GET/PATCH /me` |
| Patient | Data export / DSAR (HIPAA right of access, DPDP) | `POST /me/exports` → async job, `GET /me/exports/{id}` (FHIR Bundle / PDF) |
| Patient | Own appointments cancel/reschedule (API-3), own invoices, payments (API-28), own documents download | `/me/appointments/*`, `/me/invoices`, `/me/documents/{id}` |
| Patient | Consent and notification preferences; account deletion | `GET/PUT /me/consents`, `/me/notification-preferences`, `DELETE /me` |
| Admin | **Patient registry** (no list/search/get-patient API exists at all) | `GET /hospitals/{h}/patients?q&cursor`, `GET/PATCH /patients/{id}` |
| Admin | Audit log viewer (API-18) | `GET /audit-events` |
| Admin | Team member lifecycle: change role, suspend, remove; revoke invitation | `PATCH/DELETE /team/members/{id}`, `DELETE /team/invitations/{id}` |
| Admin | Inventory create/delete, stock movements ledger | `POST/DELETE /hospitals/{h}/inventory`, `GET .../movements` |
| Admin | Order fulfilment status updates | `PATCH /hospitals/{h}/orders/{id}` |
| Admin | Billing reports and filters (date range, status, totals), credit notes/refunds | `GET /hospitals/{h}/invoices?status&from&to` with totals; `POST /invoices/{id}/refunds` |
| Admin | Appointment reschedule | `POST /appointments/{id}/reschedule` |
| Super Admin | Platform audit log, tenant usage/metrics, crash-report viewer | `GET /super-admin/audit-events`, `/super-admin/tenants/{id}/usage`, `/super-admin/incidents` |
| Super Admin | Tenant restore after soft delete; platform user (super-admin) management | `POST /super-admin/hospitals/{id}/restore`, `/super-admin/users` |
| All | Capability discovery (API-1) | `GET /hospitals/{h}/capabilities` |

### API-30 — P2 — Public OpenAPI with example credentials
* **Evidence:**
  * `core/openapi.py:197-202` injects `superadmin@example.com / Admin@12345` and similar examples.
  * FastAPI docs are enabled by default (`main.py:84-99`, no `docs_url=None` in production).
* **Fix:** Disable `/docs`, `/redoc` and `/openapi.json` in production, or protect them behind auth. Drop credential examples.

### API-31 — P2 — 422 responses echo submitted input (passwords/PHI)
* **Evidence:**
  * There is no custom `RequestValidationError` handler (only `Exception` at `main.py:103`).
  * Pydantic v2 errors include an `input` field. For example, a short password in `VerifyInviteRequest` (`schemas/auth.py:76`) is echoed back.
* **Fix:** Add a validation handler that strips `input`/`ctx` and emits problem+json.

### API-32 — P3 — `/geo/detect` trusts spoofable headers and returns a guessed timezone
* **Evidence:** `scheduling.py:193-218` (it hard-codes `America/New_York` for localhost and `Asia/Kolkata` otherwise). The frontend uses it to set the timezone (`useAppLifecycle.ts:291`).
* **Fix:** Use the browser's `Intl` timezone; drop the endpoint or trust only the edge proxy.

### API-33 — P3 — SSE alerts stream is unusable from the browser
* **Evidence:** `main.py:268-281` requires an `Authorization` header (`EventSource` cannot send headers) and polls every 3 s per connection.
* **Fix:** Use cookie or short-lived ticket auth, publish to a shared broker, and send heartbeats.

### API-34 — P2 — No optimistic concurrency or conditional GET; heavy polling
* **Evidence:**
  * PUTs on hospitals, doctors and invoices overwrite whole merged objects with no `ETag`/`If-Match` (`hospital.py:362-370, 479-484`).
  * The frontend re-downloads full datasets every 15–20 s (`useAppLifecycle.ts:145`) and compares them with `JSON.stringify`.
* **Fix:**
  * Add a `version`/`updatedAt` precondition (412 on mismatch).
  * Add ETag + `If-None-Match` (304) and `?updated_since=` delta queries, or push via SSE/WebSocket.

### API-35 — P2 — Rate-limit gaps on sensitive endpoints
* **Evidence:** No limiter on:
  * `/auth/accept-invite` (`auth.py:337`)
  * `/auth/accept-invite-google` (:394)
  * `/auth/refresh` (:438)
  * `/auth/invite` (:230)
  * `/validate-payment` (`billing.py:159`, which also accepts card PANs unauthenticated)
  * `/telemetry/report`
* **Fix:** Apply `RATE_LIMIT_AUTH`-class limits. Require auth on `/validate-payment` or move validation client-side (Luhn).

### API-36 — P3 — Dead and duplicate client code increases drift risk
* **Evidence:** Unused client functions include `sendOtp`, `verifyOtp`, `refresh`, `orders.*`, `inventory.getAll/update/restock`, `visits.*`, `remedies.getPrescribed`, `patient.getMedicalFile`, `jevClassify`, `whatsapp.*`, `getFeatures`, `createHospital` and `deleteDoctor`. `updateFeatures` is duplicated (`schedulingService.ts:133` and `hospitalService.ts:10`), as is customization (`tenantConfigService.ts:39` and `hospitalService.ts:111`).
* **Fix:** Delete or consolidate them, and generate the client from OpenAPI.

### API-37 — P2 — Client-controlled storage paths accepted into clinical records
* **Evidence:** `PatientRecordCreate.local_audio_path / prescription_image_path` (`schemas/clinical.py:43-44`) are persisted as-is (`clinical_records.py:166-172`). The record also carries no `hospital_id` or `patient_id`.
* **Fix:** Accept server-issued media IDs only, and bind each record to the tenant and patient.

---

## 6. Recommended remediation order

1. **API-1 / API-29:** Pick the persistence layer and ship tenant-scoped repositories for appointments, invoices, visits and orders. Add a capabilities endpoint so the UI degrades gracefully.
2. **Security and leakage:** API-2, 4, 5, 6, 8, 30, 31, 35.
3. **Contract foundation:**
   * `response_model` on every route (API-26).
   * problem+json errors (API-10).
   * cursor pagination envelope (API-9).
   * idempotency middleware (API-11).
   * strict request models (API-12).
   * OpenAPI → TypeScript generation in CI, then delete dead clients (API-36).
4. **Patient self-service:** `/me/*` (API-3, 15, 28, 29) and the audit trail (API-18).
5. **Performance:** async DB and removal of the blocking file locks (API-20); ETag/delta sync instead of polling (API-34).
