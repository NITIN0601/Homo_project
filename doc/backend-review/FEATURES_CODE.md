# Backend Production-Readiness Review — Feature Logic & Code Quality

**Scope:** `backend/routes/{hospital,scheduling,billing,clinical_records,dispensary,communications,feedback,google_reviews,telemetry}.py`, the services they call, `core/{currency_utils,timezone_utils,audit,llm_config,google_review_links}.py`, `holiday_utils.py`, and `schemas/`. `backend/venv` was excluded.
**Method:** I read the code statically and ran a few side-effect-free checks with `backend/venv/bin/python` on pure functions (timezone inference, the Jev heuristic, DST slot generation). I did not run the test suite because it may write to `backend/data`. All line numbers refer to the files as they are now.
**Note:** `core/config.py:180-181` refuses `USE_MOCK_DATA=true` when `APP_ENV=production`. In production, every endpoint gated by `if not settings.USE_MOCK_DATA: raise 503` is therefore **turned off**.

---

## 1. Summary

The codebase has a sensible safety posture: risky features (clinical AI, billing, clinical records, audio, OCR) return 503 in production rather than running half-built. That also means **most of the Admin and Patient dashboards do not work in production**. The features that are live in production are:

* hospital and doctor management, stored in **local JSON files**;
* public booking and reception scheduling, using **local JSON plus a best-effort Supabase mirror**;
* partner inventory, read-only;
* feedback, Google reviews, communications, and telemetry.

Of these, scheduling has the most serious correctness problems:

1. **Split-brain storage.** Capacity checks read node-local JSON, while appointment lists read Supabase. A failed Supabase sync is swallowed, so the booking still reports success. Running more than one instance or container can double-book slots and lose appointments.
2. **No lifecycle in production.** Bookings can be created, but `PUT /appointments/{id}/status` returns 503 in production. Reception cannot cancel, complete or mark no-show. In mock mode there is no state machine at all.
3. **Timezone errors.** Google Calendar events are hard-coded to `Asia/Kolkata`. Location-based timezone inference gets real places wrong (for example, York, UK resolves to `America/New_York`, and unknown countries resolve to `Asia/Kolkata`). Every slot for an affected tenant is shifted.
4. **Silent fake success in communications.** Missing credentials produce `success: True` with `mock_delivered`, in production as well. The Resend sender is hard-coded to the sandbox address `onboarding@resend.dev`. WhatsApp sends free-form text with no template. Guest-controlled names go into HTML emails without escaping.
5. **Unauthenticated abuse paths.** Guest booking has no rate limit or CAPTCHA, which allows slot exhaustion and using the clinic as an email/WhatsApp relay. Telemetry is unauthenticated and writes unlimited data to disk. `/validate-payment` is unauthenticated, receives card numbers (PANs) and returns them in full.

Money is handled as `float` throughout. There is no payment gateway, signature or webhook verification, invoice state machine or idempotency. Inventory has no dispense/decrement path. Clinical records have no immutability or amendment model. These features are acceptable as demos but are not built for production.

On code quality there are several large files (`supabase_service.py` 891 lines, `scheduling.py` 763, `hospital.py` 714, `clinical_records.py` 553, `timezone_utils.py` 553). Resend email code is duplicated four times. There is a lot of dead code (`audio_manager`, `voicestudio_client`, `shared/data_store.py`, `shared/supabase.py`, the `structure_with_*` LLM functions, `send_visit_followup_and_feedback`, `send_doctor_onboarding_email`, `get_whatsapp_config`). Blocking file locks and synchronous HTTP calls run inside `async` handlers, and broad `except Exception` blocks are common. Runtime data files (`audit_traces.jsonl`, `crash_reports.jsonl`, `user_invites.json`, `hospital_accounts.json`, `visits_sync.json`, and others) are **tracked in git**.

**Findings count:** 3 × P0 · 16 × P1 · 19 × P2 · 6 × P3 (44 findings; several bundle related issues)

---

## 2. Feature Readiness Matrix

Status legend: **Production-ready** = works in production with minor gaps · **Partial** = works in production with significant correctness or durability gaps · **Demo-only** = synthetic output, or only works when `USE_MOCK_DATA=true` · **Disabled** = returns 503 / not implemented in production.

### 2.1 SUPER ADMIN dashboard

| Feature | Endpoints | Service(s) | Status | Key gaps |
|---|---|---|---|---|
| Hospital onboarding | `POST /super-admin/onboard-hospital`, `POST /onboard?target=hospital`, `POST /hospitals` | `onboarding_service.onboard`, `hospital_service.create_hospital` | **Partial** | Stored in a JSON file (`hospital_service.py:119-133`, no lock; lost updates). Placeholder values written into real records (`+91 98450 12345`, `Bengaluru`, `123 Healthcare Way` at `hospital_service.py:188-197`). Timezone inference bug (FEAT-9). Payment and social secrets stored in plaintext (`hospital_service.py:235-269`). |
| Hospital edit | `PUT /super-admin/hospitals/{id}` | `hospital_service.save_hospital` | **Partial** | Accepts a raw `dict` and assigns any key (`routes/hospital.py:300-372`). Bypasses the feature whitelist, `adminCustomization` validation and the `isActive` semantics. Wrong error text at line 363. |
| Hospital deactivate/delete | `DELETE /super-admin/hospitals/{id}?permanent=` | `hospital_service.delete_hospital` | **Partial** | A hard delete removes the tenant and its doctors but leaves appointments, invoices and feedback orphaned. The doctor cascade failure is swallowed (`hospital_service.py:297-312`). |
| Feature and customization governance | `PUT /super-admin/hospitals/{id}/features`, `PUT …/customization-policy`, `PATCH /hospitals/{id}/features` | `hospital_service.save_hospital` | **Production-ready (logic)** / Partial (storage) | Whitelists are correct. Read-modify-write on a JSON file has no lock. |
| AI governance / LLM configuration | `GET/PUT /hospitals/{id}/ai-governance`, `GET /ai/providers` | `ai_governance`, `ai_provider_catalog`, `core/llm_config` | **Disabled** (PUT returns 503 in production, `routes/hospital.py:420-421`); catalog reports `available: False` | `HospitalLLMSchema.provider` is a free string and `endpointUrl` is unvalidated (`core/llm_config.py:12-14`), which becomes an SSRF risk once enabled. Default model `gemini-1.5-flash` does not match `gemini-2.5-flash` in `llm_scribe.py:47`. |
| Currency catalog | `GET /currency-options` | `core/currency_utils` | **Production-ready** | Uses CLDR via Babel. `format_currency` assumes 2 decimal places (`currency_utils.py:125`) and is used only by tests. |
| Holiday calendar configuration and sync | `POST /calendar/holidays/sync`, `GET /calendar/holidays`, `GET /calendar/check-date` | `calendar_service`, `holiday_utils` | **Partial** | Display-only: holidays are **not enforced** in slot capacity (FEAT-14). No stale-cache fallback on network failure. A `ValueError` from `build_google_holidays_feed` is not caught and becomes a 500. |
| Super-admin doctor edits | `PUT /super-admin/hospitals/{h}/doctors/{d}`, `DELETE …` | `doctor_service` | **Partial** | See the Admin "Doctors" row. |

