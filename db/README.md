# Database Architecture & Schema Management

This directory contains the PostgreSQL schema, migrations, and seed data for the Homo_project prototype. It describes intended database structures; it does not prove that every API uses PostgreSQL, that migrations have been applied in a deployed environment, or that database policies enforce application authorization.

---

## Directory Organization

```
db/
├── schema.sql                 # Consolidated local schema definition
├── migrations/                # Ordered incremental migrations (001–006)
├── seeds/                     # Baseline fixture datasets
│   └── 001_seed_initial_data.sql # Synthetic/demo fixtures; inspect before use
└── README.md                  # This documentation
```

---

## Schema Overview

| Table / View | Description | Key Indexes / Constraints |
| :--- | :--- | :--- |
| `public.patient_records` | Clinical EHR consultations & repertory analysis | `idx_patient_records_homeopathic_analysis_gin` (GIN index on JSONB) |
| `public.appointments` | Atomic scheduling and calendar reservations | `idx_appointments_slot_unique` (prevents double-booking at DB level) |
| `public.doctor_blocked_dates` | Doctor leave and clinic holiday schedules | See current schema and migration definitions |
| `public.consultation_invoices` | Patient billing, UPI transaction tracking, receipts | Indexed on `patient_id` and `status` |
| `public.inventory` | Remedy catalogue stock levels and reorders | Primary key `id`, tracked `stock_qty` and `reorder_qty` |
| `public.orders` | Medicine dispensary dispatch and courier tracking | Indexed on customer and order status |
| `public.clinic_users` | User credentials, salted password hashes, and roles | Unique constraint on `email` |
| `public.otp_verifications` | Time-expiring OTP authentication tokens | Composite index on `(email, otp_code, expires_at)` |
| `public.uploaded_file_hashes` | Anti-spam deduplication for patient attachments | Unique SHA-256 `file_hash` |
| `public.mobile_patient_view` | Read view that omits selected local path fields | Not a substitute for authorization or a compliance certification |
| `public.hospitals` | Tenant identity, contact, branding, feature, hours, and legal configuration | Unique tenant ID and slug |
| `public.doctors` | Practitioner profiles owned by a hospital | `hospital_id` foreign key and tenant index |
| `public.tenant_roles` | Hospital-scoped role names and permission identifiers | Unique `(hospital_id, role_key)` |
| `public.tenant_memberships` | User-to-hospital membership and role assignment | Unique `(user_id, hospital_id)`; role must belong to same hospital |
| `public.tenant_invitations` | Expiring/revocable invitation records with hashed tokens | Role and hospital foreign keys; pending-invitation index |
| `public.patient_feedback` | Private, tenant-scoped patient feedback | Tenant/patient and tenant/submission indexes |

`tenant_roles`, `tenant_memberships`, and `tenant_invitations` are introduced by migration `006_tenant_team_rbac.sql`; the consolidated schema also defines them. The backend team service seeds system role templates and supports role/member/invitation operations. It does not follow that every business route enforces the stored permission list.

---

## High-Concurrency & Security Guardrails

1. **Database Booking Constraint (schema capability; runtime use unverified)**:
   ```sql
   CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_slot_unique
   ON public.appointments (hospital_id, doctor_id, start_time)
   WHERE doctor_id IS NOT NULL AND status NOT IN ('cancelled', 'no-show');
   ```
   The constraint applies only when this schema is installed and the application writes to this database. It is not a measured 100-user capacity guarantee.

2. **JSONB GIN Indexing**: The schema defines a GIN index for `patient_records.homeopathic_analysis`; query performance has not been benchmarked here.

3. **Authorization and RLS**: RLS is enabled on multiple tables, but it is not proof of tenant isolation. The consolidated schema contains policies using unconditional `USING (true)` / `WITH CHECK (true)`; it also revokes ordinary roles from selected/all tables and grants `service_role` broad access. Review the final applied policies, grants, PostgREST exposure, and the exact database role used by the backend. Protected operations must still enforce tenant membership and resource ownership in server code.

4. **Tenant memberships**: The schema allows one row per `(user_id, hospital_id)`, so a user may have several hospital memberships. Connected login can select one hospital context for a session. Existing-account linking, membership revocation effects across every domain, and comprehensive cross-tenant resource tests remain incomplete or unverified.

---

## How to Apply Migrations Locally

### Option 1: Via Docker Compose (Automated)
When starting a fresh local Docker stack, inspect `infra/docker-compose.yml` and the migration/init setup first. Do not assume every file in `db/migrations/` is automatically applied: initialization behavior depends on the configured mount and database state.
```bash
docker compose -f infra/docker-compose.yml up -d db
```
The configured Compose mount controls which initialization files run on a fresh database volume. It does not automatically apply every file in `db/migrations/`, and initialization scripts are not rerun for an existing volume. Verify the exact mount and migration state before relying on database contents.

### Option 2: Direct PostgreSQL Connection
```bash
psql -h localhost -p 5432 -U postgres -d postgres -f db/schema.sql
psql -h localhost -p 5432 -U postgres -d postgres -f db/seeds/001_seed_initial_data.sql
```

For an existing database, apply migrations in order and record which versions have been applied. Do not rerun destructive or non-idempotent migration SQL without reviewing it.

### Option 3: Supabase Cloud Migration
```bash
# Review and apply migrations using the deployment's approved Supabase workflow.
```

No production database migration, RLS negative test, backup/restore test, or cross-tenant database test was run as part of the 2026-11-27 documentation update.

