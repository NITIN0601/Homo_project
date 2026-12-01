# Production-Readiness Review: AuthN, AuthZ/RBAC, Tenant Isolation, Sessions, Secrets

**Scope:** `backend/` (excluding `venv/`) and `db/` of `Homo_project`. I reviewed the working tree as it is, including uncommitted changes.
**Method:** I read every file in scope line by line and enumerated every route with an AST pass over `backend/routes/*.py` and `backend/main.py`. Mock-mode exploit paths come from tracing the code. I did not execute them, because running them would write to `backend/data/*.json`. Secret values are never printed. Files and keys are named only.

---

## 1. Summary

The **database-backed (non-mock) auth path is solid in design**. On every request it re-checks identity against PostgreSQL, including account state, role, tenant membership, and `mfa_enabled` (`team_service.resolve_session_identity`, L585-635). It has:
- MFA with a single-use challenge
- refresh rotation with a single-use `jti`
- session/token revocation stored as hashes in `auth_token_revocations`
- SHA-256-hashed, 256-bit invitation tokens claimed atomically in a `SECURITY DEFINER` function
- strict HS256/iss/aud/jti/exp checks
- a production config gate covering the JWT secret, CORS, Redis rate-limit storage, the MFA key, and `USE_MOCK_DATA`

In the non-mock path, the tenant ID for admin/staff always comes from the server-resolved identity. When a path or query value is also accepted, it is compared against that identity.

**Main problems:**

1. **The PATIENT dashboard has no production auth path.** Patient login, registration, Google sign-in, and patient invites all return 503 or are rejected outside mock mode. Every patient-scoped data guard has only ever run in mock mode, where identity is unverified token claims. → **P0 readiness blocker** (SEC-1).
2. **Mock mode is a full auth bypass, and the guard is fail-open.** `USE_MOCK_DATA=true` is refused only when `APP_ENV` is exactly `production`. With mock mode on, anyone can get an admin or patient token by email alone through `/auth/google`. → **P1** (SEC-2). It becomes P0 if any internet-reachable environment such as a demo or staging site runs mock mode.
3. **MFA can be hijacked at enrollment.** Any password-only login for an account without MFA returns the stored TOTP secret. The secret is never rotated, so whoever saw it once keeps a valid second factor permanently. → **P1** (SEC-3).
4. **Admin alerts leak across tenants.** `/admin/alerts` and its SSE stream are platform-global but readable by any tenant admin. → **P1** (SEC-4).
5. **Several P2 issues:**
   - TOTP has no replay protection and no per-account lockout.
   - `verify_access_token` skips the DB revocation check, and some handlers call it directly.
   - The same `JWT_SECRET` signs both app JWTs and PostgREST/GoTrue JWTs.
   - Tenant isolation is enforced only in the application: the service-role key is used everywhere and RLS policies are permissive.
   - There is no API to offboard a member or revoke all of a user's sessions.
   - Committed data files contain password hashes and PII.
   - Unauthenticated endpoints can be abused to send notifications or fill the disk.

The **ADMIN dashboard has the same functional gap** (out of auth scope, noted for context). In non-mock mode these return 503 for every caller: invoices, orders, clinical records, visit summaries, appointment-status changes, and legacy inventory writes.

### Positive controls verified
- `verify_access_token` (`core/security.py` L141-186):
  - rejects any `alg` other than HS256 and any `typ` other than JWT
  - compares signatures with `hmac.compare_digest`
  - requires `iss`/`aud`, a string `jti`, and a numeric `exp`
  - rejects booleans in `exp`
- `get_current_user` rejects `mfa_pending` tokens (L240-246).
- Non-mock identity is re-resolved from the DB on each request (`_resolve_current_identity`, L204-217). Role, tenant, and tenant-role changes invalidate the session.
- Weak or placeholder `JWT_SECRET` values make the app fail at import in every environment (`core/config.py` L28-44, L189-194).
- `validate_production()` enforces: HTTPS-only explicit CORS origins, Redis rate-limit storage, a Fernet `MFA_ENCRYPTION_KEY`, a strong Postgres password, and `USE_MOCK_DATA=false` (L147-185).
- Refresh is single-use (`revoke_session_token(...,"token")` with ignore-duplicates). The MFA challenge is single-use (`routes/auth.py` L384-386).
- Invitations: `secrets.token_urlsafe(32)` stored as SHA-256. The claim is atomic, uses `FOR UPDATE`, and checks expiry and revocation (`006_tenant_team_rbac.sql` L74-154). The role FK is bound to the tenant.
- `clinic_users.role` is written only by `claim_tenant_invitation`, which hard-codes `'staff'`. No API can grant `super_admin`. A tenant admin is `tenant_admin`, which maps to `admin`, and the `tenant_admin` role key is reserved (`team_service.py` L290-291). **No admin→super-admin escalation path exists in DB mode.**
- Auth uses a bearer header only. No cookies are set anywhere in the backend, so CSRF does not apply. The frontend keeps the token in `sessionStorage` (`frontend/src/core/security/tokenStorage.ts` L37).
- `.env`, `.env.*`, and `backend/.env` are git-ignored. `.env.example` files contain empty or placeholder secrets, with one exception (SEC-10).

---

## 2. Endpoint Auth Matrix

**Legend:**
- **Guard:** `CU` = `get_current_user`; `CUO` = `get_current_user_optional` (anonymous allowed); `ADM` = `require_admin_role` (admin or super_admin); `SA` = `require_super_admin_role`; `PERM(x)` = `require_permission(x)`; `+SA` = super_admin allowed; `manual` = handler parses the header itself with `verify_access_token`.
- **Tenant source:**
  - **Token** = from the server-resolved identity
  - **Req→chk** = taken from the request but compared to the token's tenant
  - **Rec→chk** = taken from the stored record, then compared to the token's tenant
  - **Req (SA)** = super_admin may choose freely
