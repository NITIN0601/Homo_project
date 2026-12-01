# Production-Readiness Review — Data, Persistence, Concurrency & Performance

**Project:** `Homo_project` (FastAPI multi-tenant EHR; Super Admin / Hospital Admin / Patient dashboards)
**Scope:** database design, persistence layer, data integrity, concurrency, performance and scalability, system design
**Reviewed:** `db/schema.sql`, `db/migrations/001–008`, `db/seeds/001`, `db/README.md`, `backend/services/data_store.py`, `backend/shared/*`, `backend/services/supabase_service.py`, `backend/scripts/migrate_json_to_db.py`, `backend/services/{hospital,doctor,scheduling,feedback,auth,team,continuity,audio_manager,google_calendar}*.py`, `backend/routes/{scheduling,billing,clinical_records,dispensary,communications,telemetry}.py`, `backend/core/{audit,security}.py`, `backend/main.py`, `backend/Dockerfile`, `infra/docker-compose.yml`, `backend/data/**`. `backend/venv` was ignored.
**Method:** I read the code statically and checked the structure of the data files without printing PII. I ran one micro-benchmark against the real `services/scheduling_service.py`, using synthetic data, the project venv, and `PYTHONDONTWRITEBYTECODE=1`. I did not modify any project files.

---

## 1. Summary

**Verdict: not production-ready for persistence. Several P0 blockers.**

1. **JSON files are the actual source of truth for most entities, and PostgreSQL is mostly unused.** Hospitals, doctors, appointments, blocked dates, invoices, orders, visit summaries, inventory, local accounts, invites, token revocations and WhatsApp settings all live in `backend/data/*.json`. The SQL schema defines tables for most of them, but the services never read those tables. `scripts/migrate_json_to_db.py` only loads and counts records; it never writes to the database.
2. **Split-brain dual writes.** Appointments are committed to JSON first. Then calendar, email and WhatsApp calls run. Only after that is a best-effort PostgREST upsert attempted, and its failure is swallowed. The database's double-booking unique index therefore never takes part in the booking decision. Patient records are written to Postgres and then also copied, unencrypted, into a local "fallback" JSON file that grows without bound.
3. **Concurrency control is per host.** It relies on `fcntl.flock` plus a `threading.Lock`, and many read-modify-write paths have no lock at all, so lost updates are possible even with a single host. Once there are 2+ containers or replicas, nothing prevents double-booking or file divergence.
4. **The database layer provides no tenant isolation.** Several tables have no `hospital_id`. `doctor_blocked_dates.date` is globally `UNIQUE`. All RLS policies are `USING (true)`. The backend always calls PostgREST with the `service_role` key, which bypasses RLS anyway. Isolation therefore depends entirely on Python list filters applied after loading all tenants' data.
5. **Most PHI and financial features return 503 when `USE_MOCK_DATA=false`.** Billing, orders, clinical records, visit summaries and appointment status changes all do this. The production configuration is effectively "mock JSON mode or nothing."
6. **Performance does not scale with data size.**
   - Every request reads and parses whole files (`O(n)`), and the in-process cache only applies in mock mode.
   - A single global booking lock covers all tenants.
   - All handlers are `async def`, yet they do blocking file I/O, `fsync` and `flock` waits on the event loop.
   - `GET /appointments` in connected mode rewrites the whole appointments file once per row returned, which is O(N²) I/O.
   - The public availability endpoint takes about 1.1 s of event-loop CPU at 50k appointments (measured).
7. **Operational gaps:**
   - Migrations: no migration tracking, non-idempotent `CREATE POLICY`, `schema.sql` drifts from the migrations, and there are no down migrations.
   - Backups and PITR: none.
   - Encryption: no PHI encryption at rest for JSON files or audio.
   - Audit log: rotated per process, which is unsafe with several workers, and it is mutable and git-tracked.
   - Retention jobs: none.
8. **Committed runtime data.** 19 files under `backend/data` are tracked in git, including password hashes and salts, invite tokens, clinical-style visit data, and audit and crash logs. The data looks synthetic, but it includes a real-brand-like domain (`apollo.telecare.in`). Running the app or tests modifies tracked files: `git status` shows `audit_traces.jsonl` and `crash_reports.jsonl` as modified.

**Count by severity:** P0 = 7, P1 = 12, P2 = 9, P3 = 4.

---

## 2. Entity → storage map

"Mock" means `USE_MOCK_DATA=true`. "Connected" means `USE_MOCK_DATA=false` with Supabase/PostgREST.