### 2.2 ADMIN (hospital) dashboard

| Feature | Endpoints | Service(s) | Status | Key gaps |
|---|---|---|---|---|
| Doctor roster CRUD | `POST /doctors`, `PUT /doctors/{id}`, `DELETE /doctors/{id}` | `doctor_service` | **Partial** | Mass assignment through raw `dict` plus `doc.update(payload)` (`routes/hospital.py:450,473`). Deactivating or hard-deleting a doctor ignores their future confirmed appointments (FEAT-15). `delete_doctor` bypasses `_roster_lock` (`doctor_service.py:144-167`). Inactive doctors cannot be edited or reactivated (`get_doctor` returns `None` for inactive). |
| Branding and customization | `PUT /hospitals/{id}/customization` | `hospital_service.update_hospital_customization` | **Partial** | Super-admin path can set `currency`/`currencySymbol` directly (`hospital_service.py:335-336`), bypassing the `currencyOverride` logic enforced in `routes/hospital.py:337-339`. Doctor sync failure is swallowed (`:372`). |
| Slot availability | `GET /scheduling/availability` | `scheduling_service.slot_capacity` | **Partial** | Cost is O(days × slots × appointments × doctors). One legacy appointment with no date turns the whole query into a 422 (`scheduling_service.py:106-107`). DST gaps are not handled (FEAT-21). |
| Reception direct booking | `POST /appointments` | `scheduling_service`, `data_store` | **Partial** | Can create a *future* appointment already marked `Completed`/`No-Show` (`schemas/scheduling.py:62`, `routes/scheduling.py:585`). JSON store plus best-effort Supabase (FEAT-1). |
| Assign doctor | `PUT /appointments/{id}/doctor` | same | **Partial** | `assert doctor is not None` (`:603`). An appointment with a *simulated* calendar event can never be reassigned (`:599`, see FEAT-8). |
| Appointment status (cancel / complete / no-show / in-consultation) | `PUT /appointments/{id}/status` | `data_store.update_appointment_status` | **Disabled in production** (`routes/scheduling.py:636-640`) | No transition rules in mock mode either (FEAT-2). |
| Doctor leave / calendar blocks | `GET/POST/PATCH/DELETE /blocked-dates` | `data_store` | **Partial** | Conflict detection is good. Writes go to a JSON file only and are **never synced to Supabase**, so blocks are lost across instances. `GET` lets role `admin` bypass the permission check (`:667`). |
| Google Calendar sync | (inside `POST /book-appointment`) | `google_calendar` | **Partial / simulated** | Hard-coded IST timezone, a fake success when credentials are absent, and a blocking SDK call (FEAT-8). |
| Consultation invoices | `GET/POST/PUT /consultation-invoices`, `GET …/{id}/export` | `data_store` | **Disabled in production** (`billing.py:48,66,139,254`) | `float` money, no state machine, amount editable after `paid`, ID collisions on millisecond timestamps, no locking (FEAT-11). |
| Payment validation | `POST /validate-payment` | `PaymentValidator` | **Demo-only** (offline Luhn and regex check) | Unauthenticated, receives PANs and echoes them in full (FEAT-12). No gateway, signature or webhook. |
| Medicine orders and logistics | `GET/POST /orders`, `GET /logistics/track/{id}` | `data_store` | **Disabled in production** (`billing.py:178,196,336`) | Client sets the price, total and `status: delivered` (FEAT-13). No stock decrement. |
| Dispensary: partner inventory read | `GET /hospitals/{id}/inventory` | `supabase_service.fetch_partner_inventory` | **Production-ready (read-only)** | — |
| Dispensary: legacy list, update, restock | `GET /inventory`, `PUT /inventory/{id}`, `POST /inventory/{id}/restock` | `data_store`, `supabase_service` | **Disabled in production** (`dispensary.py:62,88,111`) | Update **creates** an item if the ID is missing (`data_store.py:302-313`). Field name mismatch (`stockQty` vs `stock` / `stock_qty`). Restock defaults to 10 when no body is sent. No dispense/decrement, so the negative-stock check is never exercised. Cross-tenant bypass for `admin` in mock mode (`dispensary.py:47`). |
| Email notification | `POST /email/send` | `email_service` | **Partial / misleading** | Ignores `subject` and `body`, sends the appointment-confirmation template, always returns `success: True` (FEAT-6). |
| WhatsApp admin registration | `POST /whatsapp/register-admin` | `data_store.save_whatsapp_config` | **Demo / broken** | Writes one **global** (not per-tenant) file that nothing reads, and returns the access token in the response (FEAT-7). |
| WhatsApp send | `POST /whatsapp/send-message` | `social_media_service` | **Partial** | Ignores `req.message`, always returns `dispatched: True`, no template, falls back to the platform token (FEAT-5, FEAT-6). |
| Social profiles configuration | `GET/PUT /social/{id}`, `POST /social/{id}/instagram/send` | `social_media_service` | **Partial** | Arbitrary keys accepted (`social_media_service.py:258-262`). Tokens stored in plaintext. Untyped `payload: dict`. |
| Feedback moderation | `GET/PATCH/DELETE /feedback` | `feedback_service` | **Production-ready** | Mock-mode read-modify-write has no lock. Delete is a hard delete, while the list filters `status != deleted`, which is inconsistent. |
| Google reviews | `GET /hospitals/{id}/google-reviews` | `google_places_reviews` | **Production-ready** | Not cached, so every page view is a paid Places call; the only cap is 15 requests/min per IP. |
| Clinical AI (parse, Jev classify, repertorize, audio, OCR) | `/ai/*`, `/recordings/*`, `/patients/{id}/upload-prescription`, `/prescriptions/upload` | `llm_scribe`, `typesafe_jev_service`, `audio_manager` | **Disabled in production**; **Demo-only** in mock mode | Jev sends raw PHI to an outside API when a key is set, and its heuristic is negation-blind (FEAT-10). |
| Clinical records and visit summaries | `GET/POST /patient-records`, `GET/POST /visit-summaries`, `/patients/{id}/visits`, `/remedies/prescribed/{id}` | `supabase_service`, `data_store` | **Disabled in production** | POST visit summary returns the **entire store** (FEAT-4). No immutability or amendments (FEAT-16). |
| File hash de-duplication | `POST /upload/check-file-hash` | `supabase_service.check_and_insert_file_hash` | **Partial (enabled in production)** | Not tenant-scoped. The hash is supplied by the client and never verified. `file_name` and `mime_type` are unvalidated (FEAT-17). |
| Telemetry | `POST /telemetry/report` | `routes/telemetry` | **Partial** | Unauthenticated, no rate limit, no field length limits (FEAT-3). |