- **Prod:** **Live** = works with `USE_MOCK_DATA=false`; **503** = always unavailable in prod; **Mock** = works only in mock mode.
- In DB mode, role `admin` = the `tenant_admin` tenant role, `staff` = any other tenant role, and `patient` cannot authenticate.

### System (`backend/main.py`)
| Method | Path (`/api/v1`) | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /health, /health/ready | none | public | – | Public | Live | Low |
| GET | /health/detailed (L208) | ADM | admin, SA | – (platform info) | Admin | Live | Low. Admins of any tenant see platform config booleans |
| GET | /config/status (L224) | SA | SA | – | SuperAdmin | Live | Low |
| GET | /sync/status (L238) | ADM | admin, SA | **none, platform-wide** | Admin | Live | P3. Cross-tenant operational metadata |
| POST | /sync/reconcile (L249) | SA | SA | – | SuperAdmin | 503 | Low |
| GET | /admin/alerts (L256) | ADM | admin, SA | **none, global in-memory list** | Admin | Live | **P1. Cross-tenant leak (SEC-4)** |
| GET | /admin/alerts/stream (L268) | ADM | admin, SA | **none** | Admin | Live | **P1. Same leak; never re-validates token** |
| DELETE | /admin/alerts (L284) | SA | SA | – | SuperAdmin | Live | Low |

### Auth (`routes/auth.py`, prefix `/auth`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /auth/session (L46) | CU | admin/staff/SA (patient in mock) | Token | All | Live | Low |
| POST | /auth/login (L72) | none + 5/min/IP | public | Req `hospital_id` picks a membership the user actually holds (team_service L548-549) | All | Live (DB) | P2. No per-account lockout (SEC-7) |
| POST | /auth/admin-login (L93) | none + 5/min/IP | public | as above | Admin/SA | Live | P2 (SEC-7) |
| POST | /auth/google (L121) | none + 5/min/IP | public | **Req** `hospital_id` (mock) | Patient/Admin | 503 / **Mock: email-only login (SEC-2)** | **P1 (mock)** |
| POST | /auth/register (L150) | none | public | **Req** `hospital_id` (mock) | Patient | 503 / Mock | P2 (mock). No email ownership proof |
| POST | /auth/send-otp, /auth/verify-otp (L196/L215) | none + 5/min/IP | public | – | Patient | 503 / Mock | Low (in-memory, 5 attempts) |
| POST | /auth/invite (L230) | ADM | admin, SA | Req `hospital_id`→chk vs token (L237-240); `role_id` bound to tenant (team_service L351-361) | Admin/SA | Live (staff only; patient=503) | Low. Token in query URL (SEC-18) |
| POST | /auth/accept-invite (L337) | invite token | public | From invitation row | Admin (staff onboarding) | Live | P2. Returns TOTP secret (by design); no rate limit (PBKDF2 CPU) |
| POST | /auth/mfa/verify (L370) | manual (challenge JWT) + `ensure_token_active` + 5/min/IP | holder of challenge | Challenge claims | All | Live | **P2. No TOTP replay protection / per-account limit (SEC-5)** |
| POST | /auth/accept-invite-google (L394) | invite token | public | Invite | Patient/Admin | 503 / **Mock: email not bound to invite (SEC-2)** | P1 (mock) |
| POST | /auth/logout (L417) | manual | any | – | All | Live | Low |
| POST | /auth/refresh (L438) | CU | any | Token | All | Live | P3. No absolute session lifetime (SEC-13) |

### Team (`routes/team.py`, prefix `/team`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /team/permissions (L47) | PERM(team.read)+SA | staff w/ perm, admin, SA | – | Admin | Live | Low |
| GET | /team/roles (L54) | PERM(team.read)+SA | " | Token; Req must equal token (`_tenant_id` L28-39); Req (SA) | Admin/SA | Live | P3. GET performs writes (SEC-21) |
| POST | /team/roles (L66) | PERM(roles.manage)+SA | " | same | Admin/SA | Live | P3. No permission ceiling (SEC-21) |
| GET | /team/members (L87) | PERM(team.read)+SA | " | same | Admin/SA | Live | Low |
| GET | /team/invitations (L99) | PERM(team.read)+SA | " | same | Admin/SA | Live | Low |
| POST | /team/invitations/{id}/resend (L111) | PERM(team.manage)+SA + 5/min | " | Token; invitation looked up inside the tenant | Admin/SA | Live | Low. Token in URL (SEC-18) |
| — | *(no suspend / role-change / remove member / revoke user sessions)* | – | – | – | Admin | – | **P2. No offboarding (SEC-13)** |