| Entity | Actual storage (runtime) | File / table | Tenant-scoped? | Indexes / constraints actually enforced | Notes |
|---|---|---|---|---|---|
| Hospitals (tenants) | **JSON** (both modes) | `hospitals.json` (`hospital_service.py:28-33`) | n/a (is the tenant) | None. Uniqueness of id/domain is checked in Python (`hospital_service.py:144-149`) with no lock | SQL `public.hospitals` is used only by the health probe (`supabase_service.py:156`) and the partner-inventory existence check (`:561`). Holds payment API keys and social tokens in plaintext (`:235-269`) |
| Doctors | **JSON** | `doctors.json` (`doctor_service.py:17,28`) | Field `hospitalId` | Per-hospital email uniqueness in Python (`:97-99`) | SQL `doctors.email` is **globally** UNIQUE (`schema.sql:237`), which conflicts with the code |
| Local accounts (mock auth) | **JSON** | `hospital_accounts.json` (`auth_service.py:85-141`) | Field `hospital_id` | None | Auto-seeds default passwords `Admin@12345` / `Patient@12345` if missing (`auth_service.py:91-92`). Git-tracked with hashes and salts |
| Connected users | **Postgres** | `clinic_users` (`team_service.py:379,467,493,598,646`) | No (global) | `email UNIQUE` (case-sensitive; claim RPC uses `lower(email)`) | Global identity is acceptable, but needs a `lower(email)` unique index |
| Tenant roles / memberships / invitations | **Postgres** (connected), **JSON** `user_invites.json` (mock) | `tenant_roles`, `tenant_memberships`, `tenant_invitations` | Yes, `hospital_id NOT NULL` + composite FK | `UNIQUE(hospital_id, role_key)`, `UNIQUE(user_id, hospital_id)`, composite FK `(role_id, hospital_id)` | Best-designed part of the schema. `claim_tenant_invitation` uses `FOR UPDATE` correctly. Mock invites store plaintext tokens in git |
| Token revocations | **JSON + per-process memory** (mock); **Postgres** (connected) | `revoked_tokens.json` (`core/security.py:30-80`); `auth_token_revocations` (`team_service.py:167,186`) | n/a | PK `token_hash` | The JSON path reads the whole file on every auth check of a non-revoked token (`security.py:69-72`) |
| OTP codes | **Per-process memory** | `_OTP_CACHE` (`auth_service.py:33-34`) | No | none | SQL `otp_verifications` is unused. An OTP issued on worker A fails on worker B, and the brute-force counter is per worker |
| Appointments | **JSON = SSOT** + best-effort Postgres mirror (connected) | `appointments_sync.json` (`data_store.py:158-192`); `appointments` (`supabase_service.py:410-452`) | Field `hospitalId`; rows missing it fall back to `"default"` (`data_store.py:168`) | JSON: none. PG: `UNIQUE(hospital_id, doctor_id, start_time) WHERE doctor_id NOT NULL AND status NOT IN (...)` (`schema.sql:91-93`) | The PG unique index never takes part in the booking decision (see DB-1, DB-8) |
| Blocked dates / leave | **JSON** | `calendar_sync.json` (`data_store.py:235-244`) | Field `hospitalId` | None | SQL `doctor_blocked_dates` is unusable: no `hospital_id` or `doctor_id`, and `date UNIQUE` globally (`schema.sql:101-106`) |
| Consultation invoices | **JSON** (mock only; 503 when connected) | `invoices_sync.json` (`data_store.py:197-230`) | Field `hospital_id` | None. ID = ms timestamp (`billing.py:70`) | SQL `consultation_invoices` is unused. `schema.sql` lacks `hospital_id` (only migration 002 adds it) and has no currency column |
| Orders | **JSON** (mock only) | `orders_sync.json` (`data_store.py:350-369`) | Field `hospital_id` | Duplicate-ID check under `InterProcessLock` (only properly locked RMW besides the doctor roster) | SQL `orders` is unused and has no `hospital_id` |
| Legacy inventory | **Postgres `inventory` ∪ JSON** (mock only) | `inventory_sync.json`; `inventory` (`supabase_service.py:651-780`) | Python filter only | PK `id` (global) | Dual write: PATCH to PG and local JSON separately (`dispensary.py:98-99`). Restock is a lost-update RMW |
| Partner inventory | **Postgres** (read-only) | `partner_inventory` (`supabase_service.py:541-578`) | Yes, PK `(hospital_id, id)` + FK | PK, CHECKs ≥ 0 | Correctly scoped and paginated with `limit/offset`; no write path |
| Visit summaries (clinical timeline) | **JSON only** | `visits_sync.json` (`data_store.py:249-290`) | **No.** Keyed globally by `patientId`; `hospitalId` is optional inside the record | None | No SQL table exists. POST returns the whole map for all patients (DB-5) |
| Patient EHR consult records | **Postgres + duplicate JSON copy** (route 503 when connected) | `patient_records`; `supabase_fallback/patient_records.json` (`supabase_service.py:250-320`) | **No.** `schema.sql:28-37` has no `hospital_id` or `patient_id`; the insert payload has neither (`:264-272`) | GIN on JSONB, btree on name and date | The read filters by `hospital_id`/`patient_id` in Python (`clinical_records.py:256-270`), but those keys do not exist in DB rows |
| Upload hashes (anti-spam) | **Postgres + JSON fallback** | `uploaded_file_hashes`; `supabase_fallback/uploaded_file_hashes.json` | **No** (global dedupe) | `file_hash UNIQUE` (+ a redundant extra index) | A global dedupe tells tenant B that tenant A already uploaded the same file |
| Patient feedback | **Postgres** (connected) / JSON (mock) | `patient_feedback`; `patient_feedback.json` (`feedback_service.py:16-57`) | Yes, `hospital_id NOT NULL` FK | `(hospital_id, submitted_at)`, `(hospital_id, patient_id)`, CHECKs | Good. `patient_id` is TEXT with no FK |
| Patients (as an entity) | **Does not exist** | — | — | — | Patient identity is spread across accounts, appointment email/phone, `patientId` strings, and `patient_name` text |
| WhatsApp settings | **JSON, global** | `whatsapp_settings.json` (`data_store.py:328-345`) | **No** | none | Any hospital admin overwrites the one platform-wide config (`communications.py:46-52`); this path has no mock-mode guard |
| Holidays cache | JSON | `holidays_*.json` (`calendar_service.py`) | Per country | none | Uses `asyncio.to_thread` correctly |
| Audit trail | JSONL, local | `audit_traces.jsonl` (`core/audit.py:27-77`) | `hospital_id` comes from a spoofable header | none | `RotatingFileHandler` per process; 20 MB × 100 files |
| Crash reports | JSONL, local, unbounded | `crash_reports.jsonl` (`routes/telemetry.py:22-34`) | no | none | No rotation; public ingest endpoint |
| Admin alerts | Per-process memory | `_ADMIN_ALERTS` (`supabase_service.py:37`) | no | none | Lost on restart; different on each worker |
| Audio recordings / watermarks | Local FS | `data/recordings/`, `data/watermarks/` (`audio_manager.py:27-32`) | No partitioning | none | Unencrypted; no size cap; routes currently 503 |

### `backend/data/` layout (sizes only; PII not printed)

| File | Size | Entries | Git-tracked | Observations (structural scan) |
|---|---|---|---|---|
| `appointments_sync.json` | 10.1 KB | 16 | yes | Names, emails (all synthetic domains), phones |
| `audit_traces.jsonl` | 260 KB | 1,387 lines | **yes** (modified in working tree) | Contains about 12 email addresses inside paths and details; IPs are private/loopback only |
| `crash_reports.jsonl` | 325 KB | 101 lines | **yes** (modified) | Unbounded |
| `calendar_sync.json` | 2 B | 0 | yes | |
| `doctors.json` | 5.5 KB | 4 | yes | 2 emails at `apollo.telecare.in` (real-brand-like domain) |
| `holidays_2026.json` | 13.7 KB | — | yes | |
| `hospital_accounts.json` | 4.8 KB | 11 | **yes** | **Password `hash` + `salt` for 11 accounts**, including super-admin |
| `hospitals.json` | 12.9 KB | 3 | yes | `paymentGateway`/`socialMedia` token fields present (currently empty values) |
| `inventory_sync.json` | 2.9 KB | 8 | yes | |
| `invoices_sync.json` | 6.5 KB | 15 | yes | Patient names and amounts |
| `orders_sync.json` | 2 B | 0 | yes | |
| `revoked_tokens.json` | 2 B | 0 | yes | |
| `user_invites.json` | 0.7 KB | 2 | **yes** | **Plaintext invite `token` values** |
| `visits_sync.json` | 30.7 KB | 3 patients (28/1/1 visits) | **yes** | Clinical-style fields: `bloodGroup`, `knownAllergies`, `medicalHistory` |
| `whatsapp_settings.json` | 0.2 KB | — | yes | |
| `supabase_fallback/patient_records.json` | 5.7 KB | 8 | **yes** | `homeopathic_analysis`, local audio paths |
| `supabase_fallback/uploaded_file_hashes.json` | 1.2 KB | 4 | yes | |
| `supabase_fallback/*.json.lock` | 0 B | — | **yes** | `.gitignore:60` only ignores top-level `backend/data/*.lock` |
| `*.lock` (top-level, 14 files) | 0 B | — | no | One lock file per JSON file, plus `appointment_booking.lock` and `doctor_roster.lock` |
| `recordings/`, `watermarks/` | empty | — | no | |

Assessment: the data looks synthetic (example, demo and clinic domains; a single phone pattern). However, these files contain password hashes, invite tokens and PHI-shaped records, and they are under version control. Real PHI could easily be committed by accident during a pilot (see DB-11). `backend/.dockerignore` correctly excludes `data/`, so this data is not baked into images.

---

## 3. System design

### 3.1 Current state

```mermaid
flowchart LR
  subgraph Clients
    SA[Super Admin UI]; HA[Hospital Admin UI]; PT[Patient UI]
  end
  Clients -->|HTTPS| NGX[nginx / gateway]
  NGX --> W1[uvicorn worker 1]
  NGX --> W2[uvicorn worker 2..N]
  subgraph "Backend container (single host)"
    W1 & W2 -->|blocking open/json.load/fsync + flock on event loop| FS[(backend_data volume<br/>*.json SSOT<br/>*.lock flock files<br/>audit_traces.jsonl / crash_reports.jsonl<br/>supabase_fallback/*.json<br/>recordings/ watermarks/)]
    W1 -.->|per-process| MEM1[[_CACHE, _OTP_CACHE,<br/>_REVOKED_TOKENS, _ADMIN_ALERTS]]
    W2 -.->|per-process| MEM2[[separate copies]]
  end
  W1 & W2 -->|httpx pool, service_role key,<br/>best-effort, no retry| KONG[Kong] --> PGRST[PostgREST] --> PG[(Postgres<br/>schema.sql only via initdb<br/>RLS USING true; bypassed)]
  W1 & W2 -->|sync googleapiclient .execute()| GCAL[Google Calendar]
  W1 & W2 -->|httpx per-call clients| NOTIF[Email / WhatsApp]
  classDef bad fill:#fdd,stroke:#c00;
  class FS,MEM1,MEM2 bad;
```