### 2.3 PATIENT dashboard

| Feature | Endpoints | Service(s) | Status | Key gaps |
|---|---|---|---|---|
| Booking policies | `GET /hospitals/{id}/booking-policies` | — | **Production-ready** | Versioned SHA-256 of the policy content; good. |
| Book appointment (guest or patient) | `POST /book-appointment` | `scheduling_service`, `continuity_service`, `google_calendar`, notifications | **Partial** | FEAT-1, FEAT-5, FEAT-8, FEAT-19, FEAT-20. Guests can book using someone else's email, and the appointment then shows up in that patient's dashboard. |
| Continuity of care | `GET /scheduling/continuity-preference` | `continuity_service` | **Partial** | `next_available_date` is always `None` (`continuity_service.py:192`). Sorting by `"10:00 AM"` strings is wrong (`:117`). Any staff member can probe PHI without the `appointments.read` permission. |
| My appointments | `GET /appointments` | `supabase_service`, `data_store` | **Partial** | Fetches **all tenants' appointments** without pagination, then filters in memory. Writes N full-file rewrites to local JSON on every GET (FEAT-18). |
| My records, visits, remedies | `/patient-records`, `/patients/{id}/visits`, `/remedies/prescribed/{id}`, `/visit-summaries` | — | **Disabled in production** | — |
| Prescription upload | `/prescriptions/upload` | — | **Disabled** (explicit "not implemented") | — |
| My invoices | `GET /consultation-invoices` | — | **Disabled in production** | — |
| Orders and tracking | `/orders`, `/logistics/track/{id}` | — | **Disabled in production** | — |
| Feedback | `POST /feedback` | `feedback_service` | **Production-ready** | Rate limited at 10/min, tenant-scoped, `extra="forbid"`. |
| Clinic and doctor public profile | `GET /hospitals`, `/hospitals/{id}`, `/hospitals/{id}/doctors`, `/doctors`, `/doctors/{id}` | `hospital_service`, `doctor_service` | **Partial** | `/doctors*` returns **raw** doctor records (email, phone, licenseId, calendarId), ignoring `sharingPreferences` (FEAT-22). `?active_only=false` lists deactivated tenants to anyone. |

---

## 3. Findings

Format: **ID — title (severity)**, followed by evidence, impact and fix.

### P0 — blockers

**FEAT-1 — Split-brain appointment storage causes double booking and silent data loss (P0)**
- Evidence:
  - Capacity and conflict checks read node-local JSON: `routes/scheduling.py:89-90` (`get_all_appointments(use_cache=False)`), `:119`, `:169`, and `continuity_service.py:95`.
  - The write goes to local JSON first (`:424` `save_appointment`), then a best-effort mirror (`:488` `await sync_appointment_to_supabase`).
  - `supabase_service.py:410-450` returns `None` on HTTP or network error after only an admin alert, so the route still returns `"status": "success"`.
  - Lists read Supabase first and fall back to JSON (`routes/scheduling.py:539-546`).
  - The lock is a file `flock` on the local disk (`data_store.py:50-81`), which does nothing across containers or hosts.
- Impact: With more than one instance, or after any container restart (ephemeral disk), two patients can get the same doctor and slot. Bookings acknowledged to patients may exist on only one node. Blocked dates are never synced to Supabase at all.
- Fix: Make Postgres/Supabase the single source of truth for appointments and blocks. Enforce a unique constraint or exclusion constraint on `(hospital_id, doctor_id, tstzrange(start,end))` for active statuses, plus a reservation row for unassigned "Pending" capacity. Do the capacity check and insert in one transaction (`SERIALIZABLE` or `SELECT … FOR UPDATE`). Fail the request if persistence fails. Remove the local JSON path when not in mock mode.

**FEAT-2 — Appointment lifecycle unavailable in production, and no state machine anywhere (P0)**
- Evidence:
  - `routes/scheduling.py:636-640` returns 503 whenever `USE_MOCK_DATA` is false, while booking (`:316`), direct create (`:561`) and assign (`:591`) stay enabled.
  - In mock mode, any transition is accepted: `schemas/scheduling.py:11` and `routes/scheduling.py:642-653` only check that a doctor exists, and re-check capacity only when leaving `Cancelled`. So `Completed → Pending`, `No-Show` for a future slot, and `In Consultation` a week ahead are all allowed.
  - Direct create allows `status="Completed"` for a future date (`schemas/scheduling.py:62`, `routes/scheduling.py:585`).
  - `update_appointment_status` reads with the 3-second cache (`data_store.py:185-193`), so it can overwrite another worker's writes.
