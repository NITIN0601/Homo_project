# FastAPI REST API Testing Guide

Checked against the source routes and the isolated synthetic backend on **2026-11-25**. This is a testing reference, not a production-readiness certification.

## 1. Complete parameter reference

- [Interactive Swagger / Try it out](http://127.0.0.1:8000/docs)
- [OpenAPI JSON: all paths, methods, parameters, request models, and responses](http://127.0.0.1:8000/openapi.json)
- [Demo accounts and portal URLs](RUN_AND_TEST_GUIDE.md#testing-login-reference)

The schema includes reception assignment, public doctor availability, and calendar-block CRUD. The two `/clinics` GET aliases remain intentionally hidden from Swagger. Operation coverage does not prove that every operation works or is production-ready.

In Swagger, expand an operation to see its path/query/header parameters, examples, and request-body model. Use **Authorize** with the login response's token; the native HTTP bearer scheme adds `Bearer` automatically. This is bearer authentication, not an OAuth authorization-code flow.

Important contract limitations:

- Several endpoints accept generic dictionaries instead of validated request models.
- Many operations still lack explicit typed success-response schemas. Examples below are not generated client-type guarantees.
- Booking needs an enrolled `hospital_id`. An optional `doctor_id` must belong to that partner; omission creates a pending reception reservation, not an implicit primary-doctor booking.
- A feature flag does not establish that its API implementation, provider, persistence, or authorization is production-ready.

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

### Get tokens

These are published **synthetic demo credentials only**. Run this block in Bash; it stops if any login fails and does not print tokens.

```bash
set -euo pipefail

CONTROLLER_TOKEN="$(
  curl --fail-with-body -sS "$API_BASE/auth/login" \
    -H "Content-Type: application/json" \
    -d '{"email":"superadmin@example.com","password":"Admin@12345"}' |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])'
)"
export CONTROLLER_TOKEN

ADMIN_TOKEN="$(
  curl --fail-with-body -sS "$API_BASE/auth/login" \
    -H "Content-Type: application/json" \
    -d '{"email":"admin.apollo@example.test","password":"Admin@1234"}' |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])'
)"
export ADMIN_TOKEN

PATIENT_TOKEN="$(
  curl --fail-with-body -sS "$API_BASE/auth/login" \
    -H "Content-Type: application/json" \
    -d '{"email":"patient.apollo@example.test","password":"Patient@1234"}' |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])'
)"
export PATIENT_TOKEN
```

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
| `GET /inventory` | `limit`: 1-500, default 100; `offset`: nonnegative. |
| `GET /scheduling/continuity-preference` | Required `identifier`; optional `hospital_id`, `date`, `slot`. |
| `GET /patients/{patient_id}/visits`, `GET /remedies/prescribed/{patient_id}` | Patient identity from the authenticated profile/record contract, not a display name. |
| `GET /patient-records` | `view=mobile` or `view=admin`; requires authentication and additional role checks. Do not treat mobile view as public. |
| `GET /calendar/holidays` | `year`: 2024-2030; optional `month`: 1-12; `force`: boolean. May fetch an external public calendar feed; excluded from isolated smoke checks. |
| `GET /calendar/check-date` | Required `date` in `YYYY-MM-DD` format. May fetch the calendar feed. |
| `GET /admin/alerts` | `limit`: 1-100, default 50; admin/controller authentication. |
| `DELETE /super-admin/hospitals/{hospital_id}` | `permanent`: boolean, default `false`. Destructive; **not** part of smoke testing. |

For additional operations and the exact current bounds/defaults, use Swagger/OpenAPI rather than guessing a parameter from a frontend variable name.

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
  -d "{\"token\":\"$INVITE_TOKEN\",\"password\":\"Admin@1234\"}"
```

For a mock patient invitation, use `"role":"patient"` and the isolated-demo password `Patient@1234`; activation returns `token` and `profile`. For a PostgreSQL-backed staff invitation, activation returns a short-lived `mfa_setup_token`, an authenticator setup key, and a profile. Submit the current 6-digit code to `POST /api/v1/auth/mfa/verify` with `Authorization: Bearer <mfa_setup_token>`; only successful verification returns the normal access token. Existing-account linking and production super-admin bootstrap are not implemented.

### Appointment payload: two different APIs

Do not mix the snake_case booking model with the camelCase direct-create model.

| Operation | Required JSON fields | Additional important fields |
| --- | --- | --- |
| `POST /book-appointment` | `user_email`, `user_name`, `start_time`, `end_time` | Enrolled `hospital_id`, optional matching `doctor_id` (otherwise reception assigns); optional `hospital_date`, `hospital_slot`, `user_timezone`, `consultation_type`. Times must be in the future. Calendar/notification side effects require separate testing. |
| `POST /appointments` | `patientName`, `patientEmail`, `date`, `slot` | `hospitalId`, `doctorId`, `patientId`, optional `status`; direct persistence does not demonstrate the complete booking flow. |
| `PUT /appointments/{appointment_id}/status` | `status` | Valid existing appointment ID. Enum includes `Confirmed`, `Pending`, `Cancelled`, `Completed`, `No-Show`, `In Consultation`. |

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
- `POST /inventory/{item_id}/restock` accepts `{"qty":10}`; `qty` must be an integer of at least 1. Use a real synthetic inventory ID and admin authentication.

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
| Hash-verification target mismatch | [imageUploadPipeline](../frontend/src/domains/clinical-ehr/api/imageUploadPipeline.ts) uses `/anti-spam/verify-and-register-hash` (404). The declared route is `/upload/check-file-hash`, requires an admin bearer token, and accepts `file_hash`, `file_name`, `file_size_bytes`, optional `mime_type`; caller-supplied `uploaded_by` is not the model contract. |
| Protected requests bypass shared transport | Raw polling and mobile clinical calls omit the common bearer/tenant/request-ID handling. Unauthenticated visit-summary polling returns 401. Passing authenticated API requests does not repair these callers. |
| Errors can appear as successful offline state | Scheduling, billing, clinical reads/writes, and other helpers catch errors and return local data, empty values, or `null`. These need explicit error and tenant-aware lifecycle handling, not documentation-only suppression. |
| Multipart header conflict | The shared HTTP client defaults to JSON Content-Type even when a caller supplies FormData. A multipart-aware transport is needed before activating those uploads. |
| Billing contract mismatch | Patient payment submission targets an admin-only invoice update; some submitted property names do not exist in the request model. Verified online-payment processing remains disabled. |

**Validation boundary:** Three role logins and 19 safe API checks passed with their expected 200/403/404/422 results. The first three documented Bash blocks were also executed exactly as written: three demo logins and 11 read-only responses succeeded. All eight Bash blocks passed syntax checks, and ten request-JSON examples passed the corresponding demo Pydantic models. No successful write operation, external calendar/provider call, payment, notification, clinical upload, source runtime dataset access, production PostgreSQL check, or full clinical-isolation/load test was performed. JSON write examples were model-validated only. Missing endpoints, synchronization, response typing, persistence, invitations in production, and provider-dependent flows remain remediation work.