What happens on a booking today (`routes/scheduling.py:317-497`):

```
flock(global appointment_booking.lock)  ← all tenants, blocks event loop
  load appointments_sync.json  (x3: policy check, capacity, save)
  compute capacity in Python
  write whole appointments_sync.json + fsync
unlock
Google Calendar insert (sync, blocking)     ← failure → local "Cancelled" only
email + WhatsApp
PostgREST upsert (3s timeout, errors swallowed → None)  ← PG unique index result ignored
```

### 3.2 Target state

```mermaid
flowchart LR
  Clients --> LB[Load balancer] --> API1[API replica 1] & API2[API replica N]
  subgraph "Stateless API (async)"
    API1 & API2 -->|asyncpg/SQLAlchemy pool via PgBouncer<br/>SET app.hospital_id per txn| PGW[(Postgres primary<br/>tenant_id NOT NULL everywhere<br/>RLS on app role, not service_role<br/>EXCLUDE constraint for bookings<br/>pgcrypto/KMS envelope for PHI cols)]
    API1 & API2 --> REDIS[(Redis<br/>rate limit, OTP, revocation cache,<br/>read-through cache, pub/sub alerts)]
    API1 & API2 -->|presigned URLs| OBJ[(Object storage S3/GCS<br/>SSE-KMS, per-tenant prefix,<br/>lifecycle/retention)]
  end
  PGW -->|transactional outbox table| WORKER[Outbox worker / queue] --> GCAL[Google Calendar] & NOTIF[Email/WhatsApp] 
  PGW --> RR[(Read replica<br/>reports/dashboards)]
  PGW -->|WAL archiving| PITR[(PITR backups<br/>tested restores)]
  API1 & API2 -->|structured logs| LOGS[Central log pipeline<br/>append-only / WORM audit store]
```

Target booking flow:

```
BEGIN;
  SET LOCAL app.hospital_id = $tenant;
  INSERT INTO appointments(...) VALUES (...);   -- EXCLUDE USING gist (tenant, doctor, tstzrange) guards overlap
  INSERT INTO outbox(event='appointment.created', payload, idempotency_key);
COMMIT;                                           -- 23P01 → HTTP 409
outbox worker → Google Calendar / notifications (retry + backoff, idempotent)
```

---

## 4. Findings

Severity scale: **P0** = blocker, **P1** = high, **P2** = medium, **P3** = low.

### P0 — Blockers

#### DB-1 (P0): JSON files are the de-facto SSOT; Postgres is a lossy side-mirror; the JSON→DB migration is a no-op
- **Evidence**
  - Hospitals: `services/hospital_service.py:4,28-33`. Doctors: `services/doctor_service.py:17,28`. Appointments, invoices, blocked dates, visits, inventory, WhatsApp settings and orders: `services/data_store.py:158-369`. Accounts and invites: `services/auth_service.py:85-141,272-568`. Revocations: `core/security.py:30-61`.
  - Booking commits to JSON (`routes/scheduling.py:426`) before the Postgres sync (`:488`). `sync_appointment_to_supabase` returns `None` on any HTTP or connection error (`services/supabase_service.py:427-452`), and the caller ignores the return value (`scheduling.py:488,587,610`).
  - `scripts/migrate_json_to_db.py:61-90` only loads files and logs their counts. It never inserts anything, even though its docstring claims it "Migrates historical data… Ensures parity."
  - `GET /appointments` prefers Supabase, but an error or an empty result silently falls back to JSON (`scheduling.py:539-540`, `supabase_service.py:614`).
- **Impact**
  - Two diverging sources of truth.
  - The database's double-booking constraint is never authoritative.
  - A successful 201 to the user can correspond to no database row.
  - A Supabase outage makes reads silently return stale or partial data.
  - Moving to Postgres later needs a real data migration that does not exist.
- **Fix**
  - Choose Postgres as the only SSOT for every entity.
  - Replace `data_store.py` with a repository layer (asyncpg or SQLAlchemy async) that writes in transactions.
  - Delete the JSON write paths and the `supabase_fallback` mirror.
  - Write a real, idempotent, verifiable ETL (`INSERT … ON CONFLICT`, checksums and row counts per entity, dry-run mode).

#### DB-2 (P0): Lost updates — read-modify-write without a lock spanning read and write
- **Evidence**
  - `_store_lock` is held separately for the read (`data_store.py:107`) and the write (`:135`), so nothing protects the window in between.
  - Unprotected read-modify-write paths:
    - `save_appointment` (`:173-182`).
    - `update_appointment_status` (`:186`), which uses a cached read with a 3 s TTL in mock mode, so it can overwrite newer data with a stale copy.
    - `save_invoice` (`:213`, cached), `update_invoice` (`:224`, cached), `update_inventory_item`/`restock_inventory_item` (`:303-321`, cached; a restock increment can be lost), `save_visit_summary` (`:257-265`, cached).
    - `save_hospital` (`hospital_service.py:121-132`), `create_hospital` (check at `:144-146`, then save, which re-reads), `delete_hospital` and its cascade (`:281-310`), `delete_doctor` (`doctor_service.py:149-167`, outside `_roster_lock`), `revoke_token` (`security.py:56-59`), `create_invoice` (check at `billing.py:127`, then save at `:129`).
    - `GET /appointments` calls `save_appointment` outside `_booking_lock` (`scheduling.py:541-545`), so it races with bookings.
  - `_save_fallback` locks the **temp file** (`supabase_service.py:135`) rather than the target, so it gives no protection. `_record_hash_locally` and the fallback insert paths are read-modify-write without a lock (`:215-230,234-244,311-318`).
- **Impact**
  - Concurrent admin edits (hospital branding vs. doctor cascade, two invoice updates, restock vs. update) silently drop writes.
  - Revocations can be lost, which re-enables logged-out tokens.
  - Duplicate hospitals or invoices can be created.
- **Fix**
  - Use DB transactions with row-level `UPDATE … WHERE id=… AND version=…` (optimistic concurrency) or `SELECT … FOR UPDATE`.
  - Use atomic increments (`stock_qty = stock_qty + $1`).
  - Use unique constraints for idempotent creation.
  - Interim mitigation only: one exclusive lock held across load→mutate→save for every mutator.

#### DB-3 (P0): Concurrency control is per host (`flock`); it is invalid for multiple containers or replicas, and one global lock serializes all tenants
- **Evidence**
  - `InterProcessLock` = `threading.Lock` + `fcntl.flock` on a local file (`data_store.py:50-81`). There is a module-level `_booking_lock` for all hospitals (`scheduling.py:65`).
  - The compose file mounts a `local`-driver volume (`infra/docker-compose.yml:20-21,151`). The Dockerfile scales workers through `WEB_CONCURRENCY` (`backend/Dockerfile:36-37`).
  - On NFS, EFS or SMB, `flock` behaviour is implementation-dependent.
  - In the Kubernetes or Vercel style deployment implied by `vercel.json`, each pod has its own disk, so the JSON state diverges completely.
- **Impact**
  - Double-booking across replicas.
  - Split data per pod.
  - Bookings for all tenants are serialized on one lock (see PERF-5).
