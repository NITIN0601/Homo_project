# Homo_project — Engineering Documentation Hub

[![GitHub Repository](https://img.shields.io/badge/GitHub-Homo__project-blue?logo=github)](https://github.com/NITIN0601/Homo_project)
[![Maintainer](https://img.shields.io/badge/Maintainer-NITIN0601-green?logo=github)](https://github.com/NITIN0601)

Welcome to the technical documentation for **[Homo_project](https://github.com/NITIN0601/Homo_project)**. This is an in-development, multi-tenant EHR prototype. It is **not production-ready**, is not HIPAA-certified, and must not be used with real patient information. Feature and architecture plans in this directory are not evidence that the described behavior is implemented or verified.

---

## 📚 Documentation Index

| Document | Description | Target Audience |
| :--- | :--- | :--- |
| **[1. System Architecture](ARCHITECTURE.md)** | Current application composition, frontend domains, backend modular monolith, persistence boundaries, and known constraints. | Architects, Senior Engineers |
| **[2. Wiring & Data Flow](WIRING_AND_DATA_FLOW.md)** | UI-to-service-to-route map with verified, demo-only, disabled, and unverified statuses. | Full-Stack Engineers |
| **[3. Developer Cheatsheet](DEVELOPER_CHEATSHEET.md)** | Step-by-step guide on modifying routes, schema, theme colors, clinic metadata, and data fixtures. | All Developers |
| **[4. Run & Test Guide](RUN_AND_TEST_GUIDE.md)** | Local run instructions, test commands, and dated verification evidence (not a production certification). | DevOps, QA, Developers |
| **[5. JEV & AI Orchestration](JEV_AND_AI_ORCHESTRATION.md)** | AI-related code paths, unverified providers, and clinical-validation/runtime limitations. | AI Engineers, Architects |
| **[6. Multi-Hospital Design System Plan](MULTI_HOSPITAL_DESIGN_SYSTEM_PLAN.md)** | Proposal/status record; described target capabilities are not assumed implemented. | Architects, Frontend Leads |
| **[7–11. Slice documents](slices/PHASE1_UI_PRIMITIVES_AND_TOKENS.md)** | Historical implementation proposals reconciled against the current tree; see each status header before using. | Developers |
| **[12. Portals Architecture Review & Tree Map](PORTALS_CODE_AND_ARCHITECTURE_REVIEW.md)** | Portal composition and current limitations; use the current code paths listed in the review. | Architects, Full-Stack Leads |
| **[13. Role-Aware Dashboard Customization](ROLE_AWARE_DASHBOARD_CUSTOMIZATION.md)** | Recommended role/capability model, dashboard presets for small clinics, medium clinics, and hospitals, current backend readiness, and implementation phases. | Product, Architects, Full-Stack Engineers |
| **[Git Commit Grouping and Push Guide](GIT_PUSH_AND_COMMIT_GUIDE.md)** | Safe, worktree-independent staging and review practices. | All Developers |
| **[API Testing Guide](API_TESTING_GUIDE.md)** | Safe synthetic-data API checks and known unsupported/unverified operations. | QA, Developers |
| **[Backend Production-Readiness Review (2026-11-30)](BACKEND_PRODUCTION_READINESS_REVIEW.md)** | Current backend go/no-go review across Super Admin, Admin, and Patient dashboards: auth, tenancy, API wiring, persistence, performance, features, ops, tests, and docs sync. Detailed appendices in [backend-review/](backend-review/). | Engineering leadership, Backend, Security, Operations |
| **[Backend Architecture Review](BACKEND_ARCHITECTURE_REVIEW.md)** | Backend readiness and risk review; re-validate findings against the current branch before action. | Backend, Security, Operations |
| **[Frontend Architecture Review](FRONTEND_ARCHITECTURE_REVIEW.md)** | Frontend readiness, transport, state, and modularity review. | Frontend, QA, Product |

---

## 🏛️ Quick Architectural Summary

- **Frontend**: React 19 + TypeScript + Tailwind CSS v4; source layers include `app/`, `core/`, `domains/`, `shared/`, `mocks/`, and tests.
- **Backend**: One FastAPI application composed from domain routers; this is a modular monolith, not independently deployable microservices.
- **Persistence**: Local JSON stores and PostgreSQL/Supabase integrations coexist. Full production migration, authorization, and durable persistence are not verified.
- **Verification snapshot (2026-11-27)**: Frontend build passed and 233 frontend tests passed (3 skipped). Backend suite was blocked by environment/dependency/config errors; the architecture checker found one boundary violation. No production-readiness or concurrency claim is made.

The dated review and phase documents below preserve design rationale and test evidence. Treat explicit `planned`, `partial`, `blocked`, and `unverified` labels as authoritative; a plan or migrated file is not proof of an end-to-end feature.
