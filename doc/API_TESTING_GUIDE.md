# FastAPI REST API Testing Guide

Route contracts were reviewed against source and selected isolated synthetic-backend checks on **2026-11-25**. This is a dated testing reference, not a production-readiness certification; recheck the deployed OpenAPI document before use.

## 1. Complete parameter reference

- [Interactive Swagger / Try it out](http://127.0.0.1:8000/docs)
- [OpenAPI JSON: all paths, methods, parameters, request models, and responses](http://127.0.0.1:8000/openapi.json)
- [Synthetic test-account setup and portal URLs](RUN_AND_TEST_GUIDE.md#test-account-setup)

The schema includes reception assignment, public doctor availability, and calendar-block CRUD. The two `/clinics` GET aliases remain intentionally hidden from Swagger. Operation coverage does not prove that every operation works or is production-ready.

In Swagger, expand an operation to see its path/query/header parameters, examples, and request-body model. Use **Authorize** with the login response's token; the native HTTP bearer scheme adds `Bearer` automatically. This is bearer authentication, not an OAuth authorization-code flow.

Important contract limitations:

- Several endpoints accept generic dictionaries instead of validated request models.
- Many operations still lack explicit typed success-response schemas. Examples below are not generated client-type guarantees.
- Booking needs an enrolled `hospital_id`. An optional `doctor_id` must belong to that partner; omission creates a pending reception reservation, not an implicit primary-doctor booking.
- A feature flag does not establish that its API implementation, provider, persistence, or authorization is production-ready.
- Appointment cancellation sends one authenticated `PUT /appointments/{id}/status` with `{"status":"Cancelled"}`; cancellation reasons are not persisted. All appointment status changes return `503` in real backend mode until durable tenant-scoped scheduling is implemented. Synthetic backend status changes remain available.

## 2. Base URL, authentication, and tracing

### Doctor-specific calendar blocking

In the admin/clinic console, open **Calendar**, select a doctor, and block a day, date range, specific slots, or time window. **Entire hospital / clinic** explicitly creates a facility-wide closure. The inline and popup forms share one implementation.

| Operation | Contract |
| --- | --- |
| `GET /blocked-dates?hospital_id=...` | Authenticated staff reads their partner's private block notices. Guests and patients receive no private notices; use public scheduling availability instead. |
| `POST /blocked-dates` | Upsert an array of blocks; required fields per block are `hospitalId`, `date`, and `reason`. Optional `doctorId` scopes leave to one physician. `type` is `ooo`, `holiday`, or `leave`; `allDay` defaults to true. |
| `DELETE /blocked-dates/{block_id}` | Remove only this block, preserving colleagues' and other partners' blocks. |
| `PATCH /blocked-dates/{block_id}` | Update `reason` and `type` without changing calendar ownership. |

Dates and times use the facility's configured IANA timezone, not the browser timezone; missing or invalid configuration returns 422. For partial blocks, set `allDay=false` and provide either `slots` (exact selected `HH:MM` start times) or `startTime`/`endTime` (a half-open interval). Selected slots take precedence over display-window metadata, so gaps remain bookable. Time windows close overlapping appointment slots.

Date-range arrays are saved atomically. A block returns **409** if it conflicts with an assigned appointment or removes capacity needed by pending reception reservations; reschedule/cancel the affected appointments first. Writes enforce authenticated partner ownership. POST no longer replaces a whole global calendar list.

Calendar blocks persist in the backend JSON store in the isolated demo. This does not establish distributed PostgreSQL calendar persistence or external Google Calendar leave synchronization. Separate physician-only login/provisioning remains disabled; existing scoped clinic staff accounts manage these calendars.

Prerequisites: `curl` supporting `--fail-with-body`, Python 3, and the isolated demo servers running. Do not enable shell tracing (`set -x`) or share bearer/invitation tokens.

```bash
export API_BASE="http://127.0.0.1:8000/api/v1"
export TENANT_ID="demo-hospital"
```

For the clinic, use `demo-clinic` and the corresponding Agastya login emails. Do not confuse the canonical IDs with the display names Apollo/Agastya.

### Provide short-lived test tokens

Provision synthetic accounts in an isolated environment, then authenticate through the approved login/MFA flow. Supply the resulting `CONTROLLER_TOKEN`, `ADMIN_TOKEN`, and `PATIENT_TOKEN` only in a private shell or approved secret manager. Do not put credentials, token values, or invitation links in this guide, shell history, or source control. Use distinct accounts for each role; skip checks for roles that have not been provisioned.

Login JSON requires `email` and `password`. The response contains `status`, `token`, and `profile`; inspect `profile.role` and `profile.hospital_id` before testing a partner-specific workflow.

| Header | Example | Meaning |
| --- | --- | --- |
| `Authorization` | `Bearer $ADMIN_TOKEN` | Authentication; choose the appropriate actor, not the controller for every operation. |
| `X-Tenant-ID` | `demo-hospital` | Active tenant hint used by tenant resolution. |
| `X-Hospital-ID` | `demo-hospital` | Hospital hint sent by the shared frontend transport. |
| `X-Request-ID` | `demo-api-read-001` | Correlation reference for diagnostics. Use a different value for each request. |
| `Content-Type` | `application/json` | JSON bodies only. Do not set this manually for multipart uploads. |

Client headers are not an authorization grant. Do not change a patient's hospital header to try to access another partner's records. Header presence alone does not certify tenant isolation or idempotency.

### Frontend URL rules

- `apiFetch("/auth/login")` appends a relative path to the configured API base, normally ending in `/api/v1`. Do **not** pass `/api/v1/...` to it again.
- `serverFetch("/api/...")` uses the frontend origin. Development relies on Vite's proxy; deployment needs an equivalent reverse proxy. The backend rewrites legacy `/api/...` paths to `/api/v1/...`.
- Raw `fetch()` does not automatically inherit the shared client's bearer, tenant, or request-ID headers.
- The separate VoiceStudio/local-model/provider endpoints are not part of the FastAPI contract merely because a frontend button refers to them.
- Backend `USE_MOCK_DATA` is loaded at process startup. The former `POST /platform/toggle-dev-mode` route is removed; changing mode requires restarting all workers with consistent configuration. Production validation rejects backend mock mode. Frontend mode is configured independently; disabling mocks does not establish real-data readiness.
- Doctor profile `PUT` requests must omit `id`, `hospitalId`, and `hospital_id`; the route selects the doctor and does not transfer it. For nested hospital customization, `doctor.id` is a lookup only and `doctor.hospitalId`/`doctor.hospital_id` are rejected with `422`. Cross-partner doctor transfers are not implemented.
- Appointment, invoice and order lists use the authenticated user's partner claim, not the tenant headers. An unassigned user, unknown role or staff member without the relevant read permission receives `403`. Unauthenticated lists remain empty; invoice and order reads return `503` in real mode. These filters do not replace database-level tenant authorization.
- `GET /ai/providers` requires an authenticated user with `clinical.records.manage` and a tenant claim. It returns a `no-store` catalog of Gemini, Groq, OpenAI, Anthropic, and Ollama; every entry is unavailable. It returns no credentials, models, tenant configuration, or evidence of provider connectivity. In isolated mock mode the existing admin permission shortcut applies.
- The legacy backend scribe provider functions reject direct invocation before creating a network client, in both mock and real-data modes. The synthetic provider harness uses fake adapters and is not a live-provider or clinical authorization boundary.
- `POST /ai/parse-homeopathy` accepts JSON only and rejects client AI-key fields, including legacy aliases and nested fields, even when empty. Clients must omit them; credentials will eventually be resolved server-side. A partner without the AI entitlement receives `403`; an entitled partner gets synthetic-only output in mock mode and `503` in real-data mode. The disabled audio-upload endpoint no longer advertises an API-key field and still returns `503`.
- Hospital creation, onboarding, and configuration updates accept non-secret AI metadata only as `llmConfig` with `provider`, `modelId`, and `endpointUrl`. Legacy snake_case and flat AI fields, unknown nested fields, and AI key fields (even empty) are rejected. Creation fills omitted fields with the existing Gemini defaults, so specify a matching `modelId` when selecting another provider. This metadata does not enable provider calls or provision a secret store. Existing tenant-record keys remain in storage pending an approved migration and rotation.
- A super admin can set `enableAIGovernance` through partner feature governance; it defaults to disabled and cannot be delegated to partner admins. `GET /hospitals/{id}/ai-governance` reports the status to a scoped admin, and `PUT` accepts only `llmConfig.provider` and `llmConfig.modelId` when enabled and the backend is in synthetic mode. It rejects keys and endpoint fields and never returns stored secrets. Token usage and live providers are unavailable. `/ai/parse-homeopathy`, `/ai/jev-classify`, and `/ai/jev-repertorize` require the authenticated partner's current entitlement; other demo and AI paths have not yet been comprehensively gated. Frontend-only mock mode cannot grant the server entitlement.

## 3. Read-only smoke checks

These examples were checked against the isolated demo. Empty lists are legitimate for newly provisioned accounts; they are not evidence of clinical-data isolation.

```bash
# Public readiness and enrolled partners
curl --fail-with-body -sS "$API_BASE/health/ready"
curl --fail-with-body -sS "$API_BASE/hospitals?active_only=true"
curl --fail-with-body -sS "$API_BASE/hospitals/$TENANT_ID"
curl --fail-with-body -sS "$API_BASE/hospitals/$TENANT_ID/doctors?active_only=true"
curl --fail-with-body -sS "$API_BASE/hospitals/$TENANT_ID/features"

# Controller environment status
curl --fail-with-body -sS "$API_BASE/config/status" \
  -H "Authorization: Bearer $CONTROLLER_TOKEN"

# Patient reads with explicit authentication and tenant hints
curl --fail-with-body -sS "$API_BASE/appointments?limit=10&offset=0" \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "X-Tenant-ID: $TENANT_ID" -H "X-Hospital-ID: $TENANT_ID" \
  -H "X-Request-ID: demo-appointments-001"

curl --fail-with-body -sS "$API_BASE/consultation-invoices?limit=10&offset=0" \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "X-Tenant-ID: $TENANT_ID" -H "X-Hospital-ID: $TENANT_ID"

curl --fail-with-body -sS "$API_BASE/visit-summaries" \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "X-Tenant-ID: $TENANT_ID" -H "X-Hospital-ID: $TENANT_ID"

# Structured patient-doctor continuity lookup; encode email/query values
curl --fail-with-body -sS -G "$API_BASE/scheduling/continuity-preference" \
  --data-urlencode "hospital_id=$TENANT_ID" \
  --data-urlencode "identifier=patient.apollo@example.test"

# Administrative alerts
curl --fail-with-body -sS "$API_BASE/admin/alerts?limit=5" \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

### Common path and query parameters

| Endpoint relative to `API_BASE` | Parameters |
| --- | --- |
| `GET /hospitals` | `active_only`: boolean, default `true`. |
| `GET /hospitals/{hospital_id}` | Exact enrolled partner ID or supported slug. |
| `GET /hospitals/{hospital_id}/doctors` | `active_only`: boolean, default `true`. Use returned doctor IDs, not an invented ID. |
| `GET /appointments` | `limit`: 1-200, default 50; `offset`: nonnegative, default 0; optional `status`. |
| `GET /consultation-invoices`, `GET /orders` | `limit`: 1-200; `offset`: nonnegative. |
| `GET /auth/session` | Requires a valid non-MFA-pending bearer token and returns a limited identity profile derived from its verified claims. It does not re-query account membership. |
| `GET /logistics/track/{tracking_id}` | Authenticated mock-mode only. Patients require a verified order owner and tenant; staff require `orders.read`; admins are tenant-scoped. Unknown or inaccessible shipments return `404`; real mode returns `503`. Legacy records without verified ownership cannot be tracked by patients. |
| `GET /hospitals/{hospital_id}/inventory` | Authenticated read, `inventory.read` or super-admin; non-super-admin must match the token's assigned hospital ID. `limit`: 1-500, default 100; `offset`: nonnegative. Uses the partner inventory table even if the backend is in mock mode. On an empty page, the backend checks that the partner's database record is accessible; if not, it returns `503` rather than claiming empty stock. Missing/unavailable storage or invalid records also return `503`. A successful empty page means no items at that offset, not necessarily that the full inventory is empty. This does not provision or synchronize hospital records. |
| `GET /inventory` | Legacy mock-mode endpoint, `limit`: 1-500, default 100; `offset`: nonnegative. Real mode returns `503`; use the scoped read above. |
| `GET /scheduling/continuity-preference` | Required `identifier`; optional `hospital_id`, `date`, `slot`. |
| `GET /patients/{patient_id}/visits`, `GET /remedies/prescribed/{patient_id}` | Patient identity from the authenticated profile/record contract, not a display name. |
| `GET /patient-records` | `view=mobile` or `view=admin`; requires authentication and additional role checks. Do not treat mobile view as public. |
| `GET /calendar/holidays` | `year`: 2024-2030; optional `month`: 1-12; `force`: boolean. May fetch an external public calendar feed; excluded from isolated smoke checks. |
| `GET /calendar/check-date` | Required `date` in `YYYY-MM-DD` format. May fetch the calendar feed. |
| `GET /admin/alerts` | `limit`: 1-100, default 50; admin/controller authentication. |
| `DELETE /super-admin/hospitals/{hospital_id}` | `permanent`: boolean, default `false`. Destructive; **not** part of smoke testing. |

For additional operations and the exact current bounds/defaults, use Swagger/OpenAPI rather than guessing a parameter from a frontend variable name.

Demo order creation binds tenant and patient ownership to the authenticated identity. A super-admin must specify `hospital_id` if not assigned a tenant. Reusing an order ID returns `409` rather than overwriting an existing order.

## 4. JSON write examples: isolated demo only

**These commands mutate data and were not executed by the read-only audit.** Request bodies were checked against the demo Pydantic models. Use only disposable synthetic records. Check delivery/provenance fields; an HTTP success is not proof of production delivery or durable PostgreSQL storage.

### Partner feature governance: controller

`PUT /super-admin/hospitals/{hospital_id}/features` requires the `features` object. `adminCustomization` is optional and controls delegation separately from feature enablement.

```bash
curl --fail-with-body -sS -X PUT \
  "$API_BASE/super-admin/hospitals/$TENANT_ID/features" \
  -H "Authorization: Bearer $CONTROLLER_TOKEN" \
  -H "Content-Type: application/json" \
  -H "X-Request-ID: demo-features-001" \
  -d '{"features":{"enableTelemedicine":true},"adminCustomization":{"enabled":true,"sections":["branding"],"features":["enableTelemedicine"]}}'
```

The response includes `hospital_id`, `features`, and `adminCustomization`. Re-read the partner/features endpoints to verify persisted settings. Cross-device synchronization is not currently certified.

### Invite and activate a new synthetic admin

The following invite example is for the isolated mock demo only. In PostgreSQL-backed mode, a partner Admin must select an existing role from `GET /api/v1/team/roles`, pass its `role_id`, and enable email delivery; only partner staff roles are supported by this invite flow.

```bash
curl --fail-with-body -sS "$API_BASE/auth/invite" \
  -H "Authorization: Bearer $CONTROLLER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"Synthetic Invited Admin\",\"email\":\"invited.admin@example.test\",\"role\":\"admin\",\"hospital_id\":\"$TENANT_ID\",\"send_email\":false,\"send_sms\":false}"
```

In mock mode, copy `invite.token` from that response into `INVITE_TOKEN`; do not use a fabricated token. The response also includes `invite_url` and `delivery`. Notifications are deliberately disabled in this example. Production responses do not disclose the raw invitation token or URL; the link is delivered to the verified email address.

```bash
export INVITE_TOKEN="replace-with-the-returned-invite-token"
curl --fail-with-body -sS "$API_BASE/auth/accept-invite" \
  -H "Content-Type: application/json" \
  -d "{\"token\":\"$INVITE_TOKEN\",\"password\":\"$NEW_ACCOUNT_PASSWORD\"}"
```

For a synthetic patient invitation, use `"role":"patient"` and a password supplied through the private test environment; activation returns `token` and `profile` in mock mode. For a PostgreSQL-backed staff invitation, activation returns a short-lived `mfa_setup_token`, an authenticator setup key, and a profile. Submit the current 6-digit code to `POST /api/v1/auth/mfa/verify` with `Authorization: Bearer <mfa_setup_token>`; only successful verification returns the normal access token. Existing-account linking and production super-admin bootstrap are not implemented.

### Appointment payload: two different APIs

Do not mix the snake_case booking model with the camelCase direct-create model.

| Operation | Required JSON fields | Additional important fields |
| --- | --- | --- |
| `POST /book-appointment` | `user_email`, `user_name`, `start_time`, `end_time` | Enrolled `hospital_id`, optional matching `doctor_id` (otherwise reception assigns); optional `hospital_date`, `hospital_slot`, `user_timezone`, `consultation_type`. Times must be in the future. Calendar/notification side effects require separate testing. |
| `POST /appointments` | `patientName`, `patientEmail`, `date`, `slot` | `hospitalId`, `doctorId`, `patientId`, optional `status`; direct persistence does not demonstrate the complete booking flow. |
| `PUT /appointments/{appointment_id}/status` | `status` | Valid existing appointment ID. Enum includes `Confirmed`, `Pending`, `Cancelled`, `Completed`, `No-Show`, `In Consultation`. Requires `appointments.manage` or super-admin; returns `503` in real backend mode. |

Example booking body: replace `doctor_id` with a returned roster ID and select a valid **future** time/slot before posting. This illustrative timestamp must not be reused after it has passed.

```json
{
  "user_email": "patient.apollo@example.test",
  "user_name": "Synthetic Demo Patient",
  "hospital_id": "demo-hospital",
  "doctor_id": "replace-with-returned-doctor-id",
  "start_time": "2030-01-15T10:00:00+05:30",
  "end_time": "2030-01-15T10:30:00+05:30",
  "hospital_date": "2030-01-15",
  "hospital_slot": "10:00",
  "user_timezone": "Asia/Kolkata",
  "consultation_type": "Online Tele-Consultation"
}
```

### Invoice and restock bodies

Invoice writes require an admin, not a patient. Invoice creation is not proof of a verified payment.

`POST /consultation-invoices`:

```json
{
  "patientId": "replace-with-profile-or-record-id",
  "patientName": "Synthetic Demo Patient",
  "doctorName": "Synthetic Demo Physician",
  "amount": 500,
  "description": "Synthetic testing invoice",
  "hospital_id": "demo-hospital",
  "status": "pending"
}
```

- Required fields: `patientId`, `patientName`, `doctorName`, `amount`, `description`.
- `amount` must be greater than zero. Status values are lowercase: `pending`, `processing`, `paid`, `cancelled`.
- `PUT /consultation-invoices/{invoice_id}` accepts fields such as `status`, `transactionRef`, `paymentMethod`, `customPatientUpi`, `bankName`, `amount`, and `description`.
- Do not send frontend-only `patientUpiId`, `selectedBank`, or `submittedAt` and assume they were persisted; they are not fields of that update model.
- In mock backend mode, `POST /inventory/{item_id}/restock` accepts `{"qty":10}`; `qty` must be an integer of at least 1. Use a synthetic inventory ID and authorized authentication. Legacy inventory update and restock return `503` in real backend mode; partner-specific writes are not implemented.

### Multipart bodies and unavailable clinical uploads

For multipart endpoints, use `curl -F` and let curl generate the boundary:

```bash
# Shape example only: endpoint is currently disabled; do not send real clinical media.
curl -sS -i "$API_BASE/patients/replace-with-patient-id/upload-prescription" \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -F "file=@disposable-synthetic-image.jpg"
```

The patient-specific prescription endpoint currently returns **503** after its authentication checks. Audio transcription/recording routes also have production restrictions. Do not interpret Swagger's presence as operational upload support. The frontend's generic `/clinical-storage/upload` target is not registered.

## 5. Negative tests and expected failures

Negative tests omit `--fail-with-body` so the expected HTTP error can be inspected.

```bash
# Required password missing: expect 422 and detail[].loc/msg/type
curl -sS -i "$API_BASE/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"patient.apollo@example.test"}'

# Invalid pagination: expect 422
curl -sS -i "$API_BASE/appointments?limit=0" \
  -H "Authorization: Bearer $PATIENT_TOKEN"

# Patient cannot change controller feature policy: expect 403, no update
curl -sS -i -X PUT "$API_BASE/super-admin/hospitals/$TENANT_ID/features" \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"features":{"enableTelemedicine":true}}'

# Current background-sync target does not exist: expect 404
curl -sS -i "$API_BASE/events/stream" \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

| Code / result | Interpretation |
| --- | --- |
| `401` | Missing/invalid/expired bearer token; inspect the transport, not just the login screen. |
| `403` | Wrong role or unauthorized scope; do not bypass by changing headers. |
| `404` | Missing route/entity; verify method, base URL, version prefix, and exact ID. |
| `409` | Conflict, for example a duplicate appointment/hash; do not blindly retry writes. |
| `422` | Validation failure. `detail` can be an array with field locations, not a string. |
| `503` | Dependency unavailable or intentionally disabled production operation; not a successful fallback. |
| `status=simulated`, synthetic provenance, or delivery not sent | Demo behavior, not production care, storage, or delivery. |

Record the method, path, status, your `X-Request-ID`, and any returned request/incident reference. Redact credentials, tokens, patient data, and clinical media before sharing logs.

## 6. Wiring audit findings

The inventory covered **100 HTTP/EventSource call sites in non-test, non-mock frontend source** plus source routing and the running OpenAPI schema. Generic wrappers, runtime-selected provider URLs, data-URI fetches, and gated/dormant modules need separate interpretation; static matching is not an end-to-end test.

| Finding | Evidence / effect |
| --- | --- |
| Background events target missing | [AppContext](../frontend/src/app/store/AppContext.tsx) connects to `/api/events/stream`; versioned and legacy forms resolve to no route (404). The registered admin-alert stream is a different authenticated contract, not an appointment-event replacement. |
| Remote client audit endpoint missing | [auditClient](../frontend/src/core/observability/auditClient.ts) posts to `/audit-trail` (404). `/telemetry/report` is for sanitized diagnostics, not a substitute clinical audit ledger. |
| Tenant-config target missing and double-prefixed | [tenantConfigService](../frontend/src/core/tenancy/configuration/tenantConfigService.ts) passes `/api/v1/tenants/{id}/config` to `apiFetch`; with the standard base this becomes `/api/v1/api/v1/...` (404). No tenant-config route is declared; the hospital metadata route exists. No production caller was found for this loader in the inventory. |
| Generic clinical object-storage target missing | [clinicalStorageService](../frontend/src/domains/clinical-ehr/api/clinicalStorageService.ts) posts to `/clinical-storage/upload` (404) and can return a fabricated resource path after failure. The normal connected prescription flow is gated, but this helper is not a working storage implementation. |
| Hash registration is not a media upload | [imageUploadPipeline](../frontend/src/domains/clinical-ehr/api/imageUploadPipeline.ts) now calls the declared `/upload/check-file-hash` route through shared authenticated transport and sends the hash plus file metadata. That endpoint only records the hash; it does not store or upload the file bytes. |
| Protected requests bypass shared transport | Raw polling and mobile clinical calls omit the common bearer/tenant/request-ID handling. Unauthenticated visit-summary polling returns 401. Passing authenticated API requests does not repair these callers. |
| Errors can appear as successful offline state | Scheduling, billing, clinical reads/writes, and other helpers catch errors and return local data, empty values, or `null`. These need explicit error and tenant-aware lifecycle handling, not documentation-only suppression. |
| Multipart header conflict | The shared HTTP client defaults to JSON Content-Type even when a caller supplies FormData. A multipart-aware transport is needed before activating those uploads. |
| Billing contract mismatch | Patient payment submission targets an admin-only invoice update; some submitted property names do not exist in the request model. Verified online-payment processing remains disabled. |

**Dated validation boundary (2026-11-25):** Three role logins and 19 safe API checks returned the expected 200/403/404/422 results in the isolated synthetic environment. No successful write operation, external calendar/provider call, payment, notification, clinical upload, production PostgreSQL check, or full clinical-isolation/load test was performed. JSON write examples were model-validated only. These checks do not replace the current source-level gaps listed above or establish present runtime status.