- **Fix**
  - Move concurrency control into Postgres: an EXCLUDE constraint (DB-8) plus transactions.
  - If an application-level lock is still needed, use `pg_advisory_xact_lock(hashtext(tenant||doctor||date))`, scoped per tenant and doctor.

#### DB-4 (P0): No tenant isolation at the DB layer; RLS is permissive and bypassed by `service_role`
- **Evidence**
  - Tables with no tenant key in `schema.sql`: `patient_records` (`:28-37`), `consultation_invoices` (`:114-131`; `hospital_id` exists only through migration 002), `doctor_blocked_dates` (`:101-107`, where `date DATE NOT NULL UNIQUE` means only **one block per calendar date platform-wide**), `orders` (`:188-204`), `inventory` (`:168-183`), `otp_verifications`, `uploaded_file_hashes` (global dedupe).
  - `appointments.hospital_id` is nullable with no FK in `schema.sql:74`.
  - Every policy is `USING (true)` / `WITH CHECK (true)` (`schema.sql:400-416`; `001:176-188`; `002:98-102`).
  - The backend always sends the service-role key (`supabase_service.py:96-103`, `use_service_role=True` default). `service_role` has `BYPASSRLS` in Supabase and `GRANT ALL` (`schema.sql:431`).
  - `mobile_patient_view` (`schema.sql:53-66`) is a definer view (no `security_invoker`), so RLS would be bypassed even for restricted roles.
  - `insert_patient_record` sends neither `hospital_id` nor `patient_id` (`supabase_service.py:264-272`). The read loads **every tenant's** records (`:329`) and then filters on keys that do not exist in the DB rows (`routes/clinical_records.py:256-270`).
- **Impact**
  - Any bug in a Python filter is a cross-tenant PHI breach; there is no defence in depth.
  - Patient records written in connected mode are permanently untenanted.
  - Blocked dates cannot be modelled per hospital or doctor at all.
- **Fix**
  - Add `hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT` to every tenant-owned table, and use composite FKs `(hospital_id, x_id)`.
  - Create a non-bypass application role. Set `SET LOCAL app.hospital_id` per transaction. Write policies such as `USING (hospital_id = current_setting('app.hospital_id'))`.
  - Use `security_invoker = true` on views.
  - Keep `service_role` for migrations only.
  - Add a `patients` table, `(hospital_id, patient_id)` scoped.

#### DB-5 (P0): `POST /visit-summaries` returns every patient's clinical file across all tenants; visits are not tenant-keyed
- **Evidence**
  - `save_visit_summary` returns `current`, the entire `{patientId: file}` map (`data_store.py:256-266`). The route returns it as `"record": saved` (`routes/clinical_records.py:418,434-438`).
  - Visit files are keyed only by `patientId`. The new-file template has no `hospitalId` (`data_store.py:258-260`).
- **Impact**
  - A staff member of hospital A who adds one visit for their own patient receives the PHI of every patient on the platform, in mock mode, which is the only mode in which this works.
- **Fix**
  - Return only the saved visit.
  - Store visits in a `visits(hospital_id, patient_id, …)` table.
  - Add a regression test asserting that the response contains exactly one patient.

#### DB-6 (P0): Production mode has no durable store for core features (billing, orders, clinical, visit timelines, appointment status)
- **Evidence:** every one of these returns 503 when `USE_MOCK_DATA` is false:
  - `routes/billing.py:48,66,139,178,196,254,336`
  - `routes/scheduling.py:636-640`
  - `routes/clinical_records.py:164,197,353,368,380`
  - `routes/dispensary.py:62,88,111`
- **Impact**
  - The only working configuration for the three dashboards is mock mode, which runs on the JSON store and has every issue in this report.
  - Appointment status changes (cancel, complete) are impossible in production, so slots can never be freed.
- **Fix:** complete the Postgres-backed repositories for these domains (migration plan Phase 1–2) before any pilot.

#### PERF-1 (P0): `GET /appointments` triggers O(N²) disk I/O in connected mode and loads all tenants unbounded
- **Evidence**
  - `fetch_appointments_from_supabase` selects `*` from every tenant with no `limit` or `hospital_id` filter (`supabase_service.py:585`).
  - The route then calls `save_appointment(apt)` for **each** row (`scheduling.py:541-545`). Each call loads, deep-copies, serializes and fsyncs the whole file (`data_store.py:173-182`, `:107-111`, `:136-141`).
  - Pagination happens only after all of this, in memory (`scheduling.py:558`).
- **Impact**
  - Measured per-pass costs are about 20 ms load + 22 ms deepcopy + 17 ms dump at 10k rows (5 MB), and about 105/115/86 ms at 50k rows (25.6 MB).
  - One GET at 10k appointments therefore costs about 10k × 60–80 ms ≈ **10–13 minutes** of blocking event-loop time, plus 50 GB of writes. At 50k rows it never finishes.
  - Each call also amplifies wear and races with bookings (DB-2).
- **Fix**
  - Remove the "mirror" loop.
  - Query `appointments WHERE hospital_id=$1 [AND patient_id=$2] ORDER BY start_time DESC LIMIT $n` using keyset pagination.
  - Push the role-based scoping into SQL.

### P1 — High

#### DB-7 (P1): Schema drift and non-reproducible, non-idempotent migrations
- **Evidence**
  - `docker-compose.yml:36-37` applies **only** `schema.sql` plus the seed at initdb. Migrations are never run.
  - `schema.sql` lacks what migration 002 adds:
    - `hospital_id` on `consultation_invoices` and `patient_records`
    - FKs on `appointments.hospital_id`/`doctor_id`
    - Indexes `idx_appointments_hospital_id`, `idx_appointments_doctor_id`, `idx_invoices_hospital_id`, `idx_patient_records_hospital_id`
  - It also lacks `idx_appointments_hospital_start` from migration 004.
  - `CREATE POLICY` has no `IF NOT EXISTS` or drop guard (`schema.sql:400-416`, `001:176-188`, `002:98-102`), so re-running fails.
  - 001, 002 and 005 are not wrapped in a transaction.
  - There is no `schema_migrations` ledger and there are no down or rollback scripts.
  - `004:5-6` adds `hospital_id`/`doctor_id` **without FKs** when 002 was not applied.
  - `004:14-17` does `DROP INDEX` then a non-`CONCURRENTLY` `CREATE UNIQUE INDEX`. That takes an exclusive lock and fails if any duplicate active slots already exist, and there is no pre-check for duplicates.
  - The README admits migrations were never tested against a live DB (`db/README.md:45,54,100`).
- **Impact:** environments diverge depending on how they were bootstrapped, a fresh `schema.sql` database misses tenant columns, and upgrades can fail half-applied.
- **Fix**
  - Adopt a migration tool (Alembic, sqitch, Supabase CLI, or dbmate) with a version table.
  - Generate `schema.sql` as a `pg_dump --schema-only` artefact of the migrations rather than editing it by hand.
  - Guard policies with `DROP POLICY IF EXISTS`.
  - Use `CREATE INDEX CONCURRENTLY` outside transactions for large tables.
  - Add a CI job that runs `migrate up` on an empty DB, diffs against `schema.sql`, then runs `migrate down` and `up` again.

#### DB-8 (P1): The double-booking constraint is incomplete and status values drift
- **Evidence**
  - `UNIQUE (hospital_id, doctor_id, start_time)` (`schema.sql:91-93`) only catches identical start instants. Overlapping intervals with different durations or offsets are allowed.
  - Unassigned "Pending" reservations (`doctor_id IS NULL`) are excluded, so reception capacity is enforced only in Python (`scheduling_service.py:133-161`).
  - `status` is free TEXT with no CHECK. The code writes `"Confirmed"`/`"Pending"`/`"In Consultation"`/`"No-Show"`, lowercased in the sync (`supabase_service.py:404`); a typo such as `no_show` would silently occupy a slot.
  - The compensating cancel after a Google failure updates only JSON (`scheduling.py:447-449`).
