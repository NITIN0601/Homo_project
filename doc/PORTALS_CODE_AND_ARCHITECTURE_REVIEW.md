# Portal Composition and Feature Status

**Reviewed:** 2026-11-27
**Status:** Source map for the current prototype. UI reachability does not establish backend authorization, durable persistence, or production readiness.

## Application composition

The portals are views within one React SPA, not separate applications:

- [`frontend/src/app/`](../frontend/src/app/) composes providers, route parsing, navigation, and the admin shell.
- `frontend/src/domains/iam-auth/` contains sign-in and session-related UI.
- `frontend/src/domains/tenant-governance/` contains platform governance and onboarding screens.
- `frontend/src/domains/scheduling/`, `clinical-ehr/`, `dispensary-pharmacy/`, `billing-finance/`, and `patient-engagement/` own user-facing workflows.
- Shared API aggregation is in [`apiServiceFacade.ts`](../frontend/src/app/api/apiServiceFacade.ts); backend routers are mounted by one FastAPI app in [`backend/main.py`](../backend/main.py).

### Route map

The route metadata is in [`routes.config.ts`](../frontend/src/app/router/routes.config.ts); the page switch is in [`AppRouter.tsx`](../frontend/src/app/router/AppRouter.tsx). Paths and page components are:

| Path | Page | Declared route protection |
|---|---|---|
| `/`, `/about`, `/google-reviews` | Home, About, Google Reviews | Public |
| `/appointments` | Appointment booking | Public route; authenticated behavior varies |
| `/order-medicine`, `/cart` | Pharmacy browse/cart | Public route; backend access still applies |
| `/medical-records` | Visit Summary | Protected in route metadata |
| `/admin` | Clinic admin dashboard | `admin` |
| `/superadmin` | Platform Super Admin dashboard | `super_admin` |
| `/join` | Find/Join Hospital | Public onboarding entry |
| `/mobile-worker` | Ward Mobile Portal | No role recorded in route metadata |
| `/terms`, `/privacy` | Legal pages | Public |

This is a navigation map, not an authorization proof. The page switch explicitly wraps the admin and Super Admin dashboards with `ProtectedRoute`; other paths rely on route metadata, component-level logic, and backend checks. Confirm those boundaries independently before exposing sensitive records.

### Clinic admin composition

[`AdminDashboard.tsx`](../frontend/src/app/admin/AdminDashboard.tsx) acts as a large shell that reads clinical, auth, navigation, scheduling, and tenant context; it also imports domain pages/tabs and orchestrates dialogs and requisition batches. Its current tabs include:

| Tab | Main component / domain | Integration note |
|---|---|---|
| Overview | `OverviewTab` | Displays aggregate operational state; validate each metric source and whether it is mock/local/API backed. |
| Appointments | `AppointmentsTab` / scheduling | Booking and status actions use scheduling context/services; backend durability and concurrency are not certified. |
| Patients | `PatientRecordsTab` / clinical EHR | Clinical access remains gated; do not infer production patient access from the tab. |
| Billing | `BillingTab` / billing-finance | API writes are restricted outside mock mode; payment validation is not settlement. |
| Inventory | `DispensaryInventoryTab` / pharmacy | Inventory UI/API exists; durable tenant-scoped stock movement is unverified. |
| Dispatches | `DispatchesTab` / pharmacy | Logistics UI exists; no live courier fulfillment is certified. |
| Calendar | `CalendarTab` / scheduling | Calendar blocks and holiday routes exist; external calendar synchronization is unverified. |
| Customization | `CustomizationTab` / tenant governance | Theme/feature configuration is not authorization; persisted role-specific dashboard preferences are not implemented. |
| Team | `TeamManagementTab` / team management | Backend roles, permissions, memberships, and invitations exist; authorization across all business APIs remains incomplete. |

Because this shell combines state and domain entry points, new features should be implemented in their owning domain and exposed through a narrow component/API contract rather than adding additional domain logic to the dashboard shell.

## Current flow status

| View / feature area | Current status |
|---|---|
| Public and tenant-themed screens | UI/mock previews exist; tenant theme selection is not an authorization grant. |
| Patient sign-in and views | Authenticated routes and UI exist. Clinical reads/persistence and complete tenant enforcement are not certified. |
| Clinic admin | Scheduling, inventory, clinical, billing, and customization screens exist. Their connected flows vary; some are demo-only, gated, or unverified. |
| Platform governance | Onboarding and feature-toggle UI/routes exist. Production bootstrap, durable tenant provisioning, and staff account setup are incomplete/unverified. |
| AI, media, payments, messaging, pharmacy fulfillment | Components and some endpoints exist, but real provider and production write paths are not verified; see [wiring matrix](WIRING_AND_DATA_FLOW.md). |

There is a known cross-domain import from tenant governance into an internal IAM component. The frontend architecture check reports it. See [Frontend Architecture Review](FRONTEND_ARCHITECTURE_REVIEW.md).

## User flow and integration boundaries

The intended request path is page/component → domain API → shared facade/HTTP client → FastAPI route → service and persistence/provider. This path is not universal: polling, mobile, and some media/provider integrations bypass common transport. For exact frontend service, backend route, and current evidence by feature, use the [flow matrix](WIRING_AND_DATA_FLOW.md).

| User flow | UI and current connection | What remains to verify or complete |
|---|---|---|
| Sign in / invite / MFA | IAM UI, auth service, team service and backend auth/team routes | Production bootstrap, existing-account linking, active multi-membership selection, and full route-level authorization |
| Select hospital / render theme | Tenant resolver, `AssignedPartnerGate`, tenant registry/theme provider and hospital APIs | Server-authoritative membership and resource ownership; theme/query selection cannot establish authorization |
| Book appointment | Scheduling UI/service and booking/availability routes | Production PostgreSQL persistence, race-safe slot reservation, notification/calendar effects |
| Read/write clinical records | Clinical EHR UI/service and clinical routes | Real-data authorization, patient/tenant binding, durable clinical persistence; simulated AI must remain clearly sandboxed |
| Invoice / payment | Billing UI/service and invoice/payment-validation routes | Tenant-scoped durable billing, contract alignment, and actual gateway settlement; validation is not payment processing |
| Inventory / order / dispatch | Pharmacy UI/service and inventory/order/logistics routes | Durable fulfillment, authoritative stock transitions, and real courier integration |
| Media / recording / prescription | Clinical components and upload helpers | Route alignment, authenticated storage, persisted attachment metadata, retention and deletion evidence |
| Email / WhatsApp / Google Reviews | Communication/provider services and opt-in routes | Real provider configuration, consent, delivery evidence, retry/error behavior, and tenant scoping |

**End-to-end claim boundary:** a mock success, rendered page, registered route, or passing unit test only verifies that layer. A feature is end-to-end only after a synthetic browser action is traced through authenticated transport, authorization, route/service, authoritative persistence/provider, and read-back, including expected failure behavior.

## Extending a portal workflow

Add a workflow to the owning domain, use its API module and shared transport, enforce authorization in the backend, test both successful and rejected requests, and update the [wiring map](WIRING_AND_DATA_FLOW.md). Do not implement authorization by hiding navigation, checking a client-side flag, or trusting a tenant header.

The system has no HIPAA/DPDP compliance certification and must not be used with real patient information.