- Impact: Reception cannot cancel or no-show appointments in production, so cancelled slots stay consumed. In mock/demo mode, clinical status can be corrupted.
- Fix: Define an explicit transition table (for example `Pending→Confirmed|Cancelled`, `Confirmed→In Consultation|Cancelled|No-Show`, `In Consultation→Completed`). Add time guards (no `No-Show`/`Completed` before start, no `In Consultation` outside a window). Record an audit event per transition, and implement it against the durable store from FEAT-1.

**FEAT-3 — Most Admin and Patient features are disabled in production; telemetry is open to abuse (P0 readiness)**
- Evidence:
  - 503 gates on: invoices (`billing.py:48,66,139,254`), orders/tracking (`:178,196,336`), inventory writes (`dispensary.py:62,88,111`), clinical records (`clinical_records.py:164,197`), visit summaries and timelines (`:353,368,380`), AI (`:104,483,503`), audio (`:291-302`), OCR (`:458-462`), AI-governance edits (`hospital.py:420`).
  - `routes/telemetry.py:38-75`: no authentication, no `@limiter.limit`, no field `max_length` on `error_message`, `stack_trace`, `incident_id`, `error_name`, `route` (`schemas/telemetry.py:56-73`), and append-only writes to `data/crash_reports.jsonl` with no rotation (`telemetry.py:22-35`). `incident_id`, `error_name`, `route`, `source` and `user_action` are not scrubbed for PHI.
- Impact: Billing, dispensary writes and all patient records and invoices cannot launch. Anyone can fill the disk through telemetry.
- Fix: Track these as launch-gating work items, each with a durable tenant-scoped design. For telemetry: add authentication or a signed client token, a per-IP limit, `max_length` on every field, PHI scrubbing on all string fields, and log shipping (no local append-only file).

### P1 — high

**FEAT-4 — `POST /visit-summaries` returns every patient's visit file (P1; P0 if mock mode ever holds real data)**
- Evidence: `data_store.py:256-266`, where `save_visit_summary` **returns `current`**, the entire `{patient_id: file}` store across all tenants. `clinical_records.py:418,432-436` returns it as `"record": saved`. The payload is an unvalidated `dict` (`:408`), stored verbatim. `hospitalId` is never stamped from the actor, so staff list filtering (`:396-402`) cannot see new files. For a new patient, `check_phi_access_permission` (`:355-360`) gets a synthetic file without `hospitalId` and returns 403, so the first visit can never be created.
- Fix: Return only the saved visit. Use a typed schema. Stamp `hospitalId`, `authorId` and `createdAt` on the server. Create the patient file through an explicit admission or registration flow.

**FEAT-5 — Guest booking is an unauthenticated slot-exhaustion and messaging-relay surface (P1)**
- Evidence: `POST /book-appointment` (`routes/scheduling.py:316`) has no rate limit (the only `limiter.limit` uses are in auth, clinical, feedback, team and google_reviews). There is no CAPTCHA and no idempotency key, and nothing stops the same email or patient booking many slots. Each request sends an email to an arbitrary address with CC to the clinic admin (`email_service.py:121-127`) and a WhatsApp message to an arbitrary phone (`routes/scheduling.py:476-486`). `user_name`, `description` and `summary` have no length limits (`schemas/scheduling.py:74-94`).
- Impact: A script can reserve every slot, and the clinic's sender reputation and WhatsApp quota can be abused.
- Fix: Per-IP and per-email limits, CAPTCHA or OTP for guests, a maximum number of active future bookings per identity, an `Idempotency-Key` header, length limits, and email verification before confirmation.

**FEAT-6 — Communications report success that did not happen (P1)**
- Evidence:
  - `communications.py:35-44`: `/email/send` discards `req.subject` and `req.body`, sends the booking template with `"Valued Patient"`, and returns `success: True` / "Email delivered" even when `res.success` is false.
  - `:66-80`: `/whatsapp/send-message` discards `req.message` and returns `success: True, dispatched: True` regardless. A super admin's `hospital_id` is `None`, so it resolves to the default tenant.
  - Missing keys produce `success: True, status: mock_delivered` **in production** (`email_service.py:129-137`, `:244-252`; `notification_service.py:175-183`, `:354-361`; `social_media_service.py:174-186`, `:231-241`).
  - `notification_service.py:399` counts `mock_delivered` as success.
- Fix: When not in mock mode, return `success: False, status: "not_configured"`. Honour the request body (with escaping) or remove the parameters. Pass through the provider's status.

**FEAT-7 — WhatsApp registration is global, unused and leaks its token (P1)**
- Evidence: `communications.py:47-57` calls `save_whatsapp_config(req.model_dump())`, which writes the single file `whatsapp_settings.json` (`data_store.py:328-345`) regardless of tenant. The schema has `extra="allow"` (`schemas/communications.py:23`). The response echoes `config` including `accessToken`. `get_whatsapp_config` is never called anywhere; sending reads `hospital.socialMedia.whatsapp` instead.
- Fix: Remove the endpoint, or route it to `update_hospital_social_config` with tenant scoping. Store tokens in a secret store and never return them.

**FEAT-8 — Google Calendar uses the wrong timezone, fakes success, and blocks the event loop (P1)**
- Evidence:
  - `google_calendar.py:17` sets `BUSINESS_TIMEZONE = "Asia/Kolkata"`, used for every event (`:102-109`). The route passes the raw client `req.start_time` (`routes/scheduling.py:438`), which may be naive, instead of the facility-normalized `start`.
  - When the credentials file is missing, the function returns `success: True` with `event_id: gcal_sim_…` (`google_calendar.py:123-133`). That ID is stored (`routes/scheduling.py:456-458`) and then blocks reassignment forever (`:599`).
  - `service.events().insert(...).execute()` is a synchronous HTTP call with no timeout, inside an `async` path (`google_calendar.py:144`), and the client is rebuilt on every call (`:46-67`).
  - The event description includes the patient's name and email (`:101`), sending PHI to Google, which requires a BAA.
- Fix: Use `start.isoformat()` (timezone-aware) with the tenant timezone. Return `status: not_configured, success: False` when credentials are absent. Run the call with `asyncio.to_thread` and a timeout and retry policy. Minimize PHI in the event (a reference only).

