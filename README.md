
# [Homo_project](https://github.com/NITIN0601/Homo_project) — Multi-Tenant EHR Prototype

[![GitHub Repository](https://img.shields.io/badge/GitHub-Homo__project-blue?logo=github)](https://github.com/NITIN0601/Homo_project)
[![Maintainer](https://img.shields.io/badge/Maintainer-NITIN0601-green?logo=github)](https://github.com/NITIN0601)
[![Python](https://img.shields.io/badge/Python-see%20requirements-blue?logo=python)](https://www.python.org/)
[![Node Version](https://img.shields.io/badge/Node-%3E%3D20-green?logo=node.js)](https://nodejs.org/)
[![Status](https://img.shields.io/badge/Status-Development%20Only-orange)]()
[![License](https://img.shields.io/badge/License-MIT-purple)]()

An in-development multi-hospital Electronic Health Records (EHR) and clinical platform. Maintained by [NITIN0601](https://github.com/NITIN0601) under the [Homo_project](https://github.com/NITIN0601/Homo_project) repository.

> [!WARNING]
> **Not production-ready. Do not use real patient data.** Tenant isolation, clinical authorization, role-specific staff access, verified identity, and reliable persistence are incomplete. Several real-data actions are deliberately disabled. See the production limitations below; feature descriptions describe intended or demo behavior, not verified production capabilities.

> [!IMPORTANT]
> **Verification snapshot (2026-11-29):** Frontend build/type-check passed; frontend tests passed (54 files, 257 tests; 3 skipped); architecture-boundary and targeted lint checks passed. Backend tests could not be validated in this environment: the available Python 3.12 interpreter lacks backend dependencies, while the Python 3.9 test runner cannot parse the project's newer type syntax. `npm audit --omit=dev` reported three high-severity advisories, including `xlsx` with no fix available. No live full-stack or production integration flow was verified. See [Run & Test Guide](doc/RUN_AND_TEST_GUIDE.md) and [API Testing Guide](doc/API_TESTING_GUIDE.md) for exact evidence and limitations.

### Free Vercel demo (synthetic data only)

The repository can be imported from GitHub into Vercel with the repository root as the project root. Create one Vercel project per partner from the same GitHub repository and set the project-specific `VITE_TENANT_ID`; for the current demo, use a built-in synthetic tenant (`default`, `agastya`, or `apollo`). [`vercel.json`](vercel.json) builds the static frontend in explicit demo mode and rewrites deep links to the SPA entry point. The demo uses browser-side synthetic data and a reserved `.invalid` API URL; it does not deploy the FastAPI backend or PostgreSQL.

The free Vercel URL is suitable for evaluation only. Do not enter real patient information, credentials, or payment details. GitHub hosts the source and can trigger Vercel builds; it is not the application backend or database. Real-data hosting, tenant-isolated storage, subscription billing, partner-instance provisioning, and backups require separate production infrastructure and validation.

Backend deployment settings are supplied via the environment (see `.env.example`); production must explicitly configure its bootstrap admin allowlist, watermark secret, HTTPS CORS origins, and shared Redis rate-limit storage. Hospital and doctor settings are intended to come from the tenant registry, but migration from local JSON to PostgreSQL is not complete.

### Frontend updates and deployment

Each frontend build generates a unique ID in the application and `version.json`. Open tabs check that file when active, on reconnect and approximately every five minutes; a changed ID displays an update notice. Refresh requires confirmation warning about unsaved changes, uploads and recordings. This does not detect or save every draft. Failed lazy-loaded chunks are reported without an automatic reload; the affected section can still fail, and its unsaved state may already be lost.

Production hosting is not selected. Before release, build once and promote the same artifact to every replica; publish its hashed assets first, retain assets from supported older releases, then switch `index.html` and `version.json` together. Keep APIs compatible with supported old tabs and define retention, rollback and urgent-security-update policies. The current container image replaces its asset directory and does **not** implement cross-release asset retention.

The optional Nginx configuration specifies revalidation for HTML and unversioned static assets, `no-store` for `version.json` and missing hashed assets, and long-lived caching for hashed `/assets/` files. Its runtime behavior and the eventual host/CDN headers have not been verified. Vercel remains demo-only. Verify direct routes, headers, multi-replica rollout and rollback on the selected platform; draft recovery and long-lived-session behavior remain open.

Public holiday calendars default to the facility's address country, using verified Google feed mappings for India, the US, UK, Australia, Canada, Germany, France and Singapore. Google feed IDs differ from country names and codes (for example, `US` maps to `usa`). A super admin can set the language and optionally override the feed during onboarding or editing; verify custom combinations with Google. An override remains in effect when the address changes; clear it to use the address again. Unsupported countries remain unconfigured until a super admin selects a feed. Feed failures are reported rather than replaced with another country's holidays. Demo data is explicitly labeled and limited to the Indian 2026 calendar.

Holiday disk caches expire after 24 hours; a failed refresh is reported instead of serving expired data. Workers must share the same persistent cache directory to see each other's updates. Browser caches are also valid for up to 24 hours, so a sync in another browser may not be visible immediately.

The frontend defaults to the same-origin `/api/v1` proxy; set `VITE_BACKEND_URL` at build time when the API is hosted elsewhere. Appointment updates currently use polling, not a real-time event stream. No inbound provider webhooks are configured.

Facility currencies are suggested from the partner's country using offline CLDR data. A super-admin can select an explicit override; unknown or multi-currency countries require one. Existing partners without override provenance retain their current currency when edited. Currency changes do not convert amounts. Invoices with a recorded currency retain it; legacy invoices without one currently fall back to the facility currency and require migration before changing that currency.

In the demo, a patient can optionally select a country during registration. When available, it is only a currency suggestion; timezone does not determine country. If the super-admin enables invoice currency overrides, the backend supports delegation to appropriately permissioned staff, but the staff billing UI is not yet available. A different invoice currency requires a newly entered amount and explicit confirmation: there is no exchange-rate conversion. Amounts must use the selected currency's CLDR decimal precision; mixed-currency totals are not added together. Real mode uses `/api/v1/currency-options`. The standalone demo uses a generated snapshot of the same Babel catalog; regenerate it after a Babel/CLDR update or currency transition and before deployment:

```sh
python scripts/generate_currency_catalog.py
```

Install the pinned backend requirements before regenerating. A backend test checks that the snapshot matches the current Babel data. Registration and invoice/payment operations remain disabled in production until their verification and tenant-scoped durable storage requirements are met. Patient-country availability in a production patient directory and end-to-end payment settlement are not yet implemented. Pharmacy prices and checkout are still INR-specific and must not be interpreted as converted prices.

To refresh every distinct active hospital feed for a year, run from the project root:

```sh
python scripts/sync_google_holidays.py --all-hospitals --year 2027
```

The script reads `backend/data/hospitals.json`, writes separate feed/year files under `backend/data/`, and exits nonzero if a feed fails or an active hospital is unconfigured. It must be scheduled externally; no annual scheduler is installed by this project. A single feed can instead be refreshed with `--country usa --language en --year 2027`. `GOOGLE_APPOINTMENTS_CALENDAR_ID` remains separate from public holiday feeds.

The FastAPI backend records request metadata and incident references in local audit and crash logs. Frontend API request IDs can be correlated with backend audit trace IDs; this is not yet a centralized or production-grade logging system. Existing logs and copied diagnostics may contain sensitive information, so do not share them without an approved review and redaction process.

> [!TIP]
> **Synthetic Evaluation**: See **[EVALUATION_GUIDE.md](EVALUATION_GUIDE.md)** for local setup and a synthetic-data walkthrough. It does not validate production tenant isolation or live provider synchronization.

---

## 🏛 Application Architecture

```
                                  ┌────────────────────────┐
                                  │   Clients / Web View   │
                                  │ (Desktop, Tablet, iOS) │
                                  └───────────┬────────────┘
                                              │ 1. Loads SPA Assets (HTML/JS/CSS)
                                              ▼
                                  ┌────────────────────────┐
                                  │    Frontend Service    │
                                  │ (Port 5173 / Port 80)  │
                                  │  React 19 + TypeScript │
                                  └───────────┬────────────┘
                                              │ 2. API requests (routes depend on setup)
                                              ▼
                                  ┌────────────────────────┐
                                  │ Reverse Proxy / Vite   │
                                  │ routes depend on setup │
                                  └───────────┬────────────┘
                                              │
                                              ▼
                                  ┌────────────────────────┐
                                  │ FastAPI application    │
                                  │ one modular monolith   │
                                  └──────┬───────────┬─────┘
                                         │           │ optional/configured
                              ┌──────────▼────┐  ┌───▼─────────────┐
                              │ JSON/demo or  │  │ External service│
                              │ PostgREST/DB  │  │ integrations    │
                              └──────┬────────┘  └─────────────────┘
                                     │
                                     ▼
                            ┌──────────────────────┐
                            │ PostgreSQL (optional)│
                            └──────────────────────┘
```

### Modular Monolith and Frontend Domains

1. **Frontend Service (`frontend/`)**:
   - Modern Single-Page Application (SPA) powered by React 19, TypeScript, Vite, and Tailwind CSS v4.
   - Organized into application, core, domain, and shared layers (not the conventional `pages/features/entities` FSD layout):
     - `src/app/`: Application composition, AppRouter with code-splitting, root store (`AppContext`), practice admin shell, and layout chrome.
     - `src/core/`: Multi-tenant configuration, timezone engine, HTTP client, session security, telemetry, and shared contracts.
     - `src/domains/`: 7 decoupled business domains (`billing-finance`, `clinical-ehr`, `dispensary-pharmacy`, `iam-auth`, `patient-engagement`, `scheduling`, `tenant-governance`).
     - `src/shared/`: Design system UI primitives (`Button`, `Modal`, `Toast`, `Badge`, `Card`, etc.) and formatting utilities.
     - `src/mocks/`: Canonical mock datasets for offline development and testing.
   - Tenant branding, role-specific views, and browser-side state are present; these do not by themselves guarantee tenant isolation or secure offline persistence.

2. **Backend API Service (`backend/`)**:
   - FastAPI modular monolith, composed from domain routers in one application process.
   - Domains include scheduling, authentication/team, clinical records, billing, dispensary, communications, tenant governance, feedback, reviews, and telemetry.
   - JSON storage and process-local state remain; production persistence and safe horizontal scaling are not established.

3. **Database Service (`db/`)**:
   - PostgreSQL/Supabase schema, migrations, and seed files are present.
   - Their presence is not proof that every route uses PostgreSQL, that policies enforce authorization, or that production migrations have been applied.

4. **Gateway & Infrastructure (`infra/`)**:
   - Docker Compose, Kong, and Nginx configuration are present. Verify actual route exposure and deployment behavior before relying on them.

---

## ✨ Features Overview

The SPA contains patient, clinic-admin, and platform-admin views. They share one frontend application and one FastAPI modular monolith; view separation is not an authorization guarantee.

### 🏥 1. Patient & Customer Portal (UI and demo capability; production use restricted)
- **Booking policies**: Configure both terms and privacy text for each facility during onboarding or in its profile. Guests must accept both for each booking. Signed-in patients accept them on their first booking, and their previous acceptance is selected automatically for later bookings with the same facility and policy version; changed policies require acceptance again. The server records the accepted text, version and time with the appointment. Staff-created bookings are unchanged. Acceptance does not prove reading or understanding; have a legal adviser review each facility's policies. Appointment and acceptance storage share the platform's existing non-production persistence limitations.
- **Consultation booking**: Calendar, availability, and booking UI are present. Durable connected-mode writes, distributed conflict prevention, and calendar-provider synchronization are not verified.
- **Personal Health Record (PHR) / My Summary**: Patient summary UI and API routes exist; production clinical access and data isolation are not certified.
- **Prescription & Remedy Viewer**: Clear display of prescribed homeopathic remedies, potencies (30C, 200C, 1M, 6X), dosage forms (globules, drops, tissue salts), frequency, and dietary guidelines.
- **Online medicine dispensary & cart**: Catalogue, cart, and checkout screens are present; live inventory, durable order fulfillment, and courier integrations are not verified.
- **Billing & Invoice Management**: Invoice and UTR workflows exist; verified online payment processing is disabled. A payment API contract mismatch is documented.
- **Follow-Up & Feedback Management**: Post-consultation recovery status reporting, automated follow-up due date alerts, and patient satisfaction feedback.
- **Google Reviews**: An optional guest and patient section requests a tenant's public Google Maps rating, count, and up to five reviews on demand, with a carousel and rating filter for the returned reviews. These are separate from private portal feedback.
- **AI Health Assistant**: Chat widget and sample responses are present; do not treat output as clinical advice or a verified provider integration.
- **Mobile Worker Mode**: A route/UI exists; authenticated clinical API access and production data handling are not verified.

Google Reviews setup: enable Places API (New) and billing in Google Cloud, restrict a server-side API key, and set `GOOGLE_PLACES_API_KEY` in the backend environment (or root environment for Docker Compose). Enable Google Reviews for the tenant and enter its correct Google Place ID during onboarding or customization. The review link is optional and is not used to retrieve reviews. The section fetches fresh data when opened and does not cache or store Places content. Demo mode displays clearly labeled fictional examples instead of live reviews. Places returns at most five relevance-selected reviews; it does not provide daily counts or all reviews. Review [Google's Places policies](https://developers.google.com/maps/documentation/places/web-service/policies), attribution requirements, and applicable billing before deployment.

### 🩺 2. Doctor & Clinical Administration Console (UI and demo capability; production use restricted)
- **Multi-Tenant Medical Center Switching**: Instant toggle between hospital tenants (e.g., *Agastya Classical Homeopathy* vs *Apollo TeleHealth*) with dynamic theme and roster adaptation.
- **AI Voice Repertorization & Clinical Scribe**: UI and routes exist, but real-data AI classification, audio, and transcription operations are restricted pending clinical validation.
- **Comprehensive Patient Records Browser**: Full clinical history search with JSONB repertorization queries, thermal states, cravings/aversions, modalities, and mental/emotional symptoms.
- **Prescription Scanner & Media Capture**: UI and route contracts exist; production upload is disabled or restricted. Do not upload real clinical media.
- **Appointments & Leave Management**: Daily/weekly calendar scheduling, appointment status updates (confirmed, completed, cancelled), and doctor leave/out-of-office blocking with reason templates.
- **Dispensary & Inventory Control**: Real-time stock tracking, automated reorder thresholds, low-inventory alerts, one-click restock, batch order consolidation, and purchase orders.
- **Logistics & Dispatch Operations**: Order fulfillment dashboard, courier partner tracking (BlueDart, etc.), tracking ID assignment, and delivery lifecycle management.
- **Billing Ledger & UTR Reconciliation**: Financial invoice ledger, admin UTR payment verification modal, manual status overrides, and Excel/CSV export capabilities.
- **White-Label Customization Panel**: Granular admin toggles for portal features (e-Commerce, billing, PHR visibility, chatbot, profile editing) with passcode protection and audit logging.

### 👑 3. Super Admin & Tenant Governance (prototype)
- **Role-oriented access (partial)**:
  - `super_admin`: Platform governance UI/API exists. Clinical access is not yet consistently blocked across all endpoints.
  - `admin`: Clinic-specific director with full authority over doctor rosters, patient records, inventory, and clinical scheduling.
  - `patient` / `guest`: Consumer-facing views exist. Server-side identity, membership, and tenant enforcement are incomplete.
- **Hospital and doctor onboarding**: UI and API routes exist. Creating a hospital/doctor profile does not necessarily provision a production staff login or establish production persistence.
- **Quotas**: Do not assume design-document quota values are enforced in every backend path.
- **User invitation flow**: Invitation endpoints and UI exist. Delivery, account linking, production bootstrap, and full role enforcement are not verified.
- **Mock/live mode**: Environment configuration and demo fixtures exist. A UI toggle or feature flag does not make an unavailable provider, route, or persistence path operational.

### 🔒 4. Security and Concurrency (implementation varies by path)
- **Booking constraints**: Database schema includes a slot uniqueness constraint; production database use and distributed load behavior are not verified.
- **Clinical data access**: Access checks exist on selected routes; repository reviews identify incomplete authorization and persistence boundaries. This project is not HIPAA-certified.
- **Request diagnostics**: Request/trace metadata is recorded on selected paths in local logs; this is not a verified immutable clinical audit ledger.
- **Zero-Config Local Development**: Built-in JSON fallback engine enabling immediate offline testing without installing PostgreSQL.

---

## 📂 Repository Structure

```
Homo_project/
├── frontend/                  # React 19 + TypeScript + Vite Workspace (Feature-Sliced Architecture)
│   ├── src/                   # Modular architecture layers
│   │   ├── app/               # Application composition (AppRouter, AppContext, practice admin, shell)
│   │   ├── core/              # Enterprise core (tenancy, timezone, api client, observability, types)
│   │   ├── domains/           # 7 frontend business domains; not independent deployable services
│   │   ├── shared/            # Design system UI primitives and formatting utilities
│   │   ├── mocks/             # Canonical mock datasets for offline dev & tests
│   │   └── test/ & tests/     # Frontend unit, component, integration, and architecture tests
│   ├── public/                # Static assets, branding logos, banners
│   ├── vite.config.ts         # Vite build configuration & path alias resolution
│   ├── .env.example           # Frontend Vite client environment template
│   └── package.json           # Frontend dependency manifest
├── backend/                   # One FastAPI modular monolith
│   ├── core/                  # Core settings, database connectors, security & audit tracing
│   ├── routes/                # Modular domain REST endpoints (/api/v1/...)
│   ├── schemas/               # Pydantic v2 data validation contracts & schemas
│   ├── services/              # Domain business logic (doctor, hospital, auth, appointments, sync)
│   ├── shared/                # Concurrency locks, persistence utilities & fallbacks
│   ├── data/                  # Dynamic tenant datastores & append-only audit traces
│   ├── tests/                 # Backend unittest modules
│   ├── main.py                # FastAPI app bootstrap & middleware pipeline
│   ├── Dockerfile             # Backend container definition
│   ├── requirements.txt       # Pinned Python dependencies
│   └── .env.example           # Backend FastAPI server environment template
├── db/                        # Database Schemas, Migrations & Seed Data
│   ├── schema.sql             # Consolidated PostgreSQL / Supabase DDL
│   ├── migrations/            # Ordered migrations 001–006
│   ├── seeds/                 # Fixtures (medicines catalogue, admin/demo users)
│   └── README.md              # Database documentation & ERD guide
├── infra/                     # Infrastructure & Deployment Orchestration
│   ├── docker-compose.yml     # Multi-service stack (db, rest, auth, storage, backend, frontend)
│   ├── Dockerfile             # Multi-stage Nginx frontend build
│   ├── nginx.conf             # Production Nginx reverse-proxy configuration
│   └── gateway/               # Kong API Gateway declarative routing rules (kong.yml)
├── test/                      # Unified Test Harness
│   ├── run_tests.sh           # Root unittest runner
│   └── test_*.py              # Modular test suites (security, auth, booking, multi-tenant, platform management)
├── doc/                       # System Architecture, HLD/LLD diagrams, and technical reviews
├── scripts/                   # Developer utilities and holiday synchronization scripts
├── .env.example               # Root monorepo & Docker Compose environment template
├── package.json               # Root npm workspace manifest delegating monorepo tasks
└── README.md                  # Project documentation (this file)
```

---

## ⚙️ Prerequisites

Before launching locally, ensure you have the following installed:

- **Node.js**: `>= 20.x` (check with `node -v`)
- **npm**: `>= 10.x` (check with `npm -v`)
- **Python**: Use a version compatible with the pinned packages in `backend/requirements.txt`; cross-version support has not been certified here.
- **Docker & Docker Compose**: Optional for local container testing; this is not a production deployment recipe.

---

## 🚀 Step-by-Step Local Setup & Execution Guide

### Step 1: Clone and Configure Environment

```bash
# Clone the repository from GitHub
git clone https://github.com/NITIN0601/Homo_project.git
cd Homo_project

# Configure environment variables for frontend and backend:
# 1. Frontend client configuration
cp frontend/.env.example frontend/.env

# 2. Backend server configuration
cp backend/.env.example backend/.env

# 3. (Optional) Root / Docker Compose orchestration configuration
cp .env.example .env
```

Generate a signing secret with `python3 -c "import secrets; print(secrets.token_hex(32))"` and set `JWT_SECRET` in `backend/.env` before starting the backend. For Docker Compose, set the same value in the root `.env`; the backend file takes precedence when both files are loaded locally. Keep the secret private and stable across restarts and workers: changing it invalidates existing sessions. Never reuse a test key in deployment.

Synthetic local development can run without external provider keys or PostgreSQL. Some backend paths use JSON stores under `backend/data/`; that does not make the store safe for clinical use or prove that PostgreSQL-backed paths behave the same way.

Browser-direct model providers and model API key entry are disabled. An authenticated backend catalog lists Gemini, Groq, OpenAI, Anthropic, and Ollama as planned but unavailable; it does not configure or invoke them. The built-in scribe is for synthetic demo data only; real-data transcription and scribing remain unavailable. Demo transcription returns a local fixed sample without reading or sending audio; the separate evaluation harness can still send a health-check GET to the configured VoiceStudio service, and its displayed metrics are simulated. Audio retention, deletion, watermarking, and integrity verification are not implemented. A server-owned, tenant-aware AI integration with consent, audit, and retention controls is not yet implemented.

The legacy backend scribe provider functions also reject direct invocation in every mode before creating a network client. They remain for reference only and must not be enabled as-is; the future integration needs secure provider adapters and tenant-scoped managed secrets.

Remove any old `VITE_GEMINI_API_KEY`, `VITE_GROQ_API_KEY`, `VITE_OPENAI_API_KEY`, or `VITE_ANTHROPIC_API_KEY` from frontend environment files and deployment configuration, and rotate any credentials previously exposed in browsers or frontend builds. The updated application attempts to remove its legacy localStorage keys on startup in each browser; it cannot erase old builds, copies, or storage in browsers that have not loaded the update.

Hospital onboarding and configuration updates reject newly supplied AI provider keys. Existing keys in tenant records are not automatically migrated or deleted; rotate them and handle their removal through an approved secret-management process. Tenant-managed AI secret storage is not yet implemented.

Tenant AI metadata uses only `llmConfig` with `provider`, `modelId`, and `endpointUrl`; legacy snake_case and flat AI configuration fields are rejected. This metadata does not enable provider calls. If specifying a different provider, also supply its model ID; omitted fields use the existing Gemini defaults.

In backend-connected mode a super administrator can enable **AI Governance** for a partner under feature governance. The partner admin dashboard then shows provider/model metadata; edits work only when the backend is in synthetic mode. The parsing and JEV API routes check the partner's current entitlement, but browser-local demo flows and all other AI paths have not yet been comprehensively gated. API keys, live providers, token usage reporting, durable audit and production-grade entitlement concurrency are not implemented.

---

### Step 2: Backend Setup

1. **Initialize Python Virtual Environment**:
   ```bash
   cd backend

   # Create virtual environment (use python3 or your preferred python binary)
   python3 -m venv venv

   # Activate virtual environment
   # On macOS / Linux:
   source venv/bin/activate
   # On Windows (cmd / PowerShell):
   # .\venv\Scripts\activate

   # Verify the selected Python version is compatible with backend/requirements.txt
   python --version
   ```

2. **Install Backend Dependencies**:
   ```bash
   pip install --upgrade pip
   pip install -r requirements.txt
   ```

3. **Start the Backend Development Server**:
   ```bash
   uvicorn main:app --host 127.0.0.1 --port 8000 --reload
   ```
   - API Service: `http://localhost:8000`
   - Interactive Swagger API Documentation: `http://localhost:8000/docs`
   - Healthcheck & Status: `http://localhost:8000/health`
   - OpenAPI Specification: `http://localhost:8000/openapi.json`

---

### Step 3: Frontend Setup (React 19 + Vite)

In a new terminal window from the project root (`Homo_project`):

1. **Install Node Dependencies**:
   ```bash
   npm install
   ```

2. **Launch the Frontend Development Server**:
   ```bash
   npm run dev
   ```
   - Web application is live at: `http://localhost:5173`
   - The development server binds to loopback by default. To expose it on a trusted LAN intentionally, run `npm --prefix frontend run dev -- --host 0.0.0.0`. Non-localhost domain names must also be explicitly listed in `frontend/vite.config.ts` under `server.allowedHosts`; do not use `allowedHosts: true`.

---

### Step 4: Running Both Services Concurrently (One-Command Launch)

From the project root, launch both the backend and frontend simultaneously with a single command:

```bash
npm run dev:all
```

This starts:
- **FastAPI Backend** on `http://localhost:8000` (auto-detects virtual environment in `backend/venv/`)
  - Health endpoint: `http://localhost:8000/health`
  - Swagger API docs: `http://localhost:8000/docs`
- **Vite React SPA** on `http://localhost:5173` (proxies `/api/v1` to `http://localhost:8000`)

---

### 🖥️ Accessing the 3 Core Dashboards

The demo credentials and quick sign-in controls below are available only in mock mode.
Set `VITE_USE_MOCK_DATA=false` for real-data mode; this hides quick demo sign-in.
Demo partner accounts select the partner assigned in their mock profile; the super-admin
account opens the platform dashboard. Demo data remains simulated and is not guaranteed
to be isolated per partner. The mock sign-in form lists example partner accounts and a
platform-wide demo super-admin; their shared demo password is public and must never be
used for real accounts. The mock accounts are `superadmin@demo.com`,
`admin@agastyahomoeo.com`, `john@agastyahomoeo.com`, and
`priya@agastyahomoeo.com`, with password `Admin@12345`. In connected mode, an account with exactly one active
partner membership uses the server-verified assignment after sign-in and MFA; the
previously selected partner is not used to choose the account's membership. Accounts
with multiple memberships still need a partner-selection flow. Real patient sign-in
is unavailable until patient membership is implemented; patient accounts cannot be
treated as staff.
Voice Studio and browser-based clinical AI are unavailable in real-data mode until
secure server-side processing and retention controls are implemented.
Online payments are unavailable in real-data mode until a gateway and server-side
payment verification are implemented; mock mode continues to simulate payments.
Public patient registration and email OTP delivery/verification are unavailable in
real-data mode. PostgreSQL-backed partner staff invitations, tenant memberships,
password login, and authenticator-app TOTP setup/verification are now wired; existing
accounts require a separate account-linking workflow. Tenant Admins can manage
members and roles. Role-specific access to the clinical, scheduling, billing, and
pharmacy screens is not yet fully wired, so staff accounts other than Tenant Admins
must not be treated as operational users. Production account bootstrap/migration,
clinical-data isolation, and session-revocation reliability are still incomplete.
The local self-hosted stack also uses development defaults, including automatic
email confirmation, and is not production-ready.
Real-data prescription parsing, clinical recordings, the legacy patient-records
API, and staff access to individual patient timelines are unavailable until
trusted patient-to-hospital assignments and secure processing are implemented.
Real-data visit and prescription creation are disabled in the frontend to prevent
success messages for writes that cannot yet be safely persisted.
Tenant-scoped doctor and staff memberships can be invited with least-privilege
role templates, but separate role-specific dashboards and full permission checks
on clinical routes remain incomplete. Direct doctor account onboarding is blocked
to avoid incorrectly granting hospital-admin access.
Real-data use remains blocked by these issues and those in the
[frontend architecture review](doc/FRONTEND_ARCHITECTURE_REVIEW.md).

Customization delegation is denied by default. A super administrator can grant
individual hospital, doctor, and branding sections and feature controls; an
administrator must also have a matching hospital assignment. Server-side
customization routes enforce these grants and the super-admin feature limits.
This is not yet end-to-end tenant isolation: server configuration hydration,
revocation synchronization, feature enforcement throughout all dashboards,
clinical data scoping, and an audit of all public responses for credential
exposure still need completion and live integration testing.
The visit-summary list restricts hospital admins to records explicitly tagged
with their assigned hospital; legacy records without a hospital tag are not
included in their list and require a verified migration.
Do not use the platform for real patient data until those gaps are resolved.

Once `npm run dev:all` is running, open **`http://localhost:5173`** in your browser. Patient, clinic-admin, and platform-admin views are part of the same SPA; UI navigation does not guarantee backend authorization.

#### 1. 🏥 Patient & Customer Portal (Public / Consumer)
- **URL**: `http://localhost:5173/`
- **Default View**: Public clinic landing page, doctor credentials card, and consultation slot booking.
- **Guest / Registered Access**:
  - Book as guest directly without prior sign-in.
  - In mock mode, use a demo account listed above; connected environments require explicitly provisioned accounts.
- **Core Capabilities**:
  - Auto-detected local timezone clock & candidate slot mapping.
  - Interactive multi-month calendar with Sunday *Prior Appointment Only* policy.
  - Pre-consultation symptom triage & doctor continuous care preference matching.
  - Patient summary screens are present; production clinical reads are gated and not certified.

#### 2. 🩺 Doctor / Clinic Admin Console (Hospital Admin & Clinical Lead)
- **URL**: `http://localhost:5173/` $\rightarrow$ Click **"🩺 Doctor Admin"** on the top demo banner, or log in via the avatar menu.
- **Direct Credentials**:
  - In mock mode, use the demo admin account listed above; connected environments require an explicitly provisioned account.
- **Core Capabilities**:
  - **Dashboard Overview**: Summary cards for roster, consultation, inventory, and activity; values depend on the selected mock/API path.
  - **Appointments Hub**: Appointment and walk-in management UI; connected persistence and notification flows require separate verification.
  - **Doctor Calendar & OOO**: Calendar blocking UI and selected APIs exist; external calendar synchronization is not implemented/verified.
  - **Patient Medical Records (EHR)**: UI exists; real-data record/media operations are restricted pending verified authorization and storage.
  - **Dispensary & Inventory**: Inventory and batch-order screens exist; live stock, durable fulfillment, and logistics tracking are not verified.
  - **Billing & Invoices**: UI and routes exist; durable production billing and payment processing are not verified.
  - **Customization**: Profile, clinic details, and feedback screens exist; feature-toggle authorization and passcode flows are not a production security boundary.

#### 3. ⚡ Super Admin Dashboard (Cross-Hospital Multi-Tenant Governance)
- **URL**: Click the **"⚡ Super Admin"** badge in the top navigation bar, or log in.
- **Account**: Use only a `super_admin` account provisioned in the isolated test environment. No default account/password is supported.
- **Core Capabilities**:
  - **Platform Statistics**: Summary cards are displayed; data may be synthetic or API-derived and is not an operational metric guarantee.
  - **Tenant Overview**: Facility cards and capability flags are present; badges do not prove provider connectivity.
  - **Feature Switchboard**: Configuration controls are present; server-side enforcement is not consistent across all workflows:
    1. *Hospital Platform Features* (Dispensary E-Commerce, Telemedicine OPD, Google Review Prompts).
    2. *Doctor Portal Features* (AI VoiceStudio, Prescription Scan, Classical Case JSON, Contact Policies).
    3. *Patient Portal Features* (Clinical Records, Billing History, Payment Gateway, Bot, Profile Edit).
  - **Hospital Onboarding Wizard**: UI and API routes exist; durable provisioning, staff-account creation, and custom-domain routing are not verified end to end.

---

### Step 5: Database Setup (Optional for synthetic UI work)

#### Option A: Zero-Config Local Development (Default)
Local JSON/demo behavior may be available without PostgreSQL. Do not treat JSON fallback as safe offline clinical persistence or as proof that the same flow works against PostgreSQL.

#### Option B: Local PostgreSQL / Supabase-compatible stack

```bash
# Start only the PostgreSQL database and PostgREST API
docker compose -f infra/docker-compose.yml up -d db rest
```

On a fresh database volume, Compose mounts `db/schema.sql` and the seed into PostgreSQL initialization. Existing volumes are not reinitialized automatically. Review [db/README.md](db/README.md) and migrations before applying changes; this local stack is not production-identical.

---

### Step 6: Local Container Stack (Docker Compose)

To start the configured local containers:

1. **Ensure root `.env` is configured**:
   ```bash
   cp .env.example .env
   ```

2. **Launch the configured services**:
   ```bash
   docker compose -f infra/docker-compose.yml up --build -d
   ```

#### Local service map

| Service | Container Name | Host URL / Port | Internal Architecture Role |
| :--- | :--- | :--- | :--- |
| **Frontend UI** | Configured by Compose | `http://localhost:5173` | React SPA with role-oriented views |
| **FastAPI Backend** | Configured by Compose | `http://localhost:8000` | One modular monolith with domain routers |
| **Kong API Gateway** | Configured by Compose | Configured gateway URL | Routes configured database-related API traffic |
| **Supabase Studio GUI** | Configured by Compose | Configured local URL | Local database inspection UI |
| **PostgreSQL Database** | Configured by Compose | `localhost:5432` (if exposed) | Schema-backed persistence when initialized; policy and runtime behavior require verification |
| **PostgREST REST API** | Configured by Compose | Configured gateway URL | Database API; not the only application data path |
| **GoTrue Auth Engine** | Configured by Compose | Configured gateway path | Present in local topology; not proof that the app uses it for all authentication |
| **Storage Engine** | Configured by Compose | Configured gateway path | Local storage service; end-to-end clinical media persistence is not verified |

To view real-time fleet logs:
```bash
docker compose -f infra/docker-compose.yml logs -f
```

To stop the local container stack:
```bash
docker compose -f infra/docker-compose.yml down
```

---

## 🧪 Testing & Code Quality

Run tests, linters, and architectural checks across the entire stack from the root directory:

```bash
# Run backend, then frontend tests (backend currently requires configured dependencies)
npm run test:all

# Run Python backend tests
npm run test:backend

# Run frontend Vitest suite
npm run test:frontend

# Check frontend domain boundaries (currently reports a cross-domain import)
npm --prefix frontend run check:arch

# Run Fast Frontend Linter (oxlint)
npm run lint

# Type-check and build the frontend (does not certify production readiness)
npm run build
```

**Latest local result (2026-11-27):** `npm run test:frontend` passed (44 files; 233 passed, 3 skipped); `npm --prefix frontend run build` passed. `npm --prefix frontend run check:arch` failed on `tenant-governance/pages/JoinHospitalPage.tsx` importing an internal IAM component. `npm run test:all` stopped in the backend suite: 23 errors, including missing `aiofiles`, and one invalid Fernet key in a production-config test. Re-run these checks in the target CI environment; the counts/results above are a dated local snapshot.

---

## 🏥 Tenant Configuration

Tenant configuration, branding, and assigned-partner UI are implemented. Complete tenant isolation is not certified:

1. **Resolution Methods**:
   - Tenant ID/config selection is available for demo and onboarding flows; it does not provision an account or authorize access.
   - Authenticated patient/admin portal mounting uses `frontend/src/app/AssignedPartnerGate.tsx`.

2. **Decoupled Tenant Schemas**:
   - Local/demo hospital and doctor data may be stored in JSON files under `backend/data/`; these are runtime stores, not source fixtures or a verified production database.
   - Frontend tenant definitions: `frontend/src/core/config/tenants/` & `@core/tenancy`

3. **Tailored Bio vs Hospital Summary**:
   - Profile and branding screens support configured tenant metadata. Validate actual response values and persistence before relying on them.

4. **Super Admin Multi-Tenant Governance**:
   - Use `/super-admin` with an explicitly provisioned test account. Hospital/doctor onboarding paths exist, but do not assume production persistence or staff-account provisioning.

---

## 🕐 Modular Cross-Timezone Scheduling Engine

Homeopathic consultations operate on a unified single source of truth in clinic time (`Asia/Kolkata` / IST) while automatically rendering accurately in any international patient's local timezone (e.g. US Eastern `America/New_York`):

- **Local Date Strictness**: When an international user selects Sunday, November 15 on their calendar, they see all slots belonging to their local Sunday date.
- **Cross-Midnight Alignment**: A Sunday morning slot at 10:00 AM IST corresponds to Saturday night 11:30 PM EST. The engine checks candidate days ($D-1, D, D+1$) so Saturday evening slots appear under Saturday and Sunday morning slots appear under Sunday.
- **Sunday Prior Appointment Rule**: Sunday clinic hours are handled strictly as *Prior Appointment Only*, providing immediate online booking clarity while notifying the user that the clinic will confirm their slot.
- **Elapsed Time Detection**: Past slots for the current day are automatically flagged and disabled in real time. If all slots for today have elapsed, the picker guides the patient with a one-click button to jump to the next available operating date.

---

## 🛡️ Diagnostics and Error Boundaries

- **Client Error Boundary**: React 19 `DashboardErrorBoundary` catches unhandled rendering errors and displays a user-friendly recovery UI with retry and report buttons.
- **Sanitization intent**: Telemetry code attempts to remove sensitive values; this is not a guaranteed PHI-exclusion boundary.
- **Telemetry ingestion API**: `POST /api/v1/telemetry/report` accepts diagnostics. It is not a clinical audit ledger.

---

## 🔒 Security and privacy limitations

- The source contains role/permission checks, schema validation, audit middleware, and selected tenant filters. Their presence does not establish consistent resource-level authorization.
- Database views and constraints do not replace authenticated access controls, safe grants, verified persistence, or tenant-scoped database policies.
- Logs and diagnostic payloads require a privacy review before sharing.
- No HIPAA, privacy, security, production concurrency, or disaster-recovery certification is claimed.

---

## 👥 Authors & Repository

- **Project**: [Homo_project](https://github.com/NITIN0601/Homo_project)
- **Maintainer**: [NITIN0601](https://github.com/NITIN0601)