### Hospital / Doctors (`routes/hospital.py`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /currency-options (L183) | none | public | – | Public | Live | Low |
| PUT | /super-admin/hospitals/{id}/customization-policy (L188) | SA | SA | Path (SA) | SuperAdmin | Live | Low |
| POST | /onboard?target= (L202) | ADM | hospital: SA; patient: admin/SA; doctor: 503 | Body `hospital_id`→chk (`_require_hospital_scope`, L224) | SA/Admin | Live (patient password path 503) | P3. Echoes secrets; mock returns patient JWT to admin (SEC-20) |
| POST | /super-admin/onboard-hospital (L253) | SA | SA | Body (SA) | SuperAdmin | Live | P3. Plaintext third-party secrets (SEC-20) |
| PUT | /super-admin/hospitals/{id}/features (L271) | SA | SA | Path (SA) | SuperAdmin | Live | Low |
| PUT | /super-admin/hospitals/{id} (L299) | SA | SA | Path (SA) | SuperAdmin | Live | Low |
| GET/PUT | /hospitals/{id}/ai-governance (L378/L406) | ADM | admin, SA | Path→chk | Admin | Live (PUT 503 in prod) | Low |
| PUT | /super-admin/hospitals/{hid}/doctors/{did} (L444) | **ADM (not SA despite the path)** | admin, SA | Rec→chk + customization delegation (L460-468) | Admin/SA | Live | P3. Misleading path; enforcement is correct |
| PUT | /doctors/{did} (L447) | ADM | admin, SA | Rec→chk | Admin | Live | Low |
| DELETE | /super-admin/hospitals/{id} (L501) | SA | SA | Path (SA) | SuperAdmin | Live | Low |
| DELETE | /super-admin/hospitals/{hid}/doctors/{did}, /doctors/{did} (L519/522) | ADM | admin, SA | Rec→chk (L533) | Admin | Live | Low. Tenant admin can hard-delete (`permanent=true`) |
| PUT | /hospitals/{id}/customization (L545) | ADM | admin, SA | Path→chk + delegated sections | Admin | Live | Low |
| POST | /hospitals (L582) | SA | SA | Body (SA) | SuperAdmin | Live | Low |
| POST | /doctors (L596) | ADM | admin, SA | Body→chk | Admin | Live | Low |
| GET | /hospitals, /clinics (L613) | none | public | – | Public | Live | P3. `active_only=false` lists inactive tenants |
| GET | /hospitals/active (L620) | none | public | Header `X-Tenant-ID`/Host | Public | Live | Low (public projection) |
| GET | /hospitals/{id}, /clinics/{id} (L637) | none | public | Path | Public | Live | Low (public projection) |
| GET | /hospitals/{id}/doctors (L648) | none | public | Path | Public | Live | **P2. Raw doctor records (SEC-14)** |
| GET | /doctors (L654) | none | public | Query (optional, else all tenants) | Public | Live | **P2. Raw records across all tenants (SEC-14)** |
| GET | /doctors/{id} (L663) | none | public | – | Public | Live | P2 (SEC-14) |
| GET | /hospitals/{id}/features (L672) | none | public | Path | Public | Live | Low |
| PATCH | /hospitals/{id}/features (L683) | ADM | admin, SA | Path→chk + delegation + limits | Admin | Live | Low |

### Scheduling (`routes/scheduling.py`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /hospitals/{id}/booking-policies (L135) | CUO | any | Path | Patient/Public | Live | Low |
| GET | /scheduling/availability (L154) | none | public | Query | Public | Live | Low (no PHI) |
| GET | /geo/detect (L184) | none | public | – | Public | Live | Low. Echoes client IP / spoofable headers |
| GET | /calendar/holidays, /calendar/check-date (L235/L295) | none | public | Header/Host | Public | Live | Low |
| POST | /calendar/holidays/sync (L264) | PERM(appointments.manage)+SA | staff/admin/SA | Header/Host→chk vs token | Admin | Live | Low |
| POST | /book-appointment (L316) | CUO | public, patient(mock), staff | Body→chk if authenticated; guests choose any tenant | Patient/Public | Live | **P2. Unauthenticated, no rate limit; sends email+WhatsApp to arbitrary addresses (SEC-8); calendar error echoed (SEC-16)** |
| GET | /scheduling/continuity-preference (L500) | CUO | any | Query→chk | Patient/Admin | Live | P3. Any authenticated staff (e.g. billing) can query any patient's doctor history; no `appointments.read` check |
| GET | /appointments (L532) | CUO | admin, staff(appointments.read), patient(mock), SA | Token (`scope_items_to_patient_or_admin`) | Admin/Patient | Live (patients: Mock) | Low for staff/admin. Patient match by email (SEC-1) |
| POST | /appointments (L561) | PERM(appointments.manage)+SA | | Body→chk | Admin | Live | Low |
| PUT | /appointments/{id}/doctor (L591) | PERM(appointments.manage)+SA | | Rec→chk | Admin | Live | Low |
| GET | /appointments/{id}/available-doctors (L614) | PERM(appointments.read)+SA | | Rec→chk | Admin | Live | Low |
| PUT | /appointments/{id}/status (L630) | PERM(appointments.manage)+SA | | Rec→chk | Admin | **503** | – |
| GET | /blocked-dates (L659) | CUO + manual permission check | admin/staff(read)/SA | Query or **header** (`request.state.hospital_id`)→chk | Admin | Live | Low |
| POST | /blocked-dates (L675) | PERM(appointments.manage)+SA | | Body→chk; existing-ID override also checked (L689) | Admin | Live | Low |
| DELETE/PATCH | /blocked-dates/{id} (L741/L753) | PERM(appointments.manage)+SA | | Rec→chk | Admin | Live | Low |