- **Fix**
  - `ALTER TABLE appointments ADD CONSTRAINT no_overlap EXCLUDE USING gist (hospital_id WITH =, doctor_id WITH =, tstzrange(start_time,end_time,'[)') WITH &&) WHERE (status IN ('pending','confirmed','in_consultation'))` (requires `btree_gist`).
  - Add `CHECK (end_time > start_time)` and a status enum or CHECK.
  - Model reception capacity with a `slot_reservations` table, or with a `SELECT … FOR UPDATE` on a `(hospital, date, slot)` capacity row.

#### DB-9 (P1): No transactional outbox — external side effects interleave with commits
- **Evidence**
  - Google Calendar runs after the local commit (`scheduling.py:435-458`); then email and WhatsApp; then the DB sync.
  - `get_calendar_service()` builds the client on every call, and `.execute()` is synchronous (`services/google_calendar.py:46-63,144`).
  - `POST /sync/reconcile` is disabled in production "until an idempotent outbox is configured" (`main.py:251-252`).
- **Impact**
  - A crash between steps leaves orphan calendar events, patients who received a confirmation but have no DB row, or the reverse.
  - Retries create duplicate events.
- **Fix**
  - Add an `outbox(id, hospital_id, aggregate_id, event_type, payload, idempotency_key UNIQUE, attempts, next_attempt_at)` table, written in the same transaction as the booking.
  - Process it with a worker that uses exponential backoff, and use Google `eventId` derived from the appointment id for idempotency.

#### DB-10 (P1): PHI and secrets are stored at rest without encryption; PHI is duplicated into an unbounded fallback file
- **Evidence**
  - Plain JSON files hold PHI: `visits_sync.json`, `appointments_sync.json`, `invoices_sync.json`, `supabase_fallback/patient_records.json`.
  - `insert_patient_record` writes a full local copy **after** a successful DB insert (`supabase_service.py:306-318`). The copy is never pruned and is not tenant-partitioned.
  - Audio is streamed to `data/recordings/` in plaintext with no size cap (`audio_manager.py:161-174`).
  - `hospitals.json` stores `paymentGateway.apiKey`, WhatsApp `apiToken` and social `accessToken` (`hospital_service.py:235-269`).
  - Postgres stores `homeopathic_analysis` JSONB in cleartext. The only encrypted field is `totp_secret_encrypted`.
  - File modes are mixed: JSON files are 0600, but the JSONL logs are 0644.
- **Fix**
  - Use disk or volume encryption, which is the minimum.
  - Move audio and images to object storage with SSE-KMS and per-tenant prefixes.
  - Envelope-encrypt high-sensitivity columns (pgcrypto with a KMS-managed DEK, or application-side encryption).
  - Move tenant secrets to a secrets manager and keep only references in the DB.
  - Remove the fallback PHI copy.

#### DB-11 (P1): Runtime data, credentials and logs are committed to git and mutated by test or dev runs
- **Evidence**
  - `git ls-files backend/data` returns 19 files, including `hospital_accounts.json` (11 hash/salt pairs, including super-admin), `user_invites.json` (plaintext invite tokens), `visits_sync.json`, `audit_traces.jsonl` and `crash_reports.jsonl`.
  - `git status` shows the two JSONL files as modified.
  - `.gitignore:59-61` ignores only top-level `*.lock`, so `supabase_fallback/*.lock` are tracked.
  - The seed gives the admin and the demo patient **identical** hash and salt (`db/seeds/001_seed_initial_data.sql:20-21`).
  - `_load_accounts` auto-seeds known default passwords whenever the file is missing (`auth_service.py:85-136`).
- **Fix**
  - `git rm --cached backend/data/**` and ignore the directory entirely.
  - Generate fixtures in a temp directory per test run.
  - Rotate any credentials that ever matched these hashes, and scan git history (e.g. `git filter-repo`) before the repo is shared.
  - Never auto-seed privileged accounts outside an explicit dev flag.

#### DB-12 (P1): The audit trail is not reliable or tamper-evident, and its retention is too short
- **Evidence**
  - `RotatingFileHandler(maxBytes=20MB, backupCount=100)` is created **in every worker process** (`core/audit.py:68-77`). With more than one uvicorn worker, rotations race: each process renames and reopens independently, so entries are lost or interleaved and backups can be clobbered.
  - The `threading.Lock` (`:31,84`) is in-process only.
  - `hospital_id` and `trace_id` come from client-controlled headers (`:116,123-127`).
  - Log size: about 190 B per entry (1,387 lines ≈ 260 KB). At 50 req/s that is about 0.8 GB/day, so the 2 GB cap keeps only about **2.5 days** of history. HIPAA expects audit retention of years.
  - Entries contain emails embedded in paths.
  - `crash_reports.jsonl` has no rotation at all (`routes/telemetry.py:26-34`) and is fed by a public ingest endpoint, so it can fill the disk (DoS).
- **Fix**
  - Emit structured logs to stdout and ship them to a central append-only store (for example CloudWatch or GCS with retention lock / WORM).
  - Optionally write clinical audit events into an `audit_events` table: partitioned by month, `INSERT`-only grants, hash-chained.
  - Derive the tenant from the verified JWT.
  - Rate-limit and size-cap crash ingest.

#### DB-13 (P1): Supabase/PostgREST client — swallowed errors, no retries or idempotency, filter injection, per-process alert state
- **Evidence**
  - `except Exception` → `record_admin_alert` → `return []`/`None` (`supabase_service.py:600-614,668-682,716-728,764-780`). Callers interpret `[]` as "use JSON."
  - Filters are interpolated without encoding: `appointments?id=eq.{…}` (`:621`, uuid-normalized, so safe) and `inventory?id=eq.{item_id}` (`:733`, raw path parameter; `&`/`,` can inject PostgREST operators). Contrast `feedback_service.py` and `fetch_partner_inventory`, which use `params=` correctly.
  - `sync_inventory_to_supabase` POSTs without `on_conflict`/merge, so updates to existing ids return 409 and are dropped (`:686-705`).
  - There are no retries with backoff or jitter.
  - `_ADMIN_ALERTS` is a per-process list (`:37`); the alert SSE stream shows different data depending on which worker serves it.
  - The pool is reasonable (`http_pool.py:14-17`: 30 connections, 5 s connect / 45 s read, per worker). However, `notification_service.py:187,366`, `email_service.py:146,261` and `calendar_service.py:106` create a new `AsyncClient` per call, so they do not use the pool.
- **Fix**
  - Raise typed errors and surface 503 instead of falling back.
  - Always pass filters through `params=`.
  - Use upserts with `on_conflict`.
  - Add tenacity-style retries for idempotent GETs only.
  - Move alerts to Redis pub/sub or a DB table.
  - Use the shared pool everywhere.

#### DB-14 (P1): Session/OTP state is in per-process memory
- **Evidence**
  - `_OTP_CACHE` and `_OTP_ATTEMPT_COUNTER` (`auth_service.py:33-34`).
  - `_REVOKED_TOKENS` (`security.py:27`), with JSON persistence that is itself racy (DB-2).
- **Impact**
  - With N workers, an OTP verification fails on N-1 of N requests, and the brute-force limit becomes 5×N attempts.
  - Revocation is eventually consistent per worker.
- **Fix:** use Redis with TTL keys (OTP, attempts, revocations), or the existing `otp_verifications`/`auth_token_revocations` tables with an index on expiry.

