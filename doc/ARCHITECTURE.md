# Current Architecture

**Reviewed:** 2026-11-27
**Status:** Development prototype; not production-ready or HIPAA-certified. Do not use real patient data.

This document describes the checked-in application structure. It supersedes earlier aspirational diagrams that described a microservice deployment, strict FSD layers, zero-data-loss fallback, or universal tenant isolation as completed capabilities.

## System shape

Homo_project is a **modular monolith**: one React SPA and one FastAPI application, with PostgreSQL/Supabase and local JSON persistence paths. The API routers are domain-oriented, but they are not independently deployable backend services.

```mermaid
flowchart LR
  Browser["React SPA<br/>frontend/src"]
  Facade["API facade and domain services"]
  API["FastAPI app<br/>backend/main.py"]
  Routers["Domain routers<br/>backend/routes"]
  Storage["JSON stores / Supabase PostgREST"]
  DB[("PostgreSQL / Supabase")]
  Providers["Optional external providers<br/>email, WhatsApp, calendar, AI, Places"]

  Browser --> Facade --> API --> Routers
  Routers --> Storage
  Storage --> DB
  Routers -. "when configured and supported" .-> Providers
```

The actual request path depends on deployment configuration. In the checked-in Docker topology, Nginx, Kong, PostgREST, and FastAPI have separate containers, but business domains still share the FastAPI process and common persistence/security code. Container boundaries do not make those domains independent microservices.

## Frontend layers

| Path | Responsibility |
|---|---|
| `frontend/src/app/` | App composition, providers, route parsing, navigation, reducer/store, admin shell |
| `frontend/src/core/` | API transport/contracts, tenancy, security, timezone, configuration, observability |
| `frontend/src/domains/` | `billing-finance`, `clinical-ehr`, `dispensary-pharmacy`, `iam-auth`, `patient-engagement`, `scheduling`, `tenant-governance` |
| `frontend/src/shared/` | Reusable UI, forms, hooks, utilities |
| `frontend/src/mocks/` | Synthetic demo fixtures |
| `frontend/src/test/`, `frontend/src/tests/` | Unit, integration, architecture, and security-oriented test code |

This is an app/core/domains/shared layout. It is not the conventional `src/pages/`, `src/features/`, `src/entities/` layout claimed in older documentation. Frontend API calls are gathered in `app/api/apiServiceFacade.ts`, which re-exports domain services; some older polling and feature-specific paths still bypass that shared boundary.

## Backend layers

| Path | Responsibility |
|---|---|
| `backend/main.py` | FastAPI app, middleware, startup/readiness, and router composition under `/api/v1` |
| `backend/core/` | Settings, security/dependencies, audit, tenant-domain and timezone helpers |
| `backend/routes/` | HTTP handlers grouped by auth/team, hospital, scheduling, clinical, billing, dispensary, communications, feedback, reviews, and telemetry |
| `backend/schemas/` | Pydantic request/response contracts |
| `backend/services/` | Domain logic and integrations |
| `backend/shared/` | Shared HTTP and data-store helpers |
| `backend/data/` | Local JSON stores, recordings, and runtime logs |

The routes share one application, configuration, auth helpers, and storage. Some handlers still contain business logic directly.

## Persistence and integrations

- `db/schema.sql` and `db/migrations/` define PostgreSQL structures, indexes, and migration history. A schema file does not prove a deployed database uses it or that its policies enforce authorization.
- JSON persistence remains active for some tenant, scheduling, account, inventory, and demo operations. PostgreSQL/Supabase usage is mixed and not a universal SSOT.
- External integrations are conditional. A visible feature flag or UI component does not prove the provider, persistence, authorization, or end-to-end operation is available.
- The database booking constraint only protects writes that actually reach the installed database. Local JSON locks are not distributed database transactions.

## Tenancy and permissions

The application has tenant configuration and assigned-partner resolution, plus role/permission checks on selected routes. It does **not** establish complete, universal cross-tenant clinical-data isolation. Several account and resource paths, persistence adapters, and direct database paths need further verification. See the [backend review](BACKEND_ARCHITECTURE_REVIEW.md), [frontend review](FRONTEND_ARCHITECTURE_REVIEW.md), and [API testing guide](API_TESTING_GUIDE.md).

The shared appointment, invoice, and order list filter requires admin and staff users to have an assigned tenant and matches records with explicit tenant IDs, including for the `default` tenant. Unassigned records are excluded from tenant-scoped results; they need an approved ownership migration rather than an implicit default. This filter does not establish authorization or transactional persistence across all routes.

Feature flags primarily control configuration or presentation. They are not a security boundary and do not provide independently detachable modules. Tenant-role, membership, invitation, and permission tables plus team APIs exist; consistent permission enforcement across every business route and persisted dashboard-layout preferences are not complete.

## Adding a feature

1. Put user-facing behavior in the owning `frontend/src/domains/<domain>/` slice and export stable public entry points from that domain.
2. Add typed API transport/contracts in the domain API area; prefer the shared HTTP client and avoid ad hoc `fetch()` calls or swallowing errors into success-shaped defaults.
3. Add/update the matching FastAPI router, schema, service, and dependency checks. `backend/main.py` must register any new router under `/api/v1`.
4. If persistent data changes, add an ordered migration and ensure the actual adapter, fallback behavior, and tenant ownership checks agree.
5. Add focused frontend and backend tests for the complete request/response, authorization, failure, and tenant cases.
6. Update the [wiring map](WIRING_AND_DATA_FLOW.md), [API guide](API_TESTING_GUIDE.md), and [hierarchy](../FILE_HIERARCHY.md).
7. Run frontend build, tests, and architecture checks plus backend tests in a correctly provisioned environment. A passing build is not an end-to-end or production-readiness result.

## Current validation snapshot

On 2026-11-27: frontend build/type-check passed; frontend tests passed (44 files, 233 passed, 3 skipped); the architecture checker failed on a cross-domain deep import from tenant governance into an internal IAM component. The backend test runner reported 23 errors, including missing `aiofiles` and an invalid Fernet key in a production-config test. No live production database/provider, clinical-write, payment, or load test was run.

On 2026-11-29: the IAM component was exposed through its domain API; the frontend architecture check, build, and targeted invitation-readiness test passed. This does not resolve the other gaps above or establish production readiness.
The production-config test fixture now supplies a valid synthetic MFA key; its eight tests passed under Python 3.14. The complete backend suite has not been revalidated.
Targeted synthetic API tests for tenant-scoped appointment and billing lists and 22 scheduling tests in mock mode passed on Python 3.14. These tests do not exercise a live database or a complete browser workflow.
