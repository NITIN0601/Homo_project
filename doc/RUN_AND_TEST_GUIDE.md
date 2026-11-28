# Run & Test Guide: Running Frontend & Backend Separately or Together
**Platform:** Enterprise Multi-Hospital Healthcare & EHR Platform (Homo_project)

This guide provides exact commands to run, debug, and test both frontend and backend layers independently or concurrently.

For request parameters, JSON/multipart examples, authentication headers, expected errors, and the current wiring audit, see the [FastAPI REST API testing guide](API_TESTING_GUIDE.md).

---

## 1. Environment & Port Allocations

| Service | Default Port | Description |
| :--- | :--- | :--- |
| **Backend (FastAPI)** | `http://127.0.0.1:8000` | Python REST API gateway, domain microservices, & audit middleware |
| **Frontend (Multi-Tenant SPA)** | `http://localhost:5173` | Vite development server serving Super Admin, Doctor, & Patient portals |
| **Database (Supabase / Postgres)** | `http://127.0.0.1:54321` | Local Docker Compose PostgREST / PostgreSQL instance |

---

## 2. Running Backend and Frontend Separately

### Option A: Running the Backend (FastAPI) Independently

1. **Activate Python Virtual Environment**:
   ```bash
   source backend/venv/bin/activate
   ```

2. **Start the Uvicorn Server**:
   ```bash
   uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
   ```

3. **Verify Health, Readiness & Interactive API Docs**:
   - Readiness probe: `curl http://127.0.0.1:8000/api/v1/health/ready`
   - Health check: `curl http://127.0.0.1:8000/api/v1/health`
   - Interactive Swagger documentation: `http://127.0.0.1:8000/docs`
   - OpenAPI schema JSON: `http://127.0.0.1:8000/openapi.json`

---

### Option B: Running the Frontend (Vite) Independently

1. **Install Dependencies** (if first time):
   ```bash
   cd frontend
   npm install
   ```

2. **Start Vite Dev Server**:
   ```bash
   npm run dev
   ```
   - Opens on `http://localhost:5173`.
   - The Vite dev server automatically proxies `/api` and `/api/v1` traffic to `http://127.0.0.1:8000` when the backend is online.
   - If the backend is not running and `VITE_USE_MOCK_DATA="true"`, the frontend smoothly operates in standalone demo mode with mock fixtures.

---

## 3. Running Frontend and Backend Together

Run both in separate terminal windows, or launch them together using Docker Compose:

### Option A: Two Terminals
```bash
# Terminal 1: Backend
backend/venv/bin/python -m uvicorn main:app --app-dir backend --port 8000 --reload

# Terminal 2: Frontend
cd frontend && npm run dev
```

### Option B: One-Command Docker Compose
```bash
docker compose -f infra/docker-compose.yml up --build -d
```

---

## 4. Multi-Hospital Tenant Evaluation

### Connected API demo

Use `VITE_USE_MOCK_DATA=false` for the frontend and `USE_MOCK_DATA=true` only on an isolated backend with synthetic data. This exercises normal API authentication and partner resolution rather than frontend quick-login fixtures.

#### Testing login reference

| Portal / partner | Canonical partner ID | Login email | Demo password |
| --- | --- | --- | --- |
| Platform controller (super admin) | Platform-wide | `superadmin@example.com` | `Admin@12345` |
| The Demo Hospital (Apollo) - admin | `demo-hospital` | `admin.apollo@example.test` | `Admin@1234` |
| The Demo Hospital (Apollo) - patient | `demo-hospital` | `patient.apollo@example.test` | `Patient@1234` |
| The Demo Clinic (Agastya) - admin | `demo-clinic` | `admin.agastya@example.test` | `Admin@1234` |
| The Demo Clinic (Agastya) - patient | `demo-clinic` | `patient.agastya@example.test` | `Patient@1234` |

These are published, non-secret testing credentials for the isolated synthetic demo only, not production defaults. These accounts must be provisioned; the application does not automatically create them or assign default passwords. Demo display names do not change canonical IDs. Never reuse these identities or shared test passwords in production.