#### DB-15 (P1): Global WhatsApp configuration is writable by any hospital admin
- **Evidence:** `save_whatsapp_config` writes the single file `whatsapp_settings.json` (`data_store.py:328-345`). The `POST /whatsapp/register-admin` route requires only `require_admin_role` (`routes/communications.py:46-52`); it has no tenant key and no mock-mode guard.
- **Impact:** one tenant overwrites the notification identity of every tenant, which is both a cross-tenant integrity issue and a deliverability issue.
- **Fix:** move the setting into `hospitals.integrations` (or a `tenant_integrations` table keyed by `hospital_id`), and store secrets by reference.

#### PERF-2 (P1): Blocking I/O and locks inside `async def` handlers stall the event loop
- **Evidence**
  - Every route handler is `async def`. `load_json`/`save_json` do blocking `open`, `json.load`/`json.dump`, `os.fsync` and `flock` waits (`data_store.py:105-153`).
  - `InterProcessLock.__enter__` blocks on `threading.Lock` and then `flock(LOCK_EX)` (`:61-66`). While another process holds the lock, the waiting worker's entire event loop is frozen.
  - Google API `.execute()` is synchronous (`google_calendar.py:144`).
  - `httpx.get(...)` is synchronous in `verify_google_id_token` (`auth_service.py:361`), and `google_requests.Request()` is also blocking.
  - The audit write (`audit.py:84-85`) and the watermark write (`audio_manager.py:86-88`) are synchronous.
  - Only `calendar_service.py:93,122,174` correctly uses `asyncio.to_thread`.
  - Latent deadlock: `threading.Lock` is not re-entrant. If anyone adds an `await` inside `with _booking_lock:`, a second coroutine on the same thread will block the loop forever while the first can never resume.
- **Fix**
  - Use async DB drivers.
  - Wrap any remaining synchronous SDK calls in `await asyncio.to_thread(...)`, or declare those routes as plain `def` so Starlette runs them in its threadpool.
  - Never hold a thread lock across an event-loop boundary.

#### PERF-3 (P1): The availability computation is CPU-heavy, unauthenticated, and scans all tenants
- **Evidence**
  - `GET /scheduling/availability` (public; `scheduling.py:157-181`) loads the full appointment file, then for each day (up to 3) and each slot calls `slot_capacity`.
  - `slot_capacity` iterates over **all** appointments (all tenants, filtered inline), calls `appointment_overlaps_slot`, which builds ZoneInfo datetimes, and recomputes `operational_slots` per doctor per slot with regex parsing (`scheduling_service.py:133-161,37-70`).
  - Complexity: `O(days × slots × (A + D × slots))`.
- **Measured** (project venv, 5 doctors, 9 tenants, 10% of rows in the target tenant, 3 days × 16 slots, synthetic data):

  | Appointments in file | JSON size | `json.load` | `deepcopy` | `json.dump` | One availability call |
  |---|---|---|---|---|---|
  | 1,000 | 0.5 MB | 2 ms | 2 ms | 2 ms | **36 ms** |
  | 10,000 | 5.1 MB | 20 ms | 22 ms | 17 ms | **233 ms** |
  | 50,000 | 25.6 MB | 105 ms | 115 ms | 86 ms | **1,074 ms** |

- **Impact:** at 50k appointments, four concurrent anonymous requests freeze all four workers for about 1 s each. This is a trivial DoS.
- **Fix**
  - Use the SQL `SELECT doctor_id, tstzrange(...) FROM appointments WHERE hospital_id=$1 AND start_time >= $d0 AND start_time < $d3 AND status IN (...)` with index `(hospital_id, doctor_id, start_time)`.
  - Precompute operational slots once per doctor per day.
  - Cache per `(tenant, date)` in Redis with invalidation on booking.
  - Rate-limit the endpoint.

#### PERF-4 (P1): Every request does full-file reads; the cache is effectively disabled in production and doubles cost
- **Evidence**
  - The cache is consulted only when `settings.USE_MOCK_DATA` (`data_store.py:100`), but `copy.deepcopy(data)` is still stored on every read (`:110`), adding about 115 ms at 25 MB for nothing.
  - `get_hospital`/`resolve_hospital` loads `hospitals.json` per request (`hospital_service.py:31-70,94-116`).
  - Doctors are always `use_cache=False` (`doctor_service.py:28`).
  - `is_token_revoked` re-reads `revoked_tokens.json` on every request whose token is not revoked, which is the common case (`security.py:64-73`).
  - The booking critical section loads the appointments file **three times**: policy (`scheduling.py:119`), capacity (`:87`), save (`data_store.py:174`).
  - `continuity_service.py:95` loads the file again.
  - `load_json` with a default **writes** the file on a read miss (`data_store.py:116-118`).
- **Fix**
  - Indexed point lookups in Postgres (`hospitals.slug`/`domain`, revocations by PK).
  - Keep a small in-process LRU only for immutable-ish tenant config, with pub/sub invalidation.
  - Never deep-copy into an unused cache.

### P2 — Medium

#### PERF-5 (P2): A single global booking lock limits throughput platform-wide
- **Evidence:** `_booking_lock` (`scheduling.py:65`) is used by book, create, assign, status, block create/delete/patch (`:349,573,594,642,680,743,755`).
- **Impact**
  - Critical section ≈ 3 × load + capacity + deepcopy + dump + fsync. That is about 0.1 s at 10k appointments and about 0.5–0.6 s at 50k (from the benchmark).
  - The ceiling is therefore about **2–10 bookings/s for the whole platform**, regardless of tenant count, and blocked workers stall.
- **Fix:** DB constraint plus a per-(tenant, doctor) advisory lock, or no lock at all with the EXCLUDE constraint.

#### PERF-6 (P2): Unbounded reads and in-memory pagination
- **Evidence**
  - Unbounded fetches: `fetch_patient_records` (`supabase_service.py:329`, all tenants), `fetch_appointments_from_supabase` (`:585`), `fetch_inventory_from_supabase` (`:653`).
  - In-memory pagination: invoices (`billing.py:50-57`), orders (`:180-187`), appointments (`scheduling.py:558`), inventory (`dispensary.py:68-79`).
  - Unpaginated: `/visit-summaries` (`clinical_records.py:377-405`), `/blocked-dates`, hospitals and doctors lists.
  - Offset pagination will itself degrade at depth.
- **Fix:** SQL `LIMIT` with keyset cursors (`(start_time, id) < ($t, $id)`), tenant predicates in SQL, a maximum page size, and an `X-Total-Count` only where it is cheap.

#### PERF-7 (P2): The in-process "LRU" cache is unbounded, not LRU, per-worker and stale
- **Evidence:** `_CACHE: dict` with a 3 s TTL (`data_store.py:28-30`). There is no eviction, so memory grows with every distinct path, including per-year holiday files. Stale reads feed the read-modify-write paths (DB-2).
- **Fix:** remove it, or replace it with `cachetools.TTLCache(maxsize=…)` for read-only config plus explicit invalidation; Redis for anything shared.

#### DB-16 (P2): Data-model weaknesses
- **No `patients` table.** Identity is spread across `patientId`, email and phone strings, `patient_name`, and guest ids (`scheduling.py:393`).
- **Clinical FKs use `ON DELETE SET NULL` to hospitals** (`002:65,81,89`). A hard-deleted tenant would orphan PHI with no owner. `hospital_service.delete_hospital(soft_delete=False)` pops the tenant from JSON without touching its data (`hospital_service.py:292-310`). Use `RESTRICT` plus soft delete.
- **`doctors.email` is globally UNIQUE** (`schema.sql:237`), while the code allows the same email across hospitals (`doctor_service.py:97-99`). The ETL would fail.
- **Mixed and inconsistent id types:**
  - TEXT vs UUID ids; `invoice.id` is an ms timestamp (`billing.py:70`), so invoices created in the same millisecond collide.
  - `appointments.id` is a UUIDv5 of the source id (`supabase_service.py:385-389`).
  - `consultation_invoices.appointment_id UUID` cannot reference JSON `apt-…` ids.
