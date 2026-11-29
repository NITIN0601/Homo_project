# Multi-Tenant EHR Healthcare Platform — Client Evaluation & Onboarding Guide

This runbook is designed for running and demonstrating the application on a client or evaluator laptop immediately after pulling from Git.

> [!WARNING]
> This is a synthetic-data evaluation only. The repository is not production-ready; do not enter real patient information, credentials, or payment details. Demo UI behavior is not proof of working provider integrations, durable persistence, or clinical authorization.

The UI supports tenant-themed demos. The connected-mode tenant/account setup is not automatic: an enrolled hospital and doctor profile do not create a staff login. Follow the [Run & Test Guide](doc/RUN_AND_TEST_GUIDE.md) for the current isolated-demo prerequisites and limitations.

---

## 🚀 Quick Setup (Client Laptop)

### 1. Clone & Enter Repository
```bash
git clone https://github.com/NITIN0601/Homo_project.git
cd Homo_project
```

### 2. Start the Application

Choose Docker or local development. Neither option is a production deployment recipe:

#### Option A: Docker Compose
```bash
docker compose -f infra/docker-compose.yml up --build -d
```
*Frontend runs on `http://localhost:5173` • Backend on `http://localhost:8000`*

#### Option B: Local Development Mode

**Terminal 1 — Backend (use the Python version supported by `backend/requirements.txt`):**
```bash
cd backend
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload --port 8000
```

**Terminal 2 — Frontend (Node 20+):**
```bash
cd frontend
npm install
npm run dev
```

The application is now live at **`http://localhost:5173`**.

---

## 🏥 Evaluating Clinic Customization: 2 Ways

### Method 1: Synthetic tenant preview

With the frontend configured for mock mode, select a built-in synthetic tenant using the tenant selector supported by the current build. Do not assume a URL query parameter or hostname provisions a connected tenant.

Use the neutral landing page or mock preview controls. The exact available tenant options are defined in `frontend/src/core/config/tenants/`.

The synthetic preview may display the configured brand, sample clinic profile, and mock workflow data. Treat chatbot responses, availability, inventory, and delivery status as fixture/demo output unless a separate end-to-end integration has been verified.

Open [http://localhost:5173/](http://localhost:5173/) and use only tenant selection controls exposed by the current build. Do not assume a query parameter or hostname provisions or authorizes a connected tenant.

---

### Method 2: Tenant customization UI (synthetic or explicitly provisioned test environment)

Customization is not proof of production tenant provisioning. Use only a disposable synthetic environment with an account that has the required server-side permission.

1. Sign in using an account provisioned in the isolated test environment; there are no supported default credentials or universal passcodes.
2. Open the tenant customization view and change only synthetic tenant data.
3. Verify the response and reload the page to confirm what persisted.
4. Treat UI visibility changes as presentation only. The backend must enforce permissions and feature availability; this is not consistently certified.

---

## 🔍 Human Evaluation Checklist

Use this structured test path during client walkthroughs:

### 1. Customer View Walkthrough (Guest Mode)
- [ ] **Home Page**: Verify clinic header, doctor credentials chip, and treatment areas.
- [ ] **AI Assistant**: Click the floating assistant button in the bottom right; verify it introduces itself as the clinic's bot and accurately returns clinic timings.
- [ ] **Appointment Scheduling (`/appointments`)**: Pick a future date; confirm available time slots show operational hours with IST timezone display.
- [ ] **Remedy Store (`/order-medicine`)**: Add a remedy to cart, review cart drawer, and view checkout summary.

### 2. Patient Account View
- [ ] Use only a synthetic account explicitly provisioned for the isolated environment.
- [ ] Treat patient summaries and invoice screens as demo UI unless authenticated backend access and tenant scoping have been verified for that environment.

### 3. Clinic Admin Walkthrough
- [ ] Exercise appointment, inventory, and invoice UI with disposable synthetic data.
- [ ] Do not upload clinical media or represent payment, email, WhatsApp, calendar, AI, or courier screens as live integrations. Several of these paths are disabled or unverified.

### 4. Tenant Configuration
- [ ] Use only a test `super_admin` provisioned for the isolated backend.
- [ ] Verify tenant configuration retrieval, save response, and reload behavior.
- [ ] Do not infer cross-tenant authorization from a successful theme switch or hidden widget.

---

## 🔑 Reference Credentials & Ports

| Role | Account source | Access |
| :--- | :--- | :--- |
| **Super Admin** | Explicitly provisioned in the isolated test environment | Platform governance UI/API |
| **Clinic Admin** | Explicitly invited/provisioned in the isolated test environment | Assigned partner admin UI/API |
| **Patient** | Explicitly invited/provisioned in the isolated test environment | Assigned partner patient UI/API |

No default account password or global admin passcode is supported. Do not add credentials or invitation URLs to source control.

### Services & URLs

| Service | Port / URL | Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | `http://localhost:5173` | React 19 Client Web Application |
| **Backend API** | `http://localhost:8000` | FastAPI modular monolith |
| **Interactive Docs (Swagger)** | `http://localhost:8000/docs` | Live API Sandbox & Endpoint Testing |
| **Kong API Gateway** | Configured by Compose | Local database-related proxy paths |
| **Supabase Studio GUI** | `http://localhost:54323` | Database & Storage Inspection GUI |
| **PostgreSQL Database** | `localhost:5432` | Relational Storage & Audit Trail |

---

## 🧪 Pre-Evaluation Checks

Run the relevant checks in the target environment before evaluation. No single command certifies every feature or guarantees all tests pass:

```bash
# Run backend, then frontend tests. The backend suite requires its Python dependencies and valid test configuration.
npm run test:all
```

Latest checked locally on 2026-11-27: frontend tests and build passed; the architecture checker reported one cross-domain import; backend tests were blocked by missing `aiofiles` and an invalid Fernet test key. See [RUN_AND_TEST_GUIDE.md](doc/RUN_AND_TEST_GUIDE.md) before reporting results.
