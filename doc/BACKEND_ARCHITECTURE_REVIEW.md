# Backend, Data, and Deployment Architecture Review

Review date: 2026-11-25  
Source revision: `1a6ef08` (working tree initially clean)  
Companion: [Frontend review](./FRONTEND_ARCHITECTURE_REVIEW.md)

## 1. Executive conclusion

**Do not deploy the current stack with real patient information or expose it publicly.**

The backend is a **partially modular monolith**, not a set of independently
deployable business microservices. FastAPI routers share one application,
configuration object, filesystem stores, security helpers, and integration
services. Separate database, gateway, and frontend containers are useful
deployment boundaries, but do not make scheduling, clinical records, billing, and
identity independently scalable services.

There is a useful foundation: versioned API composition, domain-oriented routers,
Pydantic request schemas, reusable identity/onboarding helpers, streamed audio
writes, an HTTP pool, health endpoints, and existing tests. Keep these. First
establish trustworthy authorization, transactional persistence, explicit
integration contracts, and reproducible testing. Splitting the current code into
more containers before addressing those issues would distribute the same bugs.

| Requirement | Current assessment |
|---|---|
| Independent feature addition | Partial; business logic still lives in routers and shared data services |
| Feature connect/disconnect | UI/config flags exist, but no consistent backend capability enforcement |
| Horizontal API scaling | Not safe to claim: filesystem state, process caches, OTPs, and alerts remain |
| Tenant isolation | Inconsistent; several clinical and administrative paths lack ownership checks |
| Healthcare-data confidentiality | Release blockers in routes, database exposure, tracked runtime data, and outbound AI |
| Ready-to-test full stack | Compose syntax passes; application/database/container behavior remains unverified |
| Production readiness | Blocked by production configuration validation and the P0 findings below |

This is an engineering architecture/privacy review, **not HIPAA, ABDM, GDPR, or
other legal certification**, and not a penetration test. Comments and README
claims of compliance, zero data loss, and 100-user readiness are not proof.

## 2. Scope and evidence boundaries

Reviewed application bootstrap, all backend route groups, persistence/security/
configuration mechanisms, integration and onboarding services, request contracts,
database schemas and migrations, Dockerfiles, gateway/proxy configuration, test
harnesses, and existing architecture/run documentation. The tracked scope includes
76 backend files, 29 root test files, five database files, and four infrastructure
files. Python syntax parsing covered 84 Python files across backend and root tests.
The frontend is covered separately.

Findings below distinguish source-confirmed problems from runtime checks. No
real-provider requests, production database queries, destructive actions,
container startup, or full application tests were performed. Runtime JSON was
inspected for structure, counts, and populated field categories, **not copied
into this report**. Real versus synthetic provenance is not established.

### Actual wiring

```text
Browser -> Nginx /api/* -> one FastAPI application -> routers
                                              |-> JSON files and process caches
                                              |-> PostgREST through Kong
                                              |-> external calendar/email/AI/messaging
Browser -> Nginx /rest/v1/* -> Kong -> PostgREST -> PostgreSQL
Browser -> Nginx /auth/v1/* -> Kong -> GoTrue
```

