# Repository Hierarchy

**Inventory checked:** 2026-11-27
**Tracked-file snapshot:** 396 paths under `frontend/`; 109 under `backend/`; 505 combined. These counts are a snapshot and change as files are added or removed.

This is the current architectural map, not an exhaustive listing of generated files, caches, local data, or every source file. To inspect the exact tracked tree from the repository root, run `git ls-files`. Do not treat files in `backend/data/` as source fixtures; these are runtime stores/logs and must not be used as evidence of safe demo data.

```text
Homo_project/
├── frontend/
│   ├── src/
│   │   ├── app/                 # App/providers, route parsing, layout, state, admin shell
│   │   ├── core/                # API transport/contracts, tenancy, security, timezone, telemetry
│   │   ├── domains/             # Business domains listed below
│   │   ├── shared/              # Shared UI, forms, hooks, and utilities
│   │   ├── mocks/               # Synthetic demo fixtures
│   │   ├── test/                # Vitest component/unit/integration tests
│   │   └── tests/               # Architecture/integration/security tests
│   ├── scripts/                 # Frontend architecture checks
│   ├── docs/migration/          # Frontend migration status
│   └── package.json             # Vite, TypeScript, Vitest, Oxlint scripts
├── backend/
│   ├── core/                    # Settings, security/dependencies, audit, tenant helpers
│   ├── routes/                  # FastAPI HTTP routers
│   ├── schemas/                 # Pydantic contracts
│   ├── services/                # Domain and integration services
│   ├── shared/                  # Shared data and HTTP helpers
│   ├── data/                    # Local runtime stores/logs; may contain sensitive data
│   ├── scripts/                 # Data migration utilities
│   ├── tests/                   # Backend test modules
│   ├── main.py                  # FastAPI app and router composition
│   └── requirements.txt         # Python dependencies
├── db/
│   ├── schema.sql               # Consolidated schema snapshot
│   ├── migrations/              # Ordered SQL migrations (001–006)
│   ├── seeds/                   # SQL seed data
│   └── README.md                # Database setup and limits
├── infra/
│   ├── docker-compose.yml       # Local multi-container topology
│   ├── nginx.conf               # Reverse proxy
│   └── gateway/kong.yml         # Kong configuration
├── test/                        # Root unittest suite and run_tests.sh
├── doc/                         # Architecture, wiring, API, test, design, review docs
├── scripts/                     # Repository utilities
├── package.json                 # Root npm workspace and delegated scripts
└── README.md                    # Product status and getting started
```

## Frontend domain map

| Domain directory | Main responsibility |
|---|---|
| `billing-finance/` | Invoices, payment UI, currency helpers |
| `clinical-ehr/` | Records, visit summaries, AI/voice/media UI |
| `dispensary-pharmacy/` | Catalogue, inventory, orders, dispatch |
| `iam-auth/` | Login, MFA, invitations, session and role UI |
| `patient-engagement/` | Patient communication, feedback, reviews |
| `scheduling/` | Availability, appointments, calendar |
| `tenant-governance/` | Hospital onboarding, tenant configuration |

These are frontend organization boundaries, not independent deployable services. The current architecture checker reports one cross-domain deep import from tenant governance into an internal IAM component.

## Important frontend entry points

```text
frontend/src/
├── main.tsx                         # Browser mount
├── App.tsx                          # Root app export
├── app/
│   ├── App.tsx                      # App composition
│   ├── AppProviders.tsx             # Context/provider composition
│   ├── AssignedPartnerGate.tsx      # Connected patient/admin tenant-config gate
│   ├── router/
│   │   ├── AppRouter.tsx            # Page component selection
│   │   └── routes.config.ts         # URL, title, and route metadata
│   ├── api/apiServiceFacade.ts      # Aggregated domain API surface
│   ├── store/AppContext.tsx         # Shared app state/actions and legacy sync
│   └── admin/AdminDashboard.tsx     # Clinic admin shell and tab composition
├── core/
│   ├── api/                         # Shared HTTP transport and API contracts
│   ├── config/                      # Runtime config, feature defaults, tenant registry
│   ├── security/                    # Frontend identity/permission helpers
│   ├── tenancy/                     # Tenant resolver, theme, remote config
│   ├── observability/               # Client telemetry/audit helpers
│   ├── timezone/                    # Facility-time formatting and clock helpers
│   └── types/                       # Shared TypeScript domain contracts
├── domains/<domain>/                # Feature pages, APIs, components, hooks, and modals
├── shared/{ui,forms,hooks,utils}/   # Reusable application primitives
├── mocks/                           # Synthetic/mock fixtures
├── test/                            # Unit and component tests
└── tests/{architecture,integration,security}/ # Cross-domain checks
```

The domain slices do not all use identical subfolder names; consult each domain's public exports and architecture rules before adding files. The app facade aggregates domain APIs but does not guarantee every page uses the shared authenticated transport. `AppContext` still owns broad shared state and some lifecycle/synchronization behavior.

Key paths: [`main.tsx`](frontend/src/main.tsx), [`AppProviders.tsx`](frontend/src/app/AppProviders.tsx), [`routes.config.ts`](frontend/src/app/router/routes.config.ts), [`apiServiceFacade.ts`](frontend/src/app/api/apiServiceFacade.ts), [`AppContext.tsx`](frontend/src/app/store/AppContext.tsx), and [`AdminDashboard.tsx`](frontend/src/app/admin/AdminDashboard.tsx).

## Backend router map

[`backend/main.py`](backend/main.py) registers system, auth, team, scheduling, clinical, dispensary, billing, communications, hospital, feedback, Google Reviews, and telemetry routers beneath `/api/v1`. The backend is one FastAPI modular monolith.

```text
backend/
├── main.py                 # Application, middleware, startup/readiness, router registration
├── core/                   # Config, auth/dependencies, audit, tenant/timezone helpers
├── routes/                 # HTTP endpoints by domain
├── schemas/                # Pydantic request/response models
├── services/               # Business logic and external-provider adapters
├── shared/                 # Shared HTTP, storage and Supabase helpers
├── data/                   # Local runtime stores/logs; may contain sensitive operational data
├── scripts/                # JSON-to-database migration utility
└── tests/                  # Backend unit/route/security tests
```

Routes and schemas generally have domain-oriented names (for example `scheduling`, `clinical_records`, `dispensary`, and `billing`); shared persistence and provider code lives in services/shared. The actual persistence adapter varies by feature. `backend/data/` is runtime state, not a safe fixture directory or canonical production database.

## Database and local infrastructure

```text
db/
├── schema.sql
├── migrations/
│   ├── 001_initial_schema.sql
│   ├── 002_multi_tenant_hospitals_doctors.sql
│   ├── 003_backend_only_rest_access.sql
│   ├── 004_multi_doctor_appointments.sql
│   ├── 005_patient_feedback.sql
│   └── 006_tenant_team_rbac.sql
├── seeds/001_seed_initial_data.sql
└── README.md

infra/
├── docker-compose.yml
├── nginx.conf
└── gateway/kong.yml
```

These are checked-in definitions, not proof the local or deployed database has applied the same migration state. `infra/` describes a local multi-container topology; it does not make FastAPI domains independently deployable.

For current feature status and route/persistence connections, see [WIRING_AND_DATA_FLOW.md](doc/WIRING_AND_DATA_FLOW.md). For setup and verification, see [RUN_AND_TEST_GUIDE.md](doc/RUN_AND_TEST_GUIDE.md).