- **Denormalised appointment data.** `appointment_data JSONB` duplicates the column values (`supabase_service.py:392-407`), and nothing guarantees they stay consistent.
- **Missing constraints and triggers:**
  - No CHECK constraints for status, role or amount ≥ 0 on appointments, invoices, orders or `clinic_users.role`.
  - No currency column on invoices, although the code is multi-currency (`billing.py:88-123`).
  - No `updated_at` triggers.
  - `consultation_invoices.doctor_title` defaults to a hard-coded practitioner name (`schema.sql:121`).
- **Fix:** introduce `patients(id uuid, hospital_id, …)`, `UNIQUE(hospital_id, lower(email))` where applicable, enums or CHECKs, `amount_minor BIGINT` + `currency CHAR(3)`, `updated_at` triggers, and sequence- or UUID-based invoice numbers per tenant (`UNIQUE(hospital_id, invoice_number)`).

#### DB-17 (P2): Atomic write durability is incomplete; corrupt files fail closed for whole features
- **Evidence**
  - `save_json` fsyncs the temp file and calls `os.replace`, but never fsyncs the directory (`data_store.py:136-141`). A rename can be lost on power failure.
  - `_save_fallback` has the same gap and **swallows** write errors, only raising an alert (`supabase_service.py:129-151`).
  - A single corrupt JSON file raises `PersistenceError` for every request in that domain (`data_store.py:112-114`), and there is no backup or journal.
- **Fix:** this goes away with Postgres. As an interim measure, `os.fsync(dir_fd)` after replace and keep N rotated snapshots.

#### DB-18 (P2): No backups, PITR, restore testing or retention policy
- **Evidence**
  - The compose file uses `local` volumes `db_data` and `backend_data` with no backup sidecar, WAL archiving or snapshot schedule (`infra/docker-compose.yml:11-21`).
  - The README confirms that no backup or restore test was ever done (`db/README.md:100`).
  - No TTL jobs exist for `otp_verifications`, `auth_token_revocations` (kept indefinitely per README `:51-54`), the audit log, crash reports, recordings or the fallback files. Right-to-erasure is implemented only for audio (`audio_manager.py:206-232`).
- **Fix**
  - Managed Postgres with PITR (≥ 7–35 days) and quarterly restore drills; RPO ≤ 5 min and RTO ≤ 1 h documented.
  - Object-storage versioning and lifecycle rules.
  - A retention matrix (clinical records by jurisdiction, e.g. ≥ 3–7 years in India/US; audit ≥ 6 years; OTP 1 day; revocations until `exp`), implemented with `pg_cron` or a scheduled worker.

#### DB-19 (P2): The upload-hash dedupe is global and has a split-brain fallback
- **Evidence**
  - `uploaded_file_hashes.file_hash UNIQUE` across tenants (`schema.sql:13-23`), plus a redundant extra index on the same column (`:23`).
  - On any non-2xx, non-409 response, the code drops through to the local fallback and **inserts locally as unsynced** (`supabase_service.py:196-230`). Reconciliation is disabled in production (`main.py:251-252`).
- **Fix:** `UNIQUE(hospital_id, file_hash)`; fail closed (503) when the DB errors; drop the redundant index.

#### PERF-8 (P2): The admin alert SSE stream never terminates and its state is per worker
- **Evidence:** `while True: … await asyncio.sleep(3)` with no `request.is_disconnected()` check (`main.py:271-279`). The `last_count` logic stops emitting once the list holds 10 alerts, because `len(alerts)` stays at 10.
- **Impact:** leaked connections and tasks per tab, and alerts are missed.
- **Fix:** check for disconnect, back the stream with Redis pub/sub, and track an event cursor (last id).

### P3 — Low

#### PERF-9 (P3): Audio handling
- **Evidence**
  - No upload size limit (`audio_manager.py:167-174`).
  - The extension is taken from the client filename and `interaction_id` is used without `sanitize_safe_id` on write (`:161-162`); `sanitize_safe_id` is applied only on read and delete.
  - Integrity verification hashes the whole file synchronously (`:115-118`).
  - These routes currently return 503 (`clinical_records.py:291-328`), so this is latent.
- **Fix:** before re-enabling, sanitize ids on write, cap the size, stream to object storage, and offload hashing to a thread or worker.

#### PERF-10 (P3): Per-request middleware overhead
- **Evidence:** the legacy alias middleware scans every route for each `/api/` request (`main.py:315-318`). `AuditTraceMiddleware` (a `BaseHTTPMiddleware`, `audit.py:114-221`) re-verifies the JWT that route dependencies verify again.
- **Fix:** precompute a route-path set, and use pure ASGI middleware that stashes the claims once.

#### PERF-11 (P3): Readiness probe dependency
- **Evidence:** `/health/ready` calls PostgREST on every probe (`main.py:191-199`), which is fine. However, a Supabase outage then removes **all** pods from rotation, even for endpoints that only need configuration.
- **Fix:** accept this, or keep a cached health result for about 5 s.

#### DB-20 (P3): Seeds and README accuracy
- **Evidence**
  - The seed inserts a single-tenant legacy inventory and two users with the same credential hash (`db/seeds/001:5-22`).
  - The README claims orders are "Indexed on customer and order status" (`db/README.md:30`), but no such index exists in the schema.
- **Fix:** split dev and prod seeds, and correct the documentation.

---

## 5. Scalability estimates (current architecture)

Assumptions:
- About 630 B per appointment JSON (observed 10,073 B / 16).
- About 5 appointments per patient per year.
- Default `WEB_CONCURRENCY=2`, and 4 where stated.
- Single host, unless noted.

| Scenario | What happens |
|---|---|
| **1 hospital, ≤1k patients, ≤5k appts, 2 workers** | Works. Availability ≈ 0.1 s, bookings ≈ 30 ms in the critical section. Risks are correctness rather than speed (DB-2 lost updates, DB-5 leak). |
| **10 hospitals, 10k patients (~50k appts/yr ≈ 25 MB file), 4 workers, single host** | Booking critical section ≈ 0.5–0.6 s under the global lock, so about **2 bookings/s across all tenants**; queued requests block their worker's whole loop. Public availability ≈ **1.1 s CPU per call**, so 4 concurrent anonymous calls take the API down. `GET /appointments` in connected mode does 50k full-file rewrites: effectively infinite. Every request also reads `hospitals.json` and `revoked_tokens.json`. The audit log keeps about 2.5 days. OTP login fails about 75% of the time with 4 workers (DB-14). Memory: each worker holds deep copies (≈ 2 × 25 MB × files) and parsed objects (≈ 5–10× JSON size), so 0.5–1 GB RSS per worker is plausible. |
| **2+ containers or replicas** | JSON state diverges per pod. `flock` gives no mutual exclusion, so **double-booking is possible**. Revocations and OTPs fail across pods. Not viable. |
| **100k+ appointments** | Every appointment-touching request costs ≥ 0.5 s of pure parsing; fsync of 50 MB per booking; disk wear. Not viable. |
| **Target (Postgres + indexes + Redis)** | Point reads < 5 ms; availability is one indexed range scan (< 20 ms at millions of rows with `(hospital_id, doctor_id, start_time)`); bookings are limited only by per-doctor contention. Hundreds of bookings/s on a modest instance; horizontal API scaling. |