See [application composition](../backend/main.py#L260),
[shared filesystem persistence](../backend/services/data_store.py#L20),
[database integration](../backend/services/supabase_service.py#L250), and
[Nginx routing](../infra/nginx.conf#L23). Kong does not currently route FastAPI;
Nginx routes it directly.

## 3. Prioritized findings

P0 = block patient-data/public deployment. P1 = resolve before a dependable shared
test environment or horizontal scaling. P2 = subsequent maintainability/operations.

### B01 - P0: Clinical authorization fails open on several paths

**Evidence:** [PHI access helper](../backend/routes/clinical_records.py#L341)
returns without rejecting missing authorization and non-Bearer headers.
[Visit creation](../backend/routes/clinical_records.py#L392),
[patient timelines](../backend/routes/clinical_records.py#L432),
[prescribed remedies](../backend/routes/clinical_records.py#L444), and
[prescription intake](../backend/routes/clinical_records.py#L453) rely on it.
[Recording read/delete/verification](../backend/routes/clinical_records.py#L319)
have no authentication dependency. Router composition adds no enclosing
authentication guard.

**Impact:** Routes intended for private clinical data or destructive recording
actions are not consistently protected. Unpredictable IDs are not authorization.

**Required change:** Make authentication mandatory, resolve a trusted tenant and
patient/encounter relationship, and authorize the requested action before lookup
or mutation. Separate patient-upload permission from clinician-authored medical
record permission. Record access decisions without embedding clinical text.

**Acceptance:** Anonymous and malformed-token requests receive 401; authenticated
wrong-patient/wrong-tenant requests receive 403 or policy-consistent 404; valid
patient/clinician access still works. Cover every alias and recording operation.

### B02 - P0: Tenant and privilege checks are not consistently resource-scoped

**Evidence:**

- [Patient-record listing](../backend/routes/clinical_records.py#L166) fetches
  records without tenant filtering. Patient filtering accepts matching names,
  rather than requiring a stable patient identity; admins get unscoped records.
- [Shared list guard](../backend/core/security.py#L252) treats the `default`
  tenant as a wildcard and allows absent tenant claims to fall through.
- [Invoice updates/exports](../backend/routes/billing.py#L77),
  [inventory updates](../backend/routes/dispensary.py#L39), and
  [hospital/doctor modifications](../backend/routes/hospital.py#L125) check a role
  but do not consistently compare the resource's tenant with the actor's tenant.
- [Order creation](../backend/routes/billing.py#L119) accepts a client-provided
  order ID and passes it to a shared upsert without checking an existing order's
  owner. [Invoice creation](../backend/routes/billing.py#L54) returns the shared
  store's complete invoice collection rather than only the newly created invoice.
- [Visit listing](../backend/routes/clinical_records.py#L372) prefers a
  request-state hospital over the token hospital for staff. That request state is
  populated from client-controlled headers in
  [audit middleware](../backend/core/audit.py#L122).
- [Invite creation](../backend/routes/auth.py#L168) accepts an admin caller and
  forwards the requested role; the
  [invite service](../backend/services/auth_service.py#L285) permits `super_admin`.
  The schema's role description is not an enforced role constraint.
- [Hospital lookup](../backend/services/hospital_service.py#L33) substitutes the
  first hospital when an ID is unknown;
  [doctor lookup](../backend/services/doctor_service.py#L57) does not enforce the
  supplied hospital for an exact doctor ID.

**Required change:** Introduce an immutable authenticated `RequestContext` with
actor ID, hospital membership, permissions, and trace ID. Headers may select a
tenant only after membership verification; only explicitly authorized platform
operations may cross tenants. Require hospital IDs on all private records and
repository queries. Unknown/inactive tenants must fail closed. Only super-admin
workflows may grant privileged roles, with an explicit grant matrix.

**Acceptance:** A two-hospital matrix covers every read/write/export/invite
operation, missing/default claims, forged tenant selectors, and same-name
patients. A hospital admin cannot create or invite a super-admin.

### B03 - P0: Direct database access bypasses application protections

**Evidence:** [RLS policies](../db/schema.sql#L254) use unconditional `USING
(true)` / `WITH CHECK (true)` on sensitive tables; policy names such as "Admins"
do not implement a role check. [Grants](../db/schema.sql#L287) allow anonymous
appointment/invoice reads and writes, and access to a clinical mobile view.
[The view](../db/schema.sql#L54) removes paths, not names or clinical content.
[PostgREST](../infra/docker-compose.yml#L50) connects as `postgres`, and
[gateway routes](../infra/gateway/kong.yml#L5) expose REST directly without
configured key-auth/ACL plugins. Listing plugins as enabled is not configuring
them.

**Impact:** Backend RBAC is not a security boundary when another public path
offers the underlying data. Enabling RLS alone is insufficient. View-owner/RLS
behavior and actual role switching also need database execution tests.

**Required change:** Prefer backend-only access to clinical tables. Remove
public REST exposure for private resources; use a least-privilege database
authenticator rather than the database owner. If browser PostgREST remains,
implement verified identity propagation, tenant/patient predicates, explicit
role grants, safe view security semantics, and database-level negative tests.
Do not pass service-role credentials to browsers.

**Acceptance:** Anonymous and wrong-tenant tests against the actual REST/database
path cannot select, insert, or change clinical/billing rows. Verify this
independently of FastAPI tests.

### B04 - P0: Runtime healthcare/account data is tracked and can enter images

`git ls-files backend/data` confirms tracked files with populated fields:

| Location | Observed field categories |
|---|---|
| [Appointments](../backend/data/appointments_sync.json) | Patient names, emails, phones |
| [Invoices](../backend/data/invoices_sync.json) | Patient names, emails, phones |
| [Clinical fallback](../backend/data/supabase_fallback/patient_records.json) | Patient names and clinical analysis |
| [Visit summaries](../backend/data/visits_sync.json) | Patient names and diagnoses |
| [Accounts](../backend/data/hospital_accounts.json) | Emails, phones, password hashes and salts |
| [Invitations](../backend/data/user_invites.json) | Contact fields and invite tokens |
| [Audit log](../backend/data/audit_traces.jsonl) | Actor/contact identifiers and client IPs |
| [Crash log](../backend/data/crash_reports.jsonl) | Stack traces requiring provenance review |

These are **sensitive-shaped populated records**, not proof that they describe
real patients. Treat them as restricted until their provenance is verified.
Current hospital `apiKey`/`apiToken` fields inspected were empty; this review did
not establish a live provider-key leak.

[Git ignore rules](../.gitignore#L36) exclude environment files but do not exclude
the primary runtime datasets. Ignore rules also do not untrack existing files.
[The backend Dockerfile](../backend/Dockerfile#L22) copies the entire backend
context. No tracked Docker ignore file was found, so local environment files,
runtime data, or credentials can be included in build context/image layers.

**Required response:** Follow the containment and repository-sharing checklist
in section 6. Do not merely delete the current files and assume copies/history
are clean. Also implement a real clean-install bootstrap:
[account loading](../backend/services/auth_service.py#L85) expects `None` for
missing data, while [the store](../backend/services/data_store.py#L76) can return
`[]`; removing committed data without fixing that contract can break onboarding.

### B05 - P0: Public configuration responses can disclose future credentials

[Hospital construction](../backend/services/hospital_service.py#L195) stores
provider/payment keys and social credentials alongside public branding.
[Public hospital endpoints](../backend/routes/hospital.py#L267) return these
objects directly. [Public social profiles](../backend/routes/communications.py#L80)
return the full [social configuration](../backend/services/social_media_service.py#L59),
including token-bearing fields if populated.

**Required change:** Separate public tenant DTOs from private integration
settings. Store secrets in a managed secret store, persist secret references,
and return only configured/not-configured status to authorized administrators.
Use allowlisted response models, never serialization of a whole persistence
object. Test with synthetic sentinel secrets to prove no endpoint returns them.

### B06 - P0: Live AI parsing bypasses the existing privacy helper

[The scribe pipeline](../backend/services/llm_scribe.py#L186) includes
`sanitize_patient_context`, but the
[parser actually called by routes](../backend/services/llm_scribe.py#L254)
forwards raw `text` to provider adapters without that step.
[Audio processing](../backend/routes/clinical_records.py#L279) explicitly builds
text containing the patient name before calling that parser.

**Required change:** Use one server-side orchestration entry point. Apply
data-minimization policy before every external call; block external providers
unless tenant policy, consent/legal basis, region, contract/BAA where applicable,
and provider retention/training settings are approved. Regex replacement is a
defense, not certified de-identification: dates, addresses, rare narratives, and
other identifiers can remain. Support an approved local-only path.

**Acceptance:** Network-spy tests with synthetic identifiers inspect outbound
payloads, and prove that denied tenants/providers generate no external request.

### B07 - P0: Clinical demo outputs can masquerade as real processing

[Prescription upload](../backend/routes/clinical_records.py#L454) does not persist
or OCR the uploaded content; it constructs a visit containing inventory-derived
prescriptions and a file URI, even without a file. This is not guarded by mock
mode. [Jev classification](../backend/services/typesafe_jev_service.py#L69) falls
back to keyword-derived scores/probabilities without a production-mode gate.

**Required change:** Disable incomplete clinical capabilities in live
environments. Return an explicit unavailable/pending state, not generated
clinical facts. Isolate synthetic demonstrations, label provenance, and require
clinician review/sign-off before AI-derived content becomes a medical record.
Do not describe heuristic confidence values as clinically calibrated without
independent validation.

### B08 - P1: Production startup always rejects even valid JWT configuration

[Production validation](../backend/core/config.py#L136) includes `""` in a list
checked with substring membership. The empty string is in every JWT secret.
[Application lifespan](../backend/main.py#L62) calls this validator.

**Verified:** Executing only the extracted validator with otherwise valid,
synthetic settings raised the weak/missing-JWT error.

**Required change:** Check emptiness separately and only match nonempty insecure
patterns. Add both valid-production acceptance and invalid-production rejection
tests. [Existing tests](../test/test_config_validation.py#L17) cover rejection and
development bypass, not a valid production startup.

Do not work around this by deploying in development mode.
[Compose](../infra/docker-compose.yml#L180) currently does not set `APP_ENV`, so
the [default](../backend/core/config.py#L30) skips production validation instead.

### B09 - P1: Route/service contract drift breaks primary clinical workflows

| Caller | Actual service contract | Result / required correction |
|---|---|---|
| [Audio route](../backend/routes/clinical_records.py#L265) passes `extension` and indexes a dictionary | [Audio writer](../backend/services/audio_manager.py#L152) accepts no `extension` and returns a tuple | Reproduced signature rejection; use one typed result contract and matching parameters |
| [Hash route](../backend/routes/clinical_records.py#L111) passes `mime_type` and expects `allowed`, `reason`, `record_id` | [Hash service](../backend/services/supabase_service.py#L168) accepts no `mime_type`, returns a record or raises `ValueError` | Reproduced signature rejection; map duplicate errors and success consistently |
| [Record creation](../backend/routes/clinical_records.py#L138) reads `result["storage"]` | [Insert service](../backend/services/supabase_service.py#L250) returns the payload without that field | Source-confirmed post-write response failure risk; do not make clients blindly retry a completed write |
| [Google invite acceptance](../backend/services/auth_service.py#L540) invokes Google auth without an ID token | [Google authentication](../backend/services/auth_service.py#L380) requires a verified token for live use | Extend the verified-identity flow; do not bypass verification to repair UX |

Pylance signature analysis independently found the incompatible audio call.
Add endpoint-level tests for success, duplicate, unavailable integration, and
post-write response behavior. Generate TypeScript contracts from a versioned
OpenAPI schema and enforce compatibility in CI.

### B10 - P1: Filesystem durability is not transactional horizontal scalability

[The data store](../backend/services/data_store.py#L20) performs whole-file
read/modify/write with a per-process three-second cache. Atomic rename protects a
single replacement, not a read/modify/write transaction. Locking a temporary
file does not serialize all writers using other temporary files. Most invoice,
inventory, account, and visit changes have no surrounding domain transaction.
Persistence exceptions are logged but not raised, allowing success responses
after failed writes.

[Booking](../backend/routes/scheduling.py#L182) has a stronger separate lock, but
it is host/filesystem dependent and reads process-cached data. Separate replicas
do not share ordinary local disks, and stale worker caches can undermine
freshness even when a host lock serializes entry.

**Required change:** Use PostgreSQL as the authoritative live store, database
transactions for write invariants, optimistic versions where appropriate, and
explicit persistence errors. Keep JSON only in an explicitly selected demo
adapter. If offline clinics are a product requirement, design a durable outbox,
versioned conflict policy, replay identity, and encrypted local store as a
separate capability.

### B11 - P1: Scheduling synchronization changes identity and booked times

[Appointment synchronization](../backend/services/supabase_service.py#L390)
uses creation time for `start_time`, current time for `end_time`, omits stable
appointment ID, hospital ID, and doctor ID, then performs an insert rather than
an idempotent upsert. [Status updates](../backend/services/supabase_service.py#L529)
subsequently address an ID that may only exist locally.

[Booking conflict checks](../backend/routes/scheduling.py#L182) compare slots
globally, without doctor/hospital ownership, so different doctors can block one
another. The [database index](../db/schema.sql#L90) uses a mutable doctor title
and exact start time rather than canonical hospital/doctor ownership and time
interval overlap.

**Required change:** Use stable UUIDs end-to-end, timezone-aware UTC instants,
explicit facility timezone, validated start-before-end and availability rules,
and a transactional unique/exclusion constraint matching slot or interval
semantics. Add idempotency keys and an outbox for notifications/calendar work.
Keep unrelated doctors/hospitals independently bookable.

### B12 - P1: Two sources of truth and truthiness fallbacks hide data errors

- [Appointment and inventory listing](../backend/routes/scheduling.py#L348)
  treats a valid empty database result like a failure and can serve stale local
  records. Fetched appointments are mirrored back to JSON during reads.
- [Inventory mapping](../backend/services/supabase_service.py#L474) uses `or`
  for numeric values. **Verified:** zero database stock maps to 50, zero price to
  180, and zero reorder quantity to 10.
- [Clinical fallback merge](../backend/services/supabase_service.py#L317) can
  return a broader record shape than the database mobile projection.
- [Reconciliation](../backend/services/supabase_service.py#L692) replays
  non-underscore fields including `synced_at`, which is not a column in the
  supplied clinical schema; it also treats any 409 as synchronized without
  checking record equivalence.

**Required change:** Explicitly distinguish unavailable, empty, stale, and
successful results. Use `None` checks for numeric defaults. Define a single
public DTO per endpoint and an allowlisted persistence mapper. Reconciliation
must use an idempotent operation, explicit schema, and verified conflict handling.

### B13 - P1: Authentication and runtime state are not replica-ready

[OTPs and attempt counters](../backend/services/auth_service.py#L30) are
process-local; [send OTP](../backend/routes/auth.py#L143) generates a code but
does not dispatch it. [Revocations](../backend/core/security.py#L25) use a
process cache and JSON file. [Rate limiting](../backend/core/dependencies.py#L10)
uses default local storage and silently substitutes a no-op limiter when its
dependency is missing; login/OTP routes have no limiter decorators.

[JWT verification](../backend/core/security.py#L137) does not require expiry or
verify issuer/audience even though issuance includes these fields.
[Google verification](../backend/services/auth_service.py#L337) does not supply
an application audience, and the fallback does not enforce the configured
client audience.

**Required change:** Prefer a vetted identity provider/library, verified Google
audience/issuer/email status, short-lived access sessions and reviewed refresh
policy. Use shared atomic TTL storage for OTP attempts, rate limits, and
revocation where needed. Dispatch OTP through a testable adapter; hash stored
codes, enforce send/resend limits, and do not claim delivery before acceptance.
Bind role and membership changes to active session policy.

### B14 - P1: Backend flags are not true removable module boundaries

[All routers](../backend/main.py#L260) are imported/mounted unconditionally.
[Feature changes](../backend/routes/hospital.py#L77) store dictionaries; clinical,
commerce, and communication routes do not consistently enforce those settings.
[Runtime dev-mode toggling](../backend/routes/hospital.py#L253) changes one
worker's settings, while [mock lookup](../backend/core/config.py#L167) can prefer
the environment over the changed setting.

**Required change:** Treat demo/live mode as immutable deployment configuration.
Represent each product capability with an explicit contract and dependency list;
enforce tenant capabilities on backend commands as well as frontend navigation.
Disabling a feature should prevent new actions without deleting historical
records or breaking unrelated modules. Introduce a small composition registry,
not a dynamic plugin framework.

### B15 - P1: Deployment artifacts do not establish a working production stack

Evidence: [Compose](../infra/docker-compose.yml#L24),
[backend image](../backend/Dockerfile#L22),
[Nginx](../infra/nginx.conf#L1), and [Kong](../infra/gateway/kong.yml#L35).

- Database, backend, gateway, and Studio publish host ports; the database and
  Studio should not be publicly reachable. Example/default secrets remain
  fallback configuration. Do not reuse or print them during deployment.
- TLS termination, explicit security headers, API `no-store` policy, upload body
  limits, long-request/SSE timeouts, and SSE buffering behavior are not configured
  here. Nginx's default upload limit is incompatible with advertised large audio.
- Fixed `container_name` and host ports prevent straightforward Compose replica
  scaling; no distributed state/reverse-proxy scaling topology is provided.
- `VOICESTUDIO_URL` exists in settings but the
  [client](../backend/services/voicestudio_client.py#L12) hardcodes container-local
  loopback; no transcription service is defined in Compose.
- Studio points its HTTP metadata URL at the PostgreSQL port; no metadata
  service is defined. GoTrue/Storage role/schema/bootstrap compatibility still
  needs an actual fresh-stack test, not an assumption.
- Health readiness is just a startup flag:
  [startup](../backend/main.py#L60) tolerates deferred/failed reconciliation and
  [readiness](../backend/main.py#L163) then reports ready.

### B16 - P1: Schema provisioning and migration paths disagree

[Compose mounts](../infra/docker-compose.yml#L37) the master schema and seed,
not migration 002. [Migration 002](../db/migrations/002_multi_tenant_hospitals_doctors.sql#L61)
adds hospital/doctor columns to core tables that the master schema does not
include there. It also creates policies already created by the master schema,
so naively applying both paths can fail. The
[migration utility](../backend/scripts/migrate_json_to_db.py#L42) assesses files
and connectivity but does not migrate rows or generate the promised SQL seed.

**Required change:** Choose one versioned migration history with a migration
ledger and deployment job. Build clean databases and upgrade old ones through
that same history; verify schema parity and backfills. Introduce nonnullable
tenant/patient references, tenant-aware foreign keys and indexes, safe delete/
retention semantics, and server-owned monetary calculations. Do not rely on
first-start init scripts to upgrade existing database volumes.

### B17 - P1: Logging, alerts, and telemetry are not "zero PHI"

[Audit middleware](../backend/core/audit.py#L122) records actor/IP/path data and
raw exception strings. [Clinical audit calls](../backend/routes/clinical_records.py#L410)
include diagnosis in details. [Database alerts](../backend/services/supabase_service.py#L285)
include patient names and partial provider/database bodies.
[Telemetry sanitization](../backend/schemas/telemetry.py#L20) uses regexes and
only validates selected string fields, leaving fields such as route/source/
user action outside that same scrubbing path. Names and clinical narratives
are not generally removed. [Crash ingestion](../backend/routes/telemetry.py#L38)
has no authentication/rate decorator or explicit field-size bounds.

**Required change:** Separate restricted clinical audit records from PHI-free
operational telemetry; use allowlisted fields, opaque IDs and route templates.
Apply centralized redaction and payload limits. Ship restricted audit events to
an access-controlled append-only/tamper-evident store with retention policies,
not a tracked local file. A rotating file handler with process-local locking
does not establish immutable multi-worker forensic storage.

### B18 - P2: Latency and maintainability grow with shared orchestration

[Long booking workflows](../backend/routes/scheduling.py#L168) synchronously
coordinate persistence, calendar, email, WhatsApp, and DB synchronization.
[Google SDK calls](../backend/services/google_calendar.py#L144) and
[Jev HTTP calls](../backend/services/typesafe_jev_service.py#L80) block inside
paths invoked by async routes. List endpoints generally fetch entire tables/
JSON documents and paginate in Python. Many integrations create clients despite
the [shared pool](../backend/shared/http_pool.py#L12).

**Required change:** Move orchestration into domain application services,
paginate/filter in the database with tenant-first indexes, use connection pools,
and move slow/CPU-bound transcription/AI/notification work into bounded durable
workers. Offload synchronous SDK calls if they must remain. Add timeout budgets,
retry classification, circuit breaking where justified, and backpressure.

The [alert SSE stream](../backend/main.py#L233) detects changes by the length of
a ten-item slice, so new alerts stop triggering events once that slice stays
full. Alerts are also process-local. Use a tenant-authorized event cursor and a
shared event source, and test reconnect, bounded history, and a steady stream
beyond ten alerts.

### B19 - P1: Release claims are not enforced by a checked-in CI pipeline

No tracked CI workflow was found. [The root scripts](../package.json#L9) expose
tests/build/lint, but those commands are not an enforced release pipeline.
[Documentation](../README.md#L7) advertises runtime support and passing test counts
that this review did not reproduce end-to-end.

**Required change:** Add PR gates for backend lint/tests, frontend checks,
architecture rules, OpenAPI compatibility, migration tests on a real disposable
database, local secret/data scanning, and clean image builds. Test the declared
minimum and deployment Python runtimes and a supported Node version, including
dependency installation on each. Pin the deployment toolchain, produce a
dependency inventory, and promote only artifacts that passed these gates.
Replace static success claims with actual CI results.

## 4. Recommended architecture: modular monolith first

### Domain boundaries

| Module | Owns | Public interface | Optional dependencies |
|---|---|---|---|
| Identity/access | Membership, roles, sessions, invitations | Authenticated actor and authorization decisions | Approved identity provider, OTP delivery |
| Tenant governance | Public branding, capabilities, tenant lifecycle | Public tenant DTO, capability checks | Secret-reference resolver |
| Scheduling | Availability, bookings, cancellations | Book/cancel/query use cases | Calendar adapter; booking events |
| Clinical records | Patients, encounters, signed clinical content | Authorized clinical commands/queries | Media and AI adapters |
| Billing | Invoices, payment state, ledger | Issue/settle/query operations | Payment gateway, not browser-calculated totals |
| Dispensary | Catalogue, stock movements, fulfilment | Reserve/release/dispatch operations | Shipping adapter |
| Communications | Notification jobs and delivery attempts | Consume approved events, query delivery status | Email/SMS/WhatsApp adapters |
| Media/AI jobs | Private objects, transcription and analysis jobs | Submit/status/review operations | Object store and approved model providers |

Suggested implementation location: retain the current backend application,
organize domain `api`, `application`, `domain`, and `infrastructure` boundaries
only as modules are migrated. Avoid a large directory-only rewrite. Shared code
should be small and business-neutral: request context, errors, database unit of
work, observability, and integration protocols. Replace wildcard shared
re-exports with explicit public exports as touched.

### Dependency rules

1. Routers perform transport validation/authentication, call use cases, and map
   typed results/errors. They do not operate JSON files or provider SDKs.
2. Domain logic does not import FastAPI, runtime environment state, other
   modules' internals, or notification rendering.
3. Use cases depend on typed repository/integration protocols, supplied at
   application composition. Select Postgres, fake, or local adapters explicitly.
4. Cross-domain operations use a public application interface in-process first.
   Use durable events for asynchronous side effects, not HTTP between modules
   just because microservices may be desirable later.
5. Each module owns its writes. Cross-domain foreign references remain explicit;
   do not create an untyped universal data store.

### Feature detach contract

For each optional capability declare its identifier, prerequisite capabilities,
frontend entry points, backend permissions, required adapter configuration,
events consumed/emitted, and disabled response. Enforce it on the server.

For example, disconnecting communications must leave a booking committed, with
notification status `disabled` or `pending`, not cancel the booking or claim
delivery. Disconnecting AI must preserve manual clinical documentation and
existing signed records. Turning off billing must follow an explicit product
policy for outstanding invoices rather than removing historical access.

### When to extract a microservice

Extract only after a stable contract and an operational reason exist:
independent resource scaling, release ownership, isolation requirements, or
measured bottlenecks. Media/AI processing and communications are plausible first
candidates. They need tenant-scoped job payloads, private object references,
idempotent consumers, versioned events, retries/dead-letter handling, and their
own operational ownership. Do not share writable local JSON between services.
Avoid a separate database per module until service ownership actually requires it.

## 5. Reliable data and integration wiring

Recommended booking flow:

```text
Authenticate -> authorize tenant/patient -> validate capability and availability
 -> DB transaction: booking + slot invariant + idempotency record + outbox event
 -> commit -> return canonical booking and notification status
 -> worker delivers calendar/email/message -> records actual outcome
```

Use an outbox initially polled from PostgreSQL; add a broker only when throughput
or consumer isolation warrants it. Consumers must tolerate at-least-once delivery.
Return explicit `pending`, `sent`, `failed`, `disabled`, or demo-only `simulated`
states. [Calendar](../backend/services/google_calendar.py#L130),
[email](../backend/services/email_service.py#L124), and
[messaging](../backend/services/social_media_service.py#L140) currently simulate
success without a strict production-mode prohibition. Wrapping responses in
`success: true` must not override a nested delivery failure.

For clinical media, create an opaque encounter/object ID, stream with cumulative
byte limits, validate file content and malware policy, encrypt private object
storage, and authorize every download/delete. Store metadata/retention policy
in the database, not patient names in object names. A watermark detects certain
integrity changes; it is not encryption, access control, or legal certification.

Use one `/api/v1` contract, stable response models, consistent error envelopes
with opaque incident IDs, and database-side pagination. Maintain legacy aliases
only with explicit compatibility tests and a retirement plan.

## 6. Healthcare-data containment and safe repository sharing

### Immediate containment

1. Until provenance is confirmed, restrict repository/download/artifact access
   and prohibit real-data testing or public demos. Do not paste suspect values
   into issues, chats, screenshots, or these reports.
2. Have the authorized data owner classify tracked fixtures, seed SQL, static
   assets, logs, attachments, and configuration as synthetic, public institutional
   information, or restricted. Public clinic branding is not automatically PHI.
3. Inventory all reachable Git history, tags, branches, forks, release archives,
   CI artifacts, container registries, build caches, and existing clones using a
   locally approved scanner. This review checked current tracked content, not
   all historical objects or external copies.
4. Revoke/rotate any genuine provider credentials, exposed invitations, sessions,
   or account credentials identified. Hashes and expired tokens still need
   controlled handling; do not infer safety from appearance or age.
5. Replace committed operational datasets with generated synthetic fixtures
   under an explicit test-fixture location. Remove runtime datasets from Git's
   index through an approved change; preserve required restricted records outside
   the source repository according to retention policy.
6. If genuine sensitive data entered history, coordinate a controlled history
   cleanup and clone/cache remediation with repository administrators and the
   privacy/security owner. Do not rewrite shared history silently. Assess
   incident/notification obligations with the responsible legal/privacy team.

### Ongoing prevention

- Keep live data, recordings, watermarks, logs, caches, credentials and backups
  outside checkout/build contexts, in configured encrypted storage.
- Add explicit Git and Docker exclusions, with narrowly allowlisted synthetic
  fixtures/examples. Test a clean clone and inspect final image contents.
- Enforce pre-commit and CI secret/data scanning, protected branches, reviewed
  PRs, least-privilege repository access, and sanitized CI artifacts.
- Never store secrets in `VITE_*` variables, public tenant DTOs, static assets,
  application logs, or repository-backed hospital settings.
- Use separate secrets, identities, datasets, storage buckets, domains and
  service accounts for development, test, staging and production.
- Default nonproduction outbound communication to a local capture sink and
  allowlisted recipients; block real email/SMS/calendar/model endpoints unless
  explicitly approved for that environment.
- Encrypt in transit and at rest with managed keys, document access retention/
  deletion/backup policies, and test restore and disaster recovery.
- Document purpose, consent/legal basis, region, vendor contracts, subprocessors,
  retention, and clinician oversight. Technical controls do not by themselves
  establish healthcare regulatory compliance.

## 7. Test environments and deployment runbook

### Environment matrix to implement

| Environment | Persistence | Integrations | Exposure |
|---|---|---|---|
| Offline unit | Fakes / temporary stores | No network | Developer process |
| Local integration | Disposable PostgreSQL and private object store | Local mail capture, fake payment/calendar/AI | Loopback only |
| PR preview | Isolated ephemeral schema/database and bucket | Synthetic data, blocked outbound by default | Authenticated preview |
| Staging | Production-equivalent services, synthetic/de-identified approved data | Vendor sandboxes, recipient allowlists | Restricted TLS ingress |
| Production | Managed HA PostgreSQL, private encrypted storage | Approved live adapters | TLS edge, no public DB/admin ports |

These are target environments, not existing Compose profiles.

### Safe checks available now

Run from the repository root, without a real-data environment file:

```bash
# Offline validators; no application import or provider request.
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest \
  test.test_payment_dispatch test.test_payment_validator -v

# Read-only lint; the review observed two existing import-order failures.
python3 -m ruff check backend test --no-cache --output-format concise

# Syntax/interpolation only; does not launch or prove the stack.
docker compose --env-file .env.example \
  -f infra/docker-compose.yml config --quiet
```

### Full-suite prerequisites

Do not run the broad suite against an operational checkout yet.
[The root harness](../test/run_tests.sh#L16) invokes both test trees, but tests
such as [load tests](../test/test_load_100_users.py#L42) snapshot/write production-
path JSON and patch only selected external calls. Environment files are loaded
by application configuration, so real keys could enable real side effects.

First:

1. Select an actually supported Python runtime (the project declares 3.10+).
   Create an isolated virtual environment and install the pinned requirements.
2. Add injectable `DATA_DIR`/repository dependencies and temporary stores per
   test. Never snapshot/restore live patient data as a testing strategy.
3. Ensure tests cannot read developer/production environment files. Use explicit
   test settings and network-deny defaults, with only local fake services allowed.
4. Apply migrations to disposable PostgreSQL; create two synthetic tenants and
   role-specific users. Seed no live hashes, contacts, clinical files, or tokens.
5. Run both root and backend suites with `bash test/run_tests.sh`, then frontend
   checks from the companion report. Record real counts rather than README badges.
6. Run a fresh-container end-to-end suite through Nginx/Kong as well as direct
   backend tests, including OAuth callbacks, deep links, uploads, downloads,
   feature-disabled responses and dependency failures.

### Deployment sequence after blockers are fixed

1. Build immutable frontend/backend images from a clean, scanned context;
   produce dependency/image inventories and vulnerability scan results.
2. Validate required runtime settings with `APP_ENV=production` and
   `USE_MOCK_DATA=false`; reject default credentials, missing live adapters and
   inconsistent feature configuration. Keep secrets in the deployment secret
   manager, not image build arguments.
3. Provision private network/storage/database and TLS ingress. Use
   least-privilege identities, authenticated admin tooling, restricted CORS,
   request/connection limits and tested timeout budgets.
4. Run the versioned migration job once; verify schema version and backups.
   Do not run migration/reconciliation races independently in every API worker.
5. Seed only approved synthetic staging fixtures. Test clean installation,
   upgrade from the prior release, and rollback compatibility.
6. Start the API and workers. Liveness proves process health; readiness must prove
   critical database/schema/storage availability. Optional provider failure should
   mark that capability unavailable, not hide a broken core service.
7. Smoke-test tenant-isolated login, booking, record entry, media authorization,
   billing, stock, feature detachment and background-job completion.
8. Promote the same images, monitor error rate/latency/queue lag/DB saturation,
   and retain a tested rollback/restore procedure. Route audit logs to protected
   storage; do not attach clinical payloads to deployment logs.

## 8. Required verification gates

Suggested initial performance budgets below are **targets**, not measurements.
Agree them with expected clinic load and dataset size before claiming capacity.

| Gate | Required evidence |
|---|---|
| Authorization | Anonymous, patient, clinician/admin and super-admin matrix across two tenants; API and direct REST/DB tests |
| Production config | Valid production config starts; missing/weak configuration fails; no simulation accepted as live delivery |
| Contract correctness | Audio/hash/record/Google invite workflows pass success and failure tests with typed outputs |
| Persistence | DB outage cannot produce a false committed-success response; restart retains acknowledged writes |
| Concurrency | Two API replicas, no shared writable local filesystem, real Postgres: exactly one same-doctor contested-slot winner; unrelated doctor/tenant slots succeed |
| Stock/payments | Atomic stock updates; zero values preserved; server calculates prices/totals; gateway-authoritative payment confirmation |
| Retry safety | Duplicate client requests/events produce one business effect; partial provider failures are recoverable |
| Load | Representative 100 concurrent clients for 15 minutes; non-AI read p95 <= 500 ms, transactional command p95 <= 1 s, unexpected 5xx < 0.1%, zero invariant violations |
| Recovery | Kill one replica/worker and interrupt a provider; acknowledged writes survive, jobs retry safely, revoked sessions remain rejected |
| Privacy | Synthetic sentinel identifiers absent from unauthorized responses, logs, browser storage, images and outbound provider payloads |
| Deployment | Clean-volume bootstrap, migration upgrade, readiness failure, TLS routing, upload-size/timeout and restore drills |
| Module detachment | Disable AI, messaging, pharmacy and billing one at a time; unrelated flows remain usable and historical access follows policy |

[Existing 100-user tests](../test/test_load_100_users.py#L165) use threads against
an in-process `TestClient` with mocked synchronization. They are useful local
race tests, but do not prove sustained load, multiple workers/replicas, database
invariants, network behavior, or realistic dataset scaling.

## 9. Ordered implementation backlog

| Stage | Work | Exit condition |
|---|---|---|
| 0: Contain | B01-B07, B17; classify/remove restricted data, block unsafe routes/providers and public database paths | Safe synthetic-only internal environment; no unresolved patient-data exposure path |
| 1: Make workflows truthful | B08-B09, OTP dispatch, explicit provider states, typed API contracts | Valid production startup and genuine tested success/failure paths |
| 2: Establish durable core | B10-B13, B16; Postgres repositories, tenant/patient keys, transactional booking/stock, canonical DTOs | Replica-safe writes, migration parity and isolation tests |
| 3: Make modules detachable | B14/B18; use cases, capability checks, adapter injection, outbox/workers | Disable a capability without breaking unrelated domains |
| 4: Harden deployment | B15; private topology, secret management, health probes, CI, restore/rollback and monitoring | Production-like staging passes section 8 |
| 5: Extract selectively | Independently deploy measured hot/isolated worker capabilities | Demonstrated operational benefit without shared writable state |

Keep changes incremental: one domain and its dependent clients at a time,
contract tests before migration, feature flags for intentional behavior changes,
and no claims that a folder reorganization alone delivers scalability.

## 10. Validation actually performed

| Check | Result |
|---|---|
| Offline payment dispatch/validator tests | **24 passed** |
| Python AST parse, backend + root tests | **84 files passed**; syntax only, not type/import/runtime proof |
| Ruff, repository configuration | **Failed: two existing I001 import-order errors**, in [API tests](../test/test_api_endpoints.py#L17) and [scenario tests](../test/test_end_to_end_scenarios.py#L147) |
| Compose config with example environment | **Passed**, with obsolete `version` attribute warning |
| Isolated production validator | Reproduced rejection of otherwise valid synthetic configuration |
| Isolated signature binding | Reproduced unsupported audio `extension` and hash `mime_type` arguments |
| Pylance audio signature compatibility | One incompatible route call found |
| Isolated inventory mapping | Reproduced zero stock/price/reorder being replaced by defaults |
| Current tracked runtime-data structure | Populated sensitive field categories found; provenance and historical exposure not determined |
| Backend application/full suites | **Not run**: safe data/network isolation not established; CLI Python was 3.9.6, below declared minimum, and lacked `aiofiles`/`slowapi` |
| Pylance clinical route diagnostics | `reportMissingImports` for FastAPI in the editor-selected environment; distinct from CLI module availability |
| Containers, DB migrations/RLS, browser E2E, real load, vendors, backup restore | **Not run**; required release gates, not verified outcomes |

No application code, operational data, environment files, or dependency manifests
were changed for this review. Findings are remediation recommendations, not
implemented fixes.