1. Open `http://127.0.0.1:5173/super-admin` and sign in with the controller account provisioned for the isolated backend.
2. Enroll each partner through the controller/API; an enrolled hospital and lead-doctor profile do **not** by themselves create an admin login.
3. For the isolated mock demo, provision the documented demo accounts using the local-only invitation flow. Do not treat those JSON-backed demo identities as production users.
4. For a PostgreSQL-backed partner smoke test, call `GET /api/v1/team/roles` with the partner Admin token, then invite a member with the returned `role_id` through authenticated `POST /api/v1/auth/invite`. Supply the exact `hospital_id`, a valid email, and `send_email=true`; production invitation delivery is required for email verification. Do not use demo credentials or store invitation links in source control.
5. Follow the emailed link, choose a password of at least eight characters, add the displayed TOTP key to Microsoft Authenticator (or another compatible app), then submit the current 6-digit code to `POST /api/v1/auth/mfa/verify` using the returned `mfa_setup_token` as its Bearer token. Normal password login likewise returns an MFA challenge that must be verified before an authenticated session is issued.
6. This smoke test covers tenant invitations and authentication only; it does not certify role-specific clinical access, production account bootstrap/migration, or clinical-data isolation.
7. Sign out between accounts, or use separate browser profiles. Open `http://127.0.0.1:5173/admin` for admin login and `http://127.0.0.1:5173/` for patient login.
8. The shared [assigned-partner gate](../frontend/src/app/AssignedPartnerGate.tsx) loads the authenticated admin/patient's `hospital_id` from the API, registers its configuration, and selects that partner before mounting the portal. Missing assignments, unavailable/mismatched configuration, and inactive partners display an error with sign-out instead of a generic hospital.

Controller patient/doctor previews remain separate from patient/admin authentication. They are previews, not proof that the corresponding account exists or that clinical-data isolation has been verified. The account model currently has a single `hospital_id`; multi-partner patient membership is not implemented.

**Verification snapshot (2026-11-25):** All four isolated demo accounts were activated through API invitations and verified using both API login and the browser sign-in form. Both admins reached their named doctor consoles; both patients reached their assigned partner home pages and were denied the admin route. Cross-partner admin invitations and patient administrative login returned 403. Authenticated visit-summary reads returned 200, but legacy background polling still returns 401 and event streaming 404. No clinical records were created for these checks; clinical-data isolation and full synchronization are not certified. The demo accounts persist in the isolated backend's JSON store, not production PostgreSQL.

### Multiple doctors and calendar blocking

Clinic staff manage the active physician roster and select a doctor when booking an appointment. Guests may choose a doctor or reserve a slot for reception assignment. Reception assigns an available physician; treating-doctor continuity begins after a consultation, not merely confirmation.

In **Admin → Calendar**, choose the doctor under **Calendar to block**. Block a full day, date range, selected slots, or a time window. Only that physician becomes unavailable; colleagues remain bookable. Choose **Entire hospital / clinic** explicitly for a facility-wide holiday. Unblock and notice editing persist through authenticated, partner-scoped APIs. The inline and popup forms reuse one shared form.

Existing appointments and pending reservations are protected: conflicting blocks return an error instead of silently cancelling bookings. Staff must first reassign, reschedule, or cancel the affected appointments.

This is clinic-staff calendar management, not independent physician-only account access or automatic external Google Calendar leave synchronization. The synthetic backend persists blocks in JSON; production PostgreSQL persistence and distributed capacity locking remain unverified. See the [calendar API contracts](API_TESTING_GUIDE.md#doctor-specific-calendar-blocking).

### Standalone frontend previews

With `VITE_USE_MOCK_DATA=true`, built-in Apollo/Agastya fixtures and quick demo sign-in are available without a backend. These are not enrolled connected-mode partners or production accounts. Without a selected connected-mode partner, the public entry page is a neutral platform landing.

---

## 5. Testing & Quality Verification Suites

### 1. Run Backend Tests
Uses the configured Python environment to run the root and backend unit tests:
```bash
npm run test:backend
```

### 2. Run the Frontend Unit and Component Tests
```bash
npm run test:frontend
```

Live backend smoke tests are excluded from the default frontend suite. Start the backend, then opt in:
```bash
RUN_BACKEND_INTEGRATION=true npm --prefix frontend test -- src/test/DashboardE2EIntegration.test.tsx -t "Live Backend API Wiring Verification"
```
The smoke-test base URL defaults to `http://127.0.0.1:8000/api/v1`; override it with `LIVE_BACKEND_BASE_URL` when needed.

### 3. Run TypeScript Compilation & Architecture Boundary Checker
```bash
npm --prefix frontend run typecheck
npm --prefix frontend run check:arch
```

---

*Cross-reference: [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`WIRING_AND_DATA_FLOW.md`](./WIRING_AND_DATA_FLOW.md) · [`DEVELOPER_CHEATSHEET.md`](./DEVELOPER_CHEATSHEET.md)*