**FEAT-9 — Location-based timezone inference gives wrong answers (P1)**
- Evidence: `core/timezone_utils.py:229-394` uses bidirectional substring matching on the city (`c in city_clean or city_clean in c`), evaluated **before** the country and ignoring it. The fallback is `Asia/Kolkata` (`:552-553`). Onboarding uses it whenever the timezone is absent *or equals the schema default `Asia/Kolkata`* (`services/onboarding_service.py:133-144`, `schemas/hospital.py:215`). Verified with the venv:
  - `('United Kingdom','','York')` → `America/New_York`
  - `('Canada','','London')` → `Europe/London`
  - `('United States','','Delhi')` → `Asia/Kolkata`
  - `('Kenya','','Nairobi')` and `('Brazil','','Sao Paulo')` → `Asia/Kolkata`
  - `('Spain','','Madrid')` → `Europe/Paris`

  `get_timezone_details` reports `UTC+05:30` on any error (`:126-132`).
- Impact: `hours.timezone` drives `slot_start` for every booking, so the whole schedule is shifted by hours.
- Fix: Require an explicit IANA timezone at onboarding, and offer only suggestions derived from the ISO country code (CLDR `get_timezone` / `pytz.country_timezones`). Never fall back silently.

**FEAT-10 — Jev "triage" sends PHI to an outside service and returns misleading results (P1)**
- Evidence:
  - `typesafe_jev_service.py:78-96`: if `TYPESAFE_API_KEY` is set and does not start with `dummy`, the raw `state` (clinical text) is posted to `https://api.typesafe.ai/v1/classify`. There is no redaction, consent or BAA gate; only `require_tenant_ai_enabled` plus mock mode.
  - It uses **synchronous** `httpx.post` inside an `async` route (`clinical_records.py:485,512`).
  - The local heuristic ignores negation. Verified: `"Patient denies pain, no bleeding, no swelling"` → `is_emergency: True, probability 0.95`. Confidence is hard-coded at `0.92` (`:163`).
  - `custom_questions` (a dict of dicts) yields `{}`, because the `isinstance` checks expect the dataclasses (verified).
- Fix: Remove the network path until it passes legal review. Use `AsyncClient` and a redaction pipeline. Drop the "probability"/"confidence" fields or label them `heuristic`. Validate `custom_questions` with a schema.

**FEAT-11 — Billing does not follow money-handling rules (P1; disabled in production, blocks enabling)**
- Evidence:
  - `amount: float` (`schemas/billing.py:43,76`); `consultationFee` is a `float` (`doctor_service.py:136`, `schemas/hospital.py:147,166`); order prices are `priceINR` / `totalAmountINR` floats (`schemas/billing.py:98,115`), with the currency hard-coded in the field name.
  - Precision is checked with `Decimal(str(float))` (`billing.py:117`).
  - Invoice IDs are `INV-{ms timestamp}` (`:70`) and collide under concurrency. The duplicate check plus `save_invoice` has no lock (`:123-125`, `data_store.py:212-235`).
  - `PUT` accepts any `status` (`paid → pending`, `cancelled → paid`), any `amount` after payment, and a free-form `transactionRef`/`paidAt` with no verification (`billing.py:131-155`).
  - There is no payment-provider integration, webhook signature (HMAC) verification or idempotency key. `paymentGateway.apiKey` is stored in plaintext on the tenant (`hospital_service.py:235-241`).
  - Export falls back to `"₹"` and `settings.DOCTOR_NAME` (`billing.py:268,322`) and shows the float as-is (no locale or precision formatting).
- Fix: Use integer minor units (or `Decimal` with `condecimal`), store the currency per invoice, use UUID or sequence IDs, and add a state machine (`draft→issued→paid|void`, with paid invoices immutable and refunds as credit notes). Integrate the gateway with signed webhooks, an idempotency key and reconciliation. Keep secrets in a vault.

**FEAT-12 — `/validate-payment` handles full card numbers without authentication (P1)**
- Evidence: `billing.py:159-166` has no authentication dependency and no rate limit. `PaymentValidator` returns `sanitized_input` (the full PAN) in the response (`payment_validator.py:162,175,209,…`), even though it also computes a `masked` value.
- Impact: Brings the API into PCI-DSS scope, and the endpoint works as a free card-number oracle.
- Fix: Validate on the client, or use the gateway's tokenization or hosted fields. If kept, require authentication, rate-limit, and return only the masked value.

**FEAT-13 — Order pricing and status are set by the client (P1; disabled in production)**
- Evidence: `CreateOrderRequest` accepts `items[].priceINR`, `totalAmountINR` and `status ∈ {processing, dispatched, delivered, cancelled}` (`schemas/billing.py:92-118`). `billing.py:221-235` only sets a default status. A patient can create a `delivered` order with `totalAmountINR=0`. No inventory reservation or decrement takes place.
- Fix: Look up prices on the server from inventory, compute totals on the server, force `status="processing"` on create, and reserve or decrement stock in the same transaction with a `stock_qty >= qty` guard.