### Clinical (`routes/clinical_records.py`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /ai/providers (L85) | PERM(clinical.records.manage) | staff/admin (no SA) | – | Admin | Live | Low |
| POST | /ai/parse-homeopathy, /ai/jev-classify, /ai/jev-repertorize (L94/L473/L494) | PERM(clinical.records.manage) | | Token (`require_tenant_ai_enabled`) | Admin | 503 | – |
| POST | /upload/check-file-hash (L128) | PERM(clinical.records.manage) | | **none** (global hash table) | Admin | Live | P3. Cross-tenant duplicate oracle (file-hash existence) |
| POST/GET | /patient-records (L156/L189) | PERM / **manual** | | Token | Admin/Patient | 503 | P2 latent. `manual` skips DB revocation (SEC-6) |
| POST | /ai/upload-and-parse-audio (L286), /recordings/* (L306-L322) | PERM | | – | Admin | 503 | – |
| GET | /visit-summaries (L376) | CU | admin/staff(read)/patient | Token | Admin/Patient | 503 | – |
| POST | /visit-summaries (L407) | **manual** (`check_phi_access_permission`) | admin/staff(manage) | Rec→chk (mock) | Admin | 503 | P2 latent (SEC-6) |
| GET | /patients/{pid}/visits, /remedies/prescribed/{pid} (L439/L451) | **manual** | admin/staff(read)/own patient | Rec→chk; patient: `pid == sub` | Admin/Patient | 503 | P2 latent (SEC-6) |
| POST | /patients/{pid}/upload-prescription, /prescriptions/upload (L460/L532) | **manual** | | – | Patient/Admin | 503 | P2 latent. `/prescriptions/upload` accepts `mfa_pending` tokens at its first check (L545) |

### Billing / Orders (`routes/billing.py`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /consultation-invoices (L42) | CUO | admin/staff(billing.read)/patient/SA | Token | Admin/Patient | 503 | – |
| POST | /consultation-invoices (L60) | PERM(billing.manage)+SA | | Body→chk; SA falls back to **header** `request.state.hospital_id` (L81) | Admin | 503 | P3 (SEC-19) |
| PUT | /consultation-invoices/{id} (L133) | PERM(billing.manage)+SA | | Rec→chk | Admin | 503 | – |
| GET | /consultation-invoices/{id}/export (L248) | PERM(billing.read)+SA | | Rec→chk | Admin | 503 | – |
| POST | /validate-payment (L159) | none | public | – | Public | Live | Low (offline Luhn check) |
| GET | /orders (L172) | CUO | | Token | Admin/Patient | 503 | – |
| POST | /orders, /orders/create (L190) | CU + role logic | patient/staff(orders.manage)/admin/SA | Token; Req (SA) | Patient/Admin | 503 | – |
| GET | /logistics/track/{id} (L331) | CU | | Token + owner | Patient/Admin | 503 | – |

### Dispensary (`routes/dispensary.py`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| GET | /hospitals/{id}/inventory (L29) | PERM(inventory.read)+SA | | Path→chk (exact, case-sensitive) | Admin | Live | Low |
| GET | /inventory (L55) | CUO | **anonymous allowed** | Token, or **header** for anonymous/SA (L73) | Admin | 503 / Mock | P3 (mock). Anonymous inventory read |
| PUT | /inventory/{id}, POST /inventory/{id}/restock (L82/L105) | PERM(inventory.manage)+SA | | Rec→chk; **mock admin bypasses the tenant check (L47)** | Admin | 503 / Mock | P2 (mock, SEC-2) |

### Communications (`routes/communications.py`)
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| POST | /email/send (L30) | ADM | admin, SA | **none** (uses default tenant branding) | Admin | Live | **P2. Arbitrary-recipient mail relay (SEC-8)** |
| POST | /whatsapp/register-admin (L47) | ADM | admin, SA | **none. Writes the platform-global file** | Admin | Live | **P2. Cross-tenant config overwrite; echoes token (SEC-9)** |
| POST | /whatsapp/send-message (L60) | ADM | admin, SA | Token | Admin | Live | P3. Arbitrary recipient |
| GET | /social/{id}/profiles (L83) | none | public | Path | Public | Live | Low (public projection) |
| PUT | /social/{id} (L94) | ADM | admin, SA | Path→chk | Admin | Live | Low |
| POST | /social/{id}/instagram/send (L119) | ADM | admin, SA | Path→chk | Admin | Live | Low |

### Feedback, Reviews, Telemetry
| Method | Path | Guard | Roles | Tenant source | Dashboard | Prod | Risk |
|---|---|---|---|---|---|---|---|
| POST | /feedback (L71) | CU + 10/min | patient only | Token | Patient | **Mock only** (no patient auth) | SEC-1 |
| GET/PATCH/DELETE | /feedback[/{id}] (L106-L138) | ADM | admin, SA | Token; Req→chk; Req (SA) | Admin | Live | Low |
| GET | /hospitals/{id}/google-reviews | none + 15/min | public | Path | Public | Live | Low |
| POST | /telemetry/report (L38) | **none, no rate limit** | public | – | Public | Live | **P2. Unbounded disk append (SEC-15)** |

**IDOR summary:** In DB mode I found **no exploitable cross-tenant IDOR** among the Live admin/staff endpoints. Every write and record-level read resolves the tenant from the token, or from the stored record and compares it to the token. The only cross-tenant exposures are global objects that carry no tenant key: admin alerts, sync status, the WhatsApp config file, the file-hash table, and public doctor listings. The patient guards (`pid == sub`, email/id matching) look correct in code, but in production they cannot be reached or tested (SEC-1).

---

## 3. Findings

### SEC-1 — P0 (blocker): Patient authentication does not exist in production mode; patient guards are exercised only with unverified mock identities
**Evidence:**
- `services/team_service.py` L534-535: `_build_identity` raises *"Patient sign-in is unavailable…"*.
- L589: `resolve_session_identity` only accepts `role in ("admin","staff","super_admin")`.
- `routes/auth.py` L128-129 (`/google`), L155-159 (`/register`), L203-204/L222-223 (OTP), L256-257 (patient invite): all return 503 when `USE_MOCK_DATA=false`.
- Patient-scoped endpoints therefore work only in mock mode, e.g. `/feedback` POST (`routes/feedback.py` L71-103), patient branches of `/appointments`, `/consultation-invoices`, `/orders`, and `/patients/{pid}/visits`.
- In mock mode, `_resolve_current_identity` returns the raw token payload (`core/security.py` L205-206). No account lookup or revocation happens beyond the JSON file.

**Impact:**
- The Patient dashboard cannot authenticate in production.
- The patient data-isolation logic has never run against real identities. It includes the email-based matching in `scope_items_to_patient_or_admin` (`core/security.py` L376-377, matching `patientEmail`/`user_email`).
- If patient auth is later added without verifying email ownership, a patient who registers with someone else's email sees every guest booking or invoice made under that email. Guest bookings store `patientEmail` and `chiefReason` from an unauthenticated request (`routes/scheduling.py` L391-418).

**Fix:**
- Implement DB-backed patient identities with verified email/phone and a `patient_memberships(user_id, hospital_id)` table.
- Make `resolve_session_identity` accept `patient` with a membership check.
- Scope patient data by an immutable `patient_id` only. Never match on email unless the email is verified, and link guest bookings through an explicit, verified claim flow.
- Add integration tests that run against Postgres, not mock mode.

### SEC-2 — P1 (P0 if any reachable environment runs mock mode): Fail-open mock-mode gating enables full authentication bypass
**Evidence:**
- **Gating:** `core/config.py` L50 sets `IS_PRODUCTION = APP_ENV.lower() == "production"`. `validate_production()` returns early otherwise (L149-150), so `USE_MOCK_DATA=true` is refused only at L180-181.
  - With `APP_ENV=prod`, `staging`, or `demo`, every production check is skipped, including JWT, CORS, Redis, MFA key, and mock mode.
  - `infra/docker-compose.yml` L135/L140 only require these variables to be *set*, not set to safe values.
- **Bypasses that work when `USE_MOCK_DATA=true`:**
  - **Email-only login:** `services/auth_service.py` L394-397. With no `id_token` and `portal_intent="patient"`, the email from the request body is trusted.
    - `is_authorized_admin` (L428-433) is true for AUTHORIZED_ADMIN_EMAILS, existing admin accounts, doctor-registry emails, and pending invites. The role becomes `"admin"` (L456, L465).
    - Result: `POST /auth/google {"email":"<any admin email>","portal_intent":"patient"}` returns an **admin JWT**. Any existing patient can be impersonated the same way.
  - **Mock Google token:** `verify_google_id_token` accepts `mock-google-token:<email>` (L343-345). This also gives `portal_intent=admin`.
  - **Cross-tenant admin:** for new Google accounts the tenant comes from the request `hospital_id` first (L437). A doctor from tenant A can therefore become admin of tenant B.
  - **Invite email not bound:** `/auth/accept-invite-google` passes the email from the request body, not the invite's email (L557-563). Any unclaimed *patient* invite token plus an admin's email yields an admin token.
  - **Permission check skipped:** `require_permission` lets any mock `admin` through without checking permissions (`core/security.py` L284-285).
  - **Dispensary tenant check skipped:** `_assert_inventory_tenant` lets mock admins through for every tenant (`routes/dispensary.py` L47).
  - **Bad tokens silently accepted:** `get_current_user_optional` turns invalid or malformed tokens into anonymous instead of 401 (`core/security.py` L192-201).
  - **Fixed default passwords:** a missing `hospital_accounts.json` triggers seeding of admin, super-admin, and patient accounts with fixed passwords (`services/auth_service.py` L91-92). The files are named `Admin@12345` and `Patient@12345` in source, which is why they are not redacted here.
  - **Long-lived tokens:** mock tokens last 7 days (`ACCESS_TOKEN_EXPIRE_DAYS`, `config.py` L66). Revocation is a JSON file (`core/security.py` L30-61) and is checked only in mock mode (L172).

**Impact:** Any deployment where mock mode is on and the API is reachable can be fully taken over (super-admin-equivalent admin of any tenant) and all PHI read, without credentials.

**Fix:**
1. Invert the gate: refuse to start when `USE_MOCK_DATA` is true unless `APP_ENV` is in an allow-list such as `{"development","test"}`. Also refuse when the bind host is not loopback.
2. Run `validate_production()` for every `APP_ENV` other than `development`/`test`.
3. Remove `/auth/google`, `/auth/accept-invite-google`, `mock-google-token`, and the default-account seeding from production images, e.g. via a separate router included only in dev, or delete them.
4. Bind Google sign-in to a verified `id_token` with the `aud` checked against your client ID. `verify_oauth2_token` is currently called without an audience (L351), so it accepts tokens issued to *any* Google client.

### SEC-3 — P1: MFA enrollment secret is disclosed to password-only logins and is never rotated
**Evidence:**
- `services/team_service.py` L486-517: for an account with `mfa_enabled=false`, a correct password returns `mfa_setup.secret` and `authenticator_uri` in the login response.
- The secret is created only if missing (L488-496), so the same stored secret is returned on every login.
- When `verify_mfa_challenge` completes setup it only flips `mfa_enabled=True` (L663-669); the existing secret is read at L654-659. The secret is not regenerated.
- `/auth/accept-invite` also returns the secret (`routes/auth.py` L343-351). That is expected for the invitee.

**Impact:**
- An attacker with a stolen or guessed password for any account that has not finished MFA can enroll the authenticator and get a full session. This covers invited users who did not complete setup, accounts added directly in the DB, and accounts reset by operators.
- Because the secret is never rotated, **anyone who sees the setup secret once keeps a valid second factor permanently**, even after the legitimate user enrolls. MFA therefore does not protect against password compromise during the enrollment window.

**Fix:**
- Allow MFA enrollment only through the invite/claim flow or a short-lived admin-issued enrollment token.
- Generate a **fresh pending secret** for each setup attempt, store it in `totp_secret_pending`, and promote it to active only after a code verifies.
- Never return the secret on `/auth/login`.
- Email the user when MFA is enrolled or reset, and add an admin MFA-reset flow that rotates the secret.

### SEC-4 — P1: Admin alerts (and their SSE stream) leak data across tenants
**Evidence:**
- `services/supabase_service.py` L37 and L82-84: alerts are kept in a single global in-memory list.
- `core/audit.py` L171-181 adds an alert on every 403 response. Each alert contains the `user_id`, the request **path** (which can include patient IDs or invitation IDs, e.g. `/patients/{pid}/visits`), the `hospital_id`, and the client IP.
- `main.py` L256-265 and L268-281 expose the list to **any** `require_admin_role` caller with no tenant filter.
- The SSE generator loops forever and never re-checks the token after logout or revocation (L271-279).
- Related: `main.py` L66 passes `details` as the positional `level` argument of `add_admin_alert(component, message, level, details)`, so alert details are lost or put in the wrong field.

**Impact:** A tenant admin can watch other tenants' users, IPs, and accessed resource identifiers in real time. This breaches tenant isolation and, through patient IDs in paths, exposes PHI-adjacent data.

**Fix:**
- Store alerts with `hospital_id`. Filter by `user.hospital_id` for `admin`, and restrict platform/global alerts to `SA`.
- Strip paths down to route templates.
- In the SSE loop, re-check `ensure_token_active` on each tick and close after a maximum lifetime.
- Fix the L66 keyword arguments.
- Persist alerts in shared storage; with 2 uvicorn workers the in-memory list is per-process.

### SEC-5 — P2: TOTP has no replay protection and no per-account/per-challenge attempt limit
**Evidence:**
- `core/totp.py` L36-54 accepts a window of ±1 (90 s) and does not record the last-used counter.
- `verify_mfa_challenge` (`team_service.py` L638-675) does not count failures, and a challenge is consumed only on success (`routes/auth.py` L384-386).
- The only throttle is `5/minute` keyed by IP (`routes/auth.py` L371; `core/dependencies.py` L14-18).

**Impact:** An observed code can be replayed within its window, for example via phishing relay or shoulder-surfing. Password holders can brute-force codes from many IPs (each 10-minute challenge can be re-issued with the password).

**Fix:**
- Store `mfa_last_counter` per user and reject counters ≤ that value.
- Count failures per user and per challenge `jti`: burn the challenge after N failures and lock or notify after M.
- Add a per-account rate-limit key (email or `sub`) alongside the IP key.

### SEC-6 — P2 (latent): `verify_access_token` skips DB revocation; several handlers bypass `get_current_user`
**Evidence:**
- `core/security.py` L172 checks revocation only `if settings.USE_MOCK_DATA`. In DB mode, revocation, account state, and membership are checked only in `_resolve_current_identity`.
- These handlers call `verify_access_token` directly and trust its claims: `routes/clinical_records.py` L211 (`GET /patient-records`), L345-352 (`check_phi_access_permission`, used by L407/L439/L451/L460), and L545 (`/prescriptions/upload`, which also does not reject `mfa_pending`).
- The permission and role decisions in those handlers (L355-367) come from the token, not the DB.
- These paths return 503 in prod today, so the issue is not exploitable yet. It becomes exploitable once storage is enabled.

**Impact:** When these endpoints go live, logged-out or revoked tokens and removed staff (role/membership changes) keep PHI access until the token expires.

**Fix:**
- Make every authenticated endpoint use `Depends(get_current_user)` or `require_permission`, and delete `check_phi_access_permission`'s own header parsing.
- Have `verify_access_token` check revocation in both modes, or rename it `_verify_signature_only` and make it private.
- Add a lint or test that fails when `verify_access_token` is imported in `routes/`.

### SEC-7 — P2: Credential-stuffing controls are per-IP only and trust `X-Real-IP` blindly
**Evidence:**
- `core/dependencies.py` L15: `request.headers.get("x-real-ip") or get_remote_address(request)`.
- There is no per-account counter in `authenticate_database_user` (L459-480).
- These endpoints have no limit at all: `/auth/accept-invite` (L337; runs PBKDF2), `/auth/refresh`, `/auth/logout`, `/book-appointment`, `/telemetry/report`.
- Bundled nginx overwrites `X-Real-IP` (`infra/nginx.conf` L57), which mitigates spoofing for the compose topology. Any other deployment (direct exposure, an LB or CDN in front of nginx) either lets clients spoof the key or puts all users in one bucket.

**Impact:** Distributed password spraying is unbounded per account, and the rate limiter can be bypassed or turned into a lockout DoS depending on topology.

**Fix:**
- Derive the client IP from a trusted proxy list (uvicorn `--proxy-headers --forwarded-allow-ips=<nginx>`, or Starlette `ProxyHeadersMiddleware`). Do not read `x-real-ip` directly.
- Add per-account throttling with exponential backoff.
- Add limits to `accept-invite`, `refresh`, `book-appointment`, and telemetry.

### SEC-8 — P2: Notification relay abuse (unauthenticated and admin)
**Evidence:**
- `/book-appointment` (`routes/scheduling.py` L316) is anonymous, has no rate limit or CAPTCHA, and sends email (L464-474) and WhatsApp (L476-486) to any `user_email`/`user_phone` in the request, using tenant branding.
- `/email/send` (`routes/communications.py` L30-44) lets any tenant admin email any address with **default-tenant** branding (no `hospital_id`). `req.subject` is inserted into the message body.
- `/whatsapp/send-message` (L60-80) sends to any phone number.

**Impact:**
- Anyone can use the platform to spam or phish with clinic-branded mail, damaging sender reputation.
- Repeated bookings can exhaust slot capacity (booking DoS).
- A tenant admin can impersonate other tenants' branding.

**Fix:**
- Rate-limit and CAPTCHA guest booking. Require the email to be verified before any outbound send (double opt-in), or only send to verified patients.
- Scope `/email/send` to `user.hospital_id` and fixed templates, and drop free-form subjects.

### SEC-9 — P2: `/whatsapp/register-admin` writes a platform-global file from any tenant admin
**Evidence:** `routes/communications.py` L47-57 → `save_whatsapp_config(req.model_dump())` (`services/data_store.py` L343-345) overwrites `backend/data/whatsapp_settings.json`. The schema allows extra fields (`schemas/communications.py` L23), and the response echoes `accessToken`.

**Impact:** Cross-tenant integrity: tenant A overwrites the configuration every tenant shares. The secret is echoed back and stored in plaintext.

**Fix:** Remove this endpoint. The per-tenant `/social/{hospital_id}` already covers the use case. Otherwise, key the config by `user.hospital_id`, encrypt tokens, and never echo them.

### SEC-10 — P2: PII, password hashes, and runtime logs are committed to git
**Evidence (keys and counts only, no values):**
- `git ls-files` tracks the following under `backend/data/`:
  - `hospital_accounts.json`: 11 accounts, including 6 on a real-looking clinic domain. Each has a `hash`/`salt` (PBKDF2, 100k iterations). The hashes did not match the in-source default passwords, so they may be real.
  - `appointments_sync.json`: 16 unique emails and 8 Indian phone numbers.
  - `invoices_sync.json`: 1 email and 1 phone.
  - `audit_traces.jsonl` and `crash_reports.jsonl`: `user_id`, `client_ip`, and 4 `email` keys. They are modified in the working tree, so runtime logs are being versioned.
  - `user_invites.json`: 2 `token` values, which have expired.
  - `supabase_fallback/*.json` and `*.lock` files, despite the `.gitignore` rule at L60.
- Root `.env.example` L35: `POSTGRES_PASSWORD` holds a **non-placeholder** 29-character value. It is below the 32-character production minimum, but it looks real.
- `db/seeds/001_seed_initial_data.sql` L18-22: seed `clinic_users` rows with real-looking clinic emails and hashes are auto-loaded into the DB by `infra/docker-compose.yml` L37 (`docker-entrypoint-initdb.d`). They cannot log in today because `email_verified_at` is NULL and they have no membership.

**Impact:** A PII disclosure (if the data is real) and offline cracking of password hashes. Runtime artifacts in git also mean every developer clone holds PHI-adjacent logs.

**Fix:**
- Remove `backend/data/` runtime files from git with `git rm --cached` and purge history (`git filter-repo`).
- Replace them with clearly synthetic fixtures under `tests/fixtures/`.
- Rotate any credential that may match: the Postgres password and any accounts whose hashes were exposed.
- Ignore `backend/data/**` except fixtures, and stop mounting seeds into production `initdb`.

### SEC-11 — P2: One `JWT_SECRET` is shared by the app, PostgREST, and GoTrue
**Evidence:** `infra/docker-compose.yml` uses `JWT_SECRET` at L33, L57 (`PGRST_JWT_SECRET`), L76 (`GOTRUE_JWT_SECRET`), L94, and L141 (backend). The app signs its own tokens with it (`core/security.py` L134-138).

**Impact:**
- Every app access token is also a validly signed PostgREST JWT. PostgREST switches to the DB role named in the `role` claim (`admin`, `staff`, `super_admin`, `patient`). If a matching DB role ever exists, or the `role` claim set changes, app users get direct DB access.
- A leak of any one component's secret compromises all of them.
- `ANON_KEY` and `SERVICE_ROLE_KEY` are signed with the same key the app trusts. They are currently rejected only because their `iss`/`aud` differ.

**Fix:** Use a separate `APP_JWT_SECRET` for application tokens, or move to asymmetric keys (EdDSA/RS256) with a `kid`. Keep the PostgREST secret confined to the DB stack.

### SEC-12 — P2: Tenant isolation is enforced only in application code; the DB grants the backend unrestricted access
**Evidence:**
- Every PostgREST call uses the service-role key (`services/supabase_service.py` L96-97, `get_headers(use_service_role=True)`).
- RLS is enabled, but the `001`/`002` policies are `USING (true)` (`db/migrations/001_initial_schema.sql` L176-188, `002…` L98-102).
- `003_backend_only_rest_access.sql` revokes grants from `anon`/`authenticated`, which is the only thing stopping public access. `service_role` bypasses RLS anyway.

**Impact:** A single missed `hospital_id` filter in any current or future handler, or any PostgREST filter injection, exposes every tenant. There is no defense in depth.

**Fix:**
- Drop the permissive policies.
- Add tenant-scoped RLS driven by a per-request claim: call PostgREST with a short-lived, backend-minted JWT carrying `hospital_id`, using a non-bypass role.
- At minimum, route access through tenant-parameterised `SECURITY DEFINER` RPCs.
- Add an automated cross-tenant test suite.

### SEC-13 — P2: No offboarding or session-management API; sessions have no absolute lifetime
**Evidence:**
- `routes/team.py` has no endpoint to suspend a membership, change a member's role, remove a member, reset MFA, or revoke all of a user's sessions.
- `tenant_memberships.status` supports `suspended` (`006` L27), but nothing writes it.
- `/auth/refresh` (`routes/auth.py` L438-468) issues a new 30-minute token that keeps the same `sid` indefinitely. There is no `iat` and no absolute session expiry. Mock tokens last 7 days.

**Impact:** Revoking a departing or compromised staff member requires direct DB access, and an active session can be extended forever.

**Fix:**
- Add `PATCH /team/members/{id}` (status, role) with `team.manage` and a ceiling of no self-escalation.
- Add `POST /team/members/{id}/revoke-sessions`. Store `sessions_valid_after` per user and compare it against the token's `iat`.
- Include an `auth_time`/`iat` claim and enforce an absolute session cap of 8-12 h.

### SEC-14 — P2: Public doctor endpoints return raw records and ignore sharing preferences
**Evidence:**
- `routes/hospital.py` L648-651 (`/hospitals/{id}/doctors`), L654-660 (`/doctors`, all tenants when there is no query), and L663-669 (`/doctors/{id}`) return the stored dicts.
- Stored fields include `email`, `phone`, `licenseId`, `regNo`, `calendarId`, and `availability`.
- `share_direct_phone: False` (`onboarding_service.py` L347) is ignored.
- `active_only=false` is publicly accepted, so deactivated doctors can be enumerated. `/hospitals?active_only=false` lists inactive tenants (L613-616).
- In contrast, `_public_doctor()` (L118-128) exists but is not used by these endpoints.

**Impact:** Staff PII is exposed and the platform's doctor roster can be enumerated. In mock mode, doctor emails also grant admin via SEC-2.

**Fix:** Pass the output through `_public_doctor()` and honour the sharing preferences. Require ADM for `active_only=false`, and require a `hospital_id` on `/doctors`.

### SEC-15 — P2: Unauthenticated, unbounded telemetry ingestion
**Evidence:**
- `routes/telemetry.py` L38-47 has no auth and no rate limit, and appends to `backend/data/crash_reports.jsonl`, plus the audit log at L50.
- `schemas/telemetry.py` sets `max_length` only on `request_id` (L59). `stack_trace`, `error_message`, and `component_stack` are unbounded.

**Impact:** Disk-exhaustion DoS, and attackers can forge "audit" entries.

**Fix:** Add `max_length` limits, a body-size limit, a rate limit, and an optional signed client token. Write to a bounded, rotated sink that is separate from the audit trail.

### SEC-16 — P3: Error and configuration leakage
**Evidence:**
- `routes/scheduling.py` L450-453 returns the upstream Google error text (`detail=f"Google Calendar API Error: {cal_res.get('error')}"`).
- `services/onboarding_service.py` L284 returns exception text in a 400.
- `core/totp.py` L18 raises *"MFA_ENCRYPTION_KEY must be a valid Fernet key."* as a ValueError, which `/auth/login` returns as a 401 detail (`routes/auth.py` L87-88) outside production.
- `routes/dispensary.py` L41 returns `str(PartnerInventoryUnprovisioned)`.
- FastAPI `/docs` and `/openapi.json` are enabled unconditionally (`main.py` L82-102; there is no `docs_url=None`).

**Fix:** Map these to generic messages with an incident ID and log the details server-side. Disable the docs when `IS_PRODUCTION`, or put them behind SA.

### SEC-17 — P3: Password hashing strength and user enumeration
**Evidence:**
- `core/security.py` L101 uses PBKDF2-HMAC-SHA256 with 100,000 iterations. OWASP 2023 recommends 600k, or Argon2id.
- `team_service.py` L474-475 returns before running PBKDF2 when the email is unknown, which creates a timing oracle.
- `hash_password` enforces complexity during verification as well (L94-97). That is harmless, but it couples the policy to verification.

**Fix:** Move to Argon2id (`argon2-cffi`) and re-hash on next login. Run a dummy hash for unknown users so timing is equal.

### SEC-18 — P3: Invitation tokens are sent in URL query strings
**Evidence:** `routes/auth.py` L272 and L308, and `routes/team.py` L137 build `{FRONTEND_URL}/join?token=…`.

**Impact:** The token can leak through `Referer` headers, proxy/access logs, and browser history, and it stays valid for 7 days.

**Fix:** Put the token in a URL fragment (`#token=`), or exchange it on first load for a short-lived server-side nonce. Shorten the TTL to 24-72 h.

### SEC-19 — P3: Client-controlled tenant headers are trusted as context
**Evidence:**
- `core/audit.py` L123-128 sets `request.state.hospital_id` from `X-Hospital-ID`/`X-Tenant-ID` with no validation, and reflects it in the response header (L194).
- That value is used as a tenant fallback in `routes/billing.py` L81 (super-admin invoice creation), `routes/dispensary.py` L73 (anonymous/SA inventory read), and `routes/scheduling.py` L670 (re-checked afterwards).
- The audit `client_ip` is `request.client.host`, which is always the nginx container because uvicorn does not run with `--proxy-headers` (`backend/Dockerfile` L37). The forensic IP is therefore useless.

**Fix:** Treat the header as display/branding only. Never use it as an authorization or tenant source. Validate it against known tenants. Record the real client IP through trusted proxy headers.

### SEC-20 — P3: Third-party secrets are stored in plaintext and echoed; mock onboarding hands patient tokens to admins
**Evidence:**
- `services/onboarding_service.py` L185 (`paymentGateway.apiKey`), L208 (WhatsApp `apiToken`), and L218 (Instagram `accessToken`) are written to `hospitals.json` in plaintext.
- `/onboard` returns the raw `created_hospital` (`onboarding_service.py` L298, via `routes/hospital.py` L249).
- In mock mode, `/onboard?target=patient` with a `password` returns the patient's JWT to the admin (`onboarding_service.py` L382-389, L433), which lets the admin impersonate the patient.

**Fix:** Encrypt integration secrets with a KMS or Fernet key, keep them write-only, and return only `_public_hospital()`. Never issue end-user tokens to an operator.

### SEC-21 — P3: RBAC hygiene in the team service
**Evidence:**
- `list_roles`, `list_members`, and `list_invitations` (`services/team_service.py` L265-266, L307-308, L321-322) call `ensure_default_roles`, which PATCHes `tenant_roles` and the `hospitals` row (L202-262). A GET with only `team.read` therefore performs writes.
- `create_role` (L269-304) lets a `roles.manage` holder create a role with permissions they do not hold. This is not exploitable today because only ADM can invite, i.e. assign roles.
- `_tenant_id` (`routes/team.py` L28-39) accepts any super-admin `hospital_id` without normalising or checking it exists. This is inconsistent with the lower-casing used elsewhere.

**Fix:**
- Move role seeding to tenant provisioning or a migration, and keep GETs side-effect-free.
- Enforce "can only grant permissions you hold".
- Normalise tenant IDs in one helper.

---

## 4. Recommended Remediation Order
1. **Before any deployment:** SEC-2 (fail-closed mock gating and removal of mock auth routes), SEC-10 (purge committed data and rotate credentials), SEC-3 (MFA enrollment), SEC-4 (alert scoping).
2. **Before onboarding real tenants:** SEC-1 (patient identity design with verified email and patient_id-only scoping), SEC-12 (DB-level tenant isolation), SEC-11 (key separation), SEC-13 (offboarding and session caps), SEC-5/SEC-7 (MFA and login throttling), SEC-6 (single auth dependency).
3. **Hardening:** SEC-8, SEC-9, SEC-14, SEC-15 through SEC-21.

## 5. Not verified / out of scope
- I did not execute any request against a running server, so all mock-mode exploit chains are code-traced only.
- `services/supabase_service.py` query construction (PostgREST filter injection) was reviewed only where called from the auth and team code.
- Frontend XSS exposure of the `sessionStorage` token, Kong config (`infra/gateway/kong.yml`), and network exposure beyond `docker-compose.yml` were not assessed.
- I could not determine whether the emails and phones in `backend/data/*.json` belong to real people. Treat them as real until confirmed.