---

## 6. Prioritized migration plan to production persistence

### Phase 0 — Stop the bleeding (≈ 1 week; no architecture change)
1. Fix **DB-5**: return only the saved visit. Add a regression test.
2. Make `backend/data/` git-ignored. Run `git rm --cached` on the tracked files. Rotate seeded credentials. Remove automatic seeding of privileged accounts outside an explicit dev flag (**DB-11**).
3. Hold one exclusive lock across load→mutate→save in every `data_store`/`hospital_service`/`doctor_service`/`security.revoke_token` mutator. Bypass the cache in every mutator. Delete the mirror loop in `GET /appointments` (**DB-2, PERF-1**).
4. Pin `WEB_CONCURRENCY=1` and replicas=1 until Phase 2, and document why (**DB-3, DB-14**).
5. Rate-limit `/scheduling/availability` and `/telemetry/report`. Cap the crash log size (**PERF-3, DB-12**).
6. Encode PostgREST filters through `params=` (**DB-13**).

### Phase 1 — Schema foundation (≈ 2–3 weeks)
1. Adopt a migration tool with a version ledger. Squash 001–008 into a baseline that matches migrations 002 and 004, then regenerate `schema.sql` from it. Add the CI job (up → diff → down → up) (**DB-7**).
2. New migration "tenancy hardening":
   - Add `hospital_id NOT NULL` + FK `RESTRICT` to `patient_records`, `consultation_invoices`, `orders`, `doctor_blocked_dates` (and drop global `UNIQUE(date)`, adding `doctor_id`, `all_day`, `start/end`), `uploaded_file_hashes`, and `appointments` (make it NOT NULL and add the FK).
   - Add a `patients` table and `patient_id` FKs.
   - Composite FKs `(hospital_id, doctor_id) → doctors(hospital_id, id)`.
3. Constraints:
   - `btree_gist` EXCLUDE on appointments.
   - Status CHECK or enum.
   - `end > start`.
   - Money as `amount_minor BIGINT` + `currency CHAR(3)`.
   - `UNIQUE(hospital_id, invoice_number)`.
   - `UNIQUE(lower(email))` on `clinic_users`.
   - Change `doctors.email` uniqueness to `(hospital_id, lower(email))`.
4. Indexes:
   - `appointments(hospital_id, start_time)`
   - `appointments(hospital_id, doctor_id, start_time)`
   - `appointments(hospital_id, patient_id, start_time DESC)`
   - `invoices(hospital_id, created_at DESC)`
   - `invoices(hospital_id, patient_id)`
   - `visits(hospital_id, patient_id, visit_date DESC)`
   - `blocked(hospital_id, date)`
   - `hospitals(lower(domain))` unique
   - a GIN index on `hospitals.subdomains`
   - Drop the redundant `idx_*_email`/`idx_*_hash` indexes that duplicate UNIQUE constraints.
5. Security:
   - Create an `app_rw` role without BYPASSRLS.
   - Use RLS `USING (hospital_id = current_setting('app.hospital_id', true))` on every tenant table, plus a separate super-admin role path.
   - `security_invoker` on views.
   - `service_role` for migrations only.
   - Write RLS negative tests with pgTAP (**DB-4**).
6. Add `outbox`, `audit_events` (monthly partitions, INSERT-only) and `tenant_integrations` (secret references) (**DB-9, DB-12, DB-15**).

### Phase 2 — Repository layer and cutover (≈ 3–4 weeks)
1. Introduce an async DB layer: asyncpg or SQLAlchemy 2.0 async, through PgBouncer in transaction mode. Pool sizing per worker is about `min(10, max_db_conns / (workers × replicas))`. Set `statement_timeout` (for example 5 s) and `idle_in_transaction_session_timeout`. Each request runs in one transaction with `SET LOCAL app.hospital_id` taken from the verified JWT, never from a header.
   - Replacing PostgREST-over-HTTP for internal access removes about 1 network hop and the service-role exposure. If PostgREST is kept, sign per-request JWTs with a tenant claim instead of using the service key.
2. Port the domains in risk order:
   1. Hospitals and doctors (read-mostly; add a TTL cache with invalidation).
   2. **Appointments, blocked dates and availability** (constraint-backed booking; 409 on `23P01`/`23505`; outbox for Calendar, email and WhatsApp).
   3. Invoices and orders.
   4. Visits and patient records.
   5. Inventory (atomic `stock_qty = stock_qty + $n`, `CHECK ≥ 0`).
   6. Feedback (already done).
   7. Accounts, invites and revocations (already in tables for connected mode; delete the JSON paths).
3. Write a real ETL to replace `migrate_json_to_db.py`. Per entity: transform ids (keep `source_id`), assign tenants (fail on unknown), `INSERT … ON CONFLICT (source_id) DO NOTHING`, report counts and checksums, support `--dry-run`, and make it re-runnable. Freeze writes, run it, verify, then flip a feature flag per domain.
4. Delete `data_store.py` JSON writers, `supabase_fallback/`, `reconcile_offline_data`, `_CACHE` and all `USE_MOCK_DATA` persistence branches. Replace mock mode with a seeded local Postgres (Testcontainers in tests).
5. Remove the 503 guards (**DB-6**) as each domain lands, with cross-tenant integration tests for every endpoint.

### Phase 3 — Shared state, files and async hygiene (≈ 1–2 weeks, can run in parallel)
1. Redis for rate limiting (`RATE_LIMIT_STORAGE_URI` already exists), OTPs and attempts, the revocation cache, availability cache, and alerts pub/sub (**DB-14, PERF-8**).
2. Object storage for audio and images: SSE-KMS, `tenant/{hospital_id}/…` keys, presigned upload and download, size caps, lifecycle rules. Store metadata and hashes in Postgres (**DB-10, PERF-9**).
3. Remove blocking calls from the event loop: `asyncio.to_thread` for the Google SDK, async httpx for Google token verification, the shared `http_pool` everywhere, and retries with backoff for idempotent calls (**PERF-2, DB-13**).
4. Logging: JSON to stdout, a central sink, WORM retention for audit; remove `RotatingFileHandler` and the JSONL files (**DB-12**).

### Phase 4 — Operability (≈ 1–2 weeks)
1. Managed Postgres (or Patroni) with PITR. Documented RPO/RTO. Automated **restore drills**. Encrypted backups (**DB-18**).
2. Retention jobs (`pg_cron`): OTP, expired revocations, outbox cleanup, audit partition archival, plus clinical retention per jurisdiction. Erasure workflows across all PHI tables and objects.
3. Column encryption for high-sensitivity clinical fields, with KMS key rotation (**DB-10**).
4. Observability: `pg_stat_statements`, slow-query log, pool metrics, p95/p99 per route, and SLO alerts.
5. Load test (k6 or Locust): 10 tenants, 50k appointments, 200 concurrent users, booking storms on a single doctor slot (expect exactly 1 success and N-1 conflicts with 409), and availability p95 < 100 ms.

### Exit criteria for "production persistence"
- No business entity reads or writes local files. API replicas are stateless (`replicas ≥ 2` passes the double-booking storm test).
- Every tenant table has `hospital_id NOT NULL`, an FK and an RLS policy, and pgTAP cross-tenant negative tests pass.
- Migrations are reproducible from empty, tracked, and reversible. `schema.sql` is generated.
- PITR is enabled and a restore has been verified. Retention and erasure jobs are live.
- PHI is encrypted at rest for files, objects and backups, plus column-level for designated fields.
- Measured p95 for availability, booking and list endpoints meets the SLO at 10× expected data volume.