**FEAT-19 — HTML injection in tenant-branded emails (P1)**
- Evidence: Values are interpolated into HTML unescaped: `customer_name` (`email_service.py:82`, `notification_service.py:118`), `appointment_time` (which for `/email/send` is the admin's `subject`, `communications.py:38`), `custom_message` (`notification_service.py:285`), `name` (`:309`), remedy names and `chief_diagnosis` (`:99-104,126`), and `doctor_name` / `hospital_name` / `invite_url` (`email_service.py:194-219`).
- Impact: Combined with FEAT-5, an anonymous user can send phishing HTML from the clinic's sender.
- Fix: `html.escape` every interpolated value, or move to a template engine (Jinja2 with autoescape). Validate that `invite_url` uses https and the tenant's host.

**FEAT-20 — Resend sender hard-coded to the sandbox address (P1)**
- Evidence: `"from": f"{h_name} <onboarding@resend.dev>"` at `email_service.py:122,238` and `notification_service.py:150,348`. `RESEND_FROM_EMAIL` is loaded but never used (`email_service.py:28`, `notification_service.py:22`).
- Impact: Resend's sandbox sender only delivers to the account owner, so production patient emails fail or are rejected under SPF/DMARC.
- Fix: Use a verified per-tenant or platform sender from configuration, and fail fast at startup if it is missing in production.

**FEAT-5b — WhatsApp delivery will not work as designed (P1)**
- Evidence: `social_media_service.py:133-138` always sends `type: text`, and `template_name` is accepted but ignored (`:110`). Meta rejects business-initiated free-form messages outside the 24-hour customer window, so confirmations and invites fail. When a tenant has no token, the code silently uses the **platform** `settings.WHATSAPP_API_TOKEN` / `WHATSAPP_PHONE_ID` (`:122-123`), so tenant messages go out from the platform number. The phone number is only digit-stripped, not E.164-validated (`:121`).
- Fix: Send approved templates with parameters. Make the platform fallback an explicit opt-in. Validate E.164 with `phonenumbers`.

**CODE-1 — Runtime and PHI-bearing data files are tracked in git (P1)**
- Evidence: `git ls-files backend/data` lists `audit_traces.jsonl`, `crash_reports.jsonl`, `appointments_sync.json`, `invoices_sync.json`, `visits_sync.json`, `user_invites.json`, `hospital_accounts.json`, `supabase_fallback/patient_records.json`, `revoked_tokens.json`, and others. `.gitignore:60-61` ignores only `*.lock` files and rotated audit files.
- Fix: Remove them from the index, add `backend/data/` to `.gitignore` (keeping only fixtures in a separate directory), and rewrite history if any real data was ever committed.

**CODE-2 — Blocking I/O inside `async` handlers (P1)**
- Evidence:
  - `InterProcessLock` takes `threading.Lock` plus `fcntl.flock` (blocking) in every scheduling handler (`routes/scheduling.py:349,448,457,573,594,642,680,743,755`).
  - Every `load_json`/`save_json` does a synchronous file read or write with `fsync` (`data_store.py:92-158`).
  - The Google Calendar SDK call is synchronous (`google_calendar.py:144`).
  - `httpx.post` is synchronous (`typesafe_jev_service.py:80`).
  - `urllib.request.urlopen` fallbacks block (`email_service.py:158,272`).
  - Synchronous `open()` in `voicestudio_client.py:29`.
- Impact: One slow disk, a peer worker holding the lock, or a slow Google call stalls the whole event loop for every tenant.
- Fix: Move persistence to an async database driver, wrap unavoidable blocking calls in `asyncio.to_thread`, and remove the urllib fallbacks (httpx is a hard dependency).

**CODE-3 — Uploaded audio handling has no size, MIME or path safeguards (P1 latent; currently dead code)**
- Evidence: `audio_manager.save_recording_stream` (`:153-182`) takes the extension from the client filename (`:161`), does **not** sanitize `interaction_id` (`:162`; `sanitize_safe_id` exists but is not called here), has no maximum size or MIME/magic check, and writes PHI to disk unencrypted. Nothing imports the module (`grep` finds no importer). `PatientRecordCreate.local_audio_path` / `prescription_image_path` are free strings (`schemas/clinical.py:43-44`).
- Fix: Delete the module, or before enabling audio: enforce a size cap during streaming, check an allow-listed MIME type plus magic bytes, use server-generated UUID filenames, encrypt at rest (object storage with SSE-KMS), and require ownership checks.

### P2 — medium

**FEAT-14 — Public holidays are never enforced in booking (P2).** `operational_slots` checks only the doctor's `schedule.holidays` and `offDays` (`scheduling_service.py:42-46`). The tenant's Google holiday calendar (`calendar_service.py`) is used only by the display endpoints. Fix: include the cached tenant holidays in `slot_capacity`, or materialize them as hospital-wide blocks.

**FEAT-15 — Deactivating or deleting a doctor or hospital leaves live appointments behind (P2).** `delete_doctor_endpoint` (`routes/hospital.py:523-543`) and `delete_hospital` (`hospital_service.py:275-315`) do not check future `Confirmed`/`Pending` appointments. A hard delete removes the doctor and tenant while appointments, invoices and feedback still reference them. The doctor cascade swallows exceptions (`:311-312`). Fix: block the operation, or reassign or cancel future bookings with patient notification; allow soft delete only for clinical entities.

**FEAT-16 — Clinical records have no immutability or amendment model (P2; disabled in production).** `save_visit_summary` prepends arbitrary dicts (`data_store.py:256-266`). There is no versioning, signature, author, `amended_from` or lock after sign-off, and no update or delete history. Clinical audit is emitted only for `VISIT_SUMMARY_RECORDED` (`clinical_records.py:420-425`), with `hospital_id` defaulting to `"default"` (`core/audit.py:95`). Reads (visits, remedies, records) are not audited per event. Fix: use append-only, versioned encounter records with author and signature, amendments as new versions, and audit events for every PHI read and write.

**FEAT-17 — File-hash registry enabled in production with no tenant scoping (P2).** `clinical_records.py:132-157` takes a client-asserted `file_hash`, `file_name` and `mime_type` (`schemas/clinical.py:32-36`, no length, pattern or allow-list). It is global across tenants, so tenant A can learn that a file exists in tenant B (409). The service uses the service-role key (`supabase_service.py:96-103`). Fix: compute the hash on the server from the uploaded bytes, scope uniqueness to `(hospital_id, hash)`, and validate `file_name` and `mime_type`.

**FEAT-18 — `GET /appointments` loads every tenant and rewrites the file N times per request (P2).** `fetch_appointments_from_supabase` selects `*` with no `hospital_id` filter or pagination (`supabase_service.py:585`; PostgREST caps at 1000 rows by default, so data is silently truncated). The route then calls `save_appointment(apt)` per row (`routes/scheduling.py:542-546`), with each call rewriting the whole JSON file, outside `_booking_lock`, racing concurrent bookings. Errors are swallowed at `debug` level (`:546`). Fix: filter on the server by tenant and patient, paginate with keyset pagination, and drop the mirror.

**FEAT-21 — DST and naive datetimes (P2).**
- `slot_start` uses `.replace(tzinfo=ZoneInfo)` (`scheduling_service.py:78`). Verified: `America/New_York` on `2026-03-08` generates and accepts the non-existent `02:30` slot with offset `-05:00`.
- `validate_future_date` compares naive datetimes against the server's local `datetime.now()` (`google_calendar.py:36-41`).
- `createdAt: datetime.now().isoformat()` is naive (`routes/scheduling.py:422`).
- `validate_doctor_schedule` uses naive `datetime.now()` (`scheduling_service.py:95-97`).

Fix: build slots in facility local time and round-trip through UTC to reject or adjust gap and fold times. Use timezone-aware UTC everywhere.

**FEAT-22 — Public doctor endpoints leak contact and licensing data (P2).** `/hospitals/{id}/doctors`, `/doctors` and `/doctors/{id}` return raw records (`routes/hospital.py:648-669`), including `email`, `phone`, `licenseId`, `regNo` and `calendarId`, and ignore `sharingPreferences.shareDirectPhone/Email`. Only `_public_hospital` filters fields. `/hospitals?active_only=false` exposes deactivated tenants. Fix: pass all public doctor reads through `_public_doctor` and apply the sharing preferences.

**FEAT-23 — Mass assignment on hospital and doctor updates (P2).** `update_hospital_details_endpoint(payload: dict)` assigns any key, with a one-level merge (`routes/hospital.py:360-369`). This bypasses `CUSTOMIZABLE_FEATURES` (it can set `features`, `featureLimits`, `adminCustomization`, `isActive`, `socialMedia` tokens, `paymentGateway`). `update_doctor_endpoint` runs `doc.update(payload)` (`:473`), letting an admin set `isPrimary`, `isActive`, `licenseId`, `email` and `calendarId`. `update_hospital_social_config` accepts arbitrary channels and keys (`social_media_service.py:258-262`). Fix: use Pydantic update models with `extra="forbid"` per section.

**FEAT-24 — Continuity endpoint exposes PHI to any staff member (P2).** `routes/scheduling.py:504-529` requires only that the user belongs to the hospital (`_booking_context`). Any staff role, even without `appointments.read`, can enter an email or phone and learn whether that person is a patient, their last visit date and their treating doctor. Fix: require `appointments.read` for non-patients.

**FEAT-25 — Inventory data-model defects (P2; disabled in production).** `update_inventory_item` **inserts** when the ID is not found (`data_store.py:309-313`), creating tenant-less items. `restock` writes `stockQty` (`:321`) while the update schema uses `stock` and the partner schema uses `stock_qty` (`schemas/dispensary.py:20,33`). Restock defaults to 10 when no body is sent (`dispensary.py:120`). There is no expiry check and no batch-level FIFO. Fix: use one canonical schema, return 404 on unknown IDs, and enforce non-negative stock with a database check.

**FEAT-26 — Patient identity spoofing through guest booking (P2).** Guests can use any `user_email` (`routes/scheduling.py:317-323` checks only the format). `scope_items_to_patient_or_admin` matches patients by `patientEmail` (`core/security.py:376-377`, `id_fields` at `scheduling.py:551`), so fake appointments appear in the real patient's dashboard and affect continuity of care. Fix: mark guest bookings as unverified until the email or OTP is confirmed, and match patients on verified IDs only.

**CODE-4 — Read-modify-write on JSON files without locking (P2).** `save_hospital` (`hospital_service.py:119-133`), `delete_hospital` (`:281-295`), `delete_doctor` (`doctor_service.py:149-167`, outside `_roster_lock`), `save_invoice`/`update_invoice` (`data_store.py:212-235`), `save_visit_summary` (`:256-266`), inventory updates (`:302-328`), and feedback in mock mode (`feedback_service.py:29-33,99-112`) all load, mutate and save with only a write lock, so concurrent writers lose updates. `update_appointment_status` uses the cached read (`data_store.py:186`).

**CODE-5 — Audit trail is spoofable, best-effort and local (P2).** `request.state.hospital_id` comes directly from the untrusted `X-Hospital-ID` / `X-Tenant-ID` header (`core/audit.py:123-128`). It is also consumed for authorization-adjacent logic: invoice tenant for super admins (`billing.py:80`), inventory filtering (`dispensary.py:73`), and blocked dates (`scheduling.py:671`). `record_audit_entry` swallows every failure (`:80-87`). The log is a local rotating file (not tamper-evident, lost with the container). The token is verified twice per request (middleware plus route). Fix: derive the tenant from the verified token or host mapping, write to append-only remote storage with hash chaining, and alert on audit write failure.

**CODE-6 — Secrets stored in plaintext tenant JSON (P2).** `paymentGateway.apiKey`, `socialMedia.*.apiToken/accessToken` (`hospital_service.py:235-269`; schemas `schemas/hospital.py:49,64,75`) are persisted in `hospitals.json` and returned to super-admin callers on raw reads. Fix: store a reference to a KMS or Vault secret, and return write-only fields.

**CODE-7 — Service-role key bypasses RLS for every query (P2).** `get_headers(use_service_role=True)` is the default (`supabase_service.py:96-103`), so tenant isolation depends entirely on in-memory Python filters, for example `fetch_patient_records` reads every tenant's records and filters afterwards (`clinical_records.py:256-271`). Fix: use per-request JWTs with RLS, or at minimum server-side `hospital_id=eq.` filters.

**CODE-8 — PII in logs (P2).** Logged values include the phone number (`social_media_service.py:175`), patient email (`notification_service.py:176`), the full Resend error body (`email_service.py:152`), the Meta error body (`social_media_service.py:155`), and request paths containing patient IDs (`core/audit.py:161`). The Gemini key would sit in the URL query (`llm_scribe.py:49`; unreachable code). Fix: mask identifiers and use structured logging with a redaction filter.

**CODE-9 — Hard-coded India/demo values in production paths (P2).**
- `"Bengaluru"` default city (`routes/scheduling.py:461`, `email_service.py:56`, `notification_service.py:42`, `hospital_service.py:194`)
- `+91 98450 12345` (`hospital_service.py:188-191`, `doctor_service.py:129`, `social_media_service.py:28`)
- fee `750.0` (`doctor_service.py:136`)
- `BHMS, MD` (`continuity_service.py:40`, `doctor_service.py:131`)
- consultation type derived from `user_timezone != "Asia/Kolkata"` (`routes/scheduling.py:413-417`)
- `/geo/detect` returns a fabricated timezone (`New_York` for localhost, `Kolkata` for everything else; `:185-218`)
- `format_supabase_appointment` fabricates `"Today"` / `"10:00 AM"` (`supabase_service.py:466-469`)

Fix: require these fields, or return `null`, and remove the heuristics.

**CODE-10 — Google Places reviews are not cached (P2).** `google_reviews.py:11-28` calls Places on every request with `Cache-Control: no-store`. Fix: use a short in-memory TTL cache keyed by place ID, as allowed by Places policy for `place_id` and ratings, or cache the response at the CDN.

**CODE-11 — Availability computation cost (P2).** `get_scheduling_availability` loops days × slots, and each `slot_capacity` re-scans all appointments with `appointment_overlaps_slot` (which parses ISO strings) and calls `operational_slots` (regex parsing) for every doctor (`routes/scheduling.py:166-179`, `scheduling_service.py:139-156`). Fix: pre-index appointments by `(date, doctor)` and compute operational slots once per doctor per day.

### P3 — low

**CODE-12 — Large modules (P3).** `supabase_service.py` (891 lines), `routes/scheduling.py` (763), `routes/hospital.py` (714; mixes public profile, super-admin governance, AI governance and doctor CRUD), `routes/clinical_records.py` (553; hand-rolled authentication in `check_phi_access_permission` duplicates `core/security`), `core/timezone_utils.py` (553; mostly hard-coded city lists, plus a broken dict literal at `:13-35` that repeats `timeZone`, `label`, `region` and `offset` keys, so earlier entries are silently overwritten). Split into routers by dashboard, with a domain service plus a repository layer.

**CODE-13 — Duplication (P3).** Resend sending is implemented four times (`email_service.py:139-162,254-277`, `notification_service.py:185-195,363-375`), each creating a fresh `httpx.AsyncClient` instead of using `shared/http_pool.get_client`. `APPOINTMENTS_FILE` is redefined in `continuity_service.py:18`. The address formatting block is copied three times. `_booking_context` is called twice in booking (`routes/scheduling.py:337` and `:353`).

**CODE-14 — Dead code (P3).**
- `services/audio_manager.py` (276 lines) and `services/voicestudio_client.py` (56): no importers.
- `shared/data_store.py`, `shared/supabase.py`: star re-exports, unused.
- `llm_scribe.structure_with_*` (`:47-139`): unreachable after `_reject_legacy_provider_call()`.
- `llm_scribe.sanitize_patient_context`, `execute_scribe_pipeline`: used only by tests.
- `notification_service.send_visit_followup_and_feedback` (with a `localhost:5173` link and an always-mock WhatsApp, `:72,165-171`) and `email_service.send_doctor_onboarding_email`: never called.
- `data_store.get_whatsapp_config`, `currency_utils.format_currency`: tests only.
- `synthetic_provider_harness`: tests only.

**CODE-15 — Error handling smells (P3).**
- Broad `except Exception` that swallows or downgrades errors: `hospital_service.py:311,372`; `core/audit.py:55,62,146`; `google_calendar.py:42,65,153`; `typesafe_jev_service.py:112`; `email_service.py:161,276`; `voicestudio_client.py:46`; `supabase_service.py:638`; `routes/scheduling.py:545`; `routes/clinical_records.py:124,186,276` (logs without `exc_info`, so failures cannot be diagnosed); `routes/telemetry.py:70`.
- `assert` used for control flow (`routes/scheduling.py:603`).
- `raise exc` instead of a bare `raise` (`core/audit.py:221`).
- `HTTPException(detail=str(exc))` leaks internal messages (`routes/scheduling.py:452`, which returns the raw Google API error to the patient).
- `ValueError` from the holiday feed builder is not caught (`routes/scheduling.py:236-255`).

**CODE-16 — Typing and logging hygiene (P3).**
- Duplicate logger assignment (`clinical_records.py:56,58`).
- Many untyped `payload: dict` parameters (`hospital.py:204,302,450,548`; `communications.py:97,122`; `clinical_records.py:408`).
- f-string logging instead of lazy `%s` (`hospital_service.py:312,314,373`; `social_media_service.py:155,165,175,228,231`; `routes/telemetry.py:63,71`).
- `get_hospital` default-parameter fallback to `"default"` is implicit (`hospital_service.py:50`).
- `PatientRecordCreate.visiting_date` default uses server-local naive time (`schemas/clinical.py:41`).

**CODE-17 — Minor logic issues (P3).**
- `continuity_service.py:117` sorts by `date` / `time` strings (`"10:00 AM"` vs `"09:00 PM"`) using the patient-local `date`, not `hospitalDate`.
- `next_available_date` is never computed (`:192`).
- `_day_allowed` substring matching (`scheduling_service.py:22-34`): `"Mon, Wed"` style lists work, but `"Weekdays"` or `"Monday – Saturday except Thursday"` silently yields wrong days.
- Restock and order IDs accept client-supplied IDs (`billing.py:229`, `schemas/billing.py:107`), which lets clients enumerate or collide.
- The invoice export auto-runs `window.print()` (`billing.py:294`), which is surprising for an API response.

---

## 4. Recommended order of work

1. **Storage foundation (FEAT-1, FEAT-2, CODE-4, CODE-7):** move appointments, blocks, hospitals, doctors and invoices to Postgres with RLS and transactional constraints, and remove the JSON SSOT outside mock mode. This unlocks every feature currently disabled in production.
2. **Abuse and safety (FEAT-3 telemetry, FEAT-5, FEAT-12, FEAT-19, CODE-1):** rate limits and CAPTCHA, body and field limits, HTML escaping, remove PAN echo, purge tracked data from git.
3. **Correctness (FEAT-8, FEAT-9, FEAT-14, FEAT-21):** timezone-correct calendar events, explicit tenant IANA timezone, enforce holidays, DST-safe slot generation.
4. **Honest integrations (FEAT-6, FEAT-7, FEAT-20, FEAT-5b):** no fake success in production, verified sender, WhatsApp templates, tenant-scoped secrets.
5. **Money and clinical models (FEAT-11, FEAT-13, FEAT-16, FEAT-25):** minor-unit money, gateway with signed webhooks, invoice and order state machines, stock decrement, append-only clinical versions with full PHI audit.
6. **Code hygiene (CODE-2, CODE-12…17):** async I/O, split large modules, delete dead code, typed request models.
