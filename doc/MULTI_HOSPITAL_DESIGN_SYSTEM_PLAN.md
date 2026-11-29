# Multi-Hospital Design System and Tenant Architecture

**Reviewed:** 2026-11-28
**Document type:** Current implementation inventory plus target architecture and completion plan.
**Release status:** Partial prototype. Do not use real patient information; no regulatory or production tenant-isolation certification is claimed.

This document preserves the original design intent while distinguishing it from verified code. The key distinction is that the repository has real tenant configuration, database tables, team-role services, and selected authorization checks, but those pieces do not together prove that every clinical or business operation is tenant-isolated.

## 1. Executive summary

The current system provides:

- A React SPA with seven business domains and tenant-specific branding/configuration.
- Built-in synthetic tenants (`default`, `agastya`, `apollo`) and mock-mode local customization.
- A connected-mode `AssignedPartnerGate` for patient/admin portals that loads the account's assigned hospital configuration.
- FastAPI hospital/team endpoints and database definitions for hospitals, doctors, tenant roles, memberships, and invitations.
- A tenant-team service that defines role permissions, persists memberships/invitations through PostgREST, and supports selecting a hospital context during connected-mode login.

The system does **not** yet demonstrate complete end-to-end authorization across every route and persistence adapter. Tenant resolution in the browser is for selecting a configuration/theme, not granting data access. Some request paths remain miswired or bypass shared authenticated transport. PostgreSQL RLS being enabled is not itself proof of tenant isolation; the schema contains permissive policies and service-role access that require deliberate verification.

The repository is one frontend application and one FastAPI modular monolith, not a set of independently deployable tenant services. See [Current Architecture](ARCHITECTURE.md) and [Feature Wiring](WIRING_AND_DATA_FLOW.md).

## 2. Current implementation inventory

| Capability | Implemented source | Current limit |
|---|---|---|
| Tenant configuration type | [`HospitalTenantConfig`](../frontend/src/core/types/tenant.ts) | Includes branding, facility/contact details, doctors, operating hours, feature toggles, legal text, and optional integration settings. A type is not proof every field is persisted or safe to expose. |
| Built-in tenant registry | [`frontend/src/core/config/tenants/`](../frontend/src/core/config/tenants/index.ts) | `default`, `agastya`, and `apollo` are UI/config records; mock custom tenants may be stored in browser `localStorage`. |
| Tenant resolution | [`tenantResolver.ts`](../frontend/src/core/tenancy/identity/tenantResolver.ts) | Resolves UI configuration from active-user context, non-production query selection, hostname/subdomain, or default. This is not authorization. |
| Branding and feature presentation | [`ThemeProvider.tsx`](../frontend/src/core/tenancy/branding/ThemeProvider.tsx) | Applies configuration and publishes tenant-change events. Feature visibility is not an API permission check. |
| Connected portal partner gate | [`AssignedPartnerGate.tsx`](../frontend/src/app/AssignedPartnerGate.tsx) | For connected-mode patient/admin views, reads `hospital_id`, fetches the hospital, validates basic config/active state, then registers/selects the tenant. It is client-side UX enforcement, not a replacement for server checks. |
| Remote tenant configuration | [`tenantConfigService.ts`](../frontend/src/core/tenancy/configuration/tenantConfigService.ts) | Reads hospital metadata through API transport and validates/caches responses. The tenant-config endpoint described elsewhere is a separate, mismatched path. |
| Hospital/doctor schema | [`db/schema.sql`](../db/schema.sql) and migrations `002`, `004` | Tables contain hospital and doctor configuration plus tenant ownership columns in selected business entities. The checked-in DDL is not evidence that a deployment has applied it. |
| Team roles/memberships | [`team_service.py`](../backend/services/team_service.py), [`team.py`](../backend/routes/team.py), migration `006` | Role, membership, invitation, and MFA flows are implemented for the team API. Other domain routes do not necessarily enforce every permission from this service. |
| Database access controls | [`db/schema.sql`](../db/schema.sql) | RLS is enabled on tables, but several policies use unconditional `USING (true)` / `WITH CHECK (true)` and later grants/revokes change the access model. Actual grants, role usage, service-role paths, and tenant predicates require a database-specific review. |

### Team role model currently defined by backend

The tenant-team service declares these built-in roles:

| Role key | Current permission intent |
|---|---|
| `tenant_admin` | All supported team, role, doctor, patient, clinical-record, appointment, billing, inventory, and order permissions |
| `doctor` | Clinical records and appointments; read access for doctors/patients |
| `clinical_staff` | Read-oriented access to appointments, clinical records, doctors, and patients |
| `receptionist` | Appointment management plus doctor/patient demographic operations |
| `billing_staff` | Billing read/manage |
| `pharmacy_staff` | Inventory and order read/manage |

Supported permission identifiers currently cover `team.read`, `team.manage`, `roles.manage`, `doctors.read/manage`, `patients.read`, `patients.demographics.manage`, `clinical.records.read/manage`, `appointments.read/manage`, `billing.read/manage`, `inventory.read/manage`, and `orders.read/manage`.

The role and membership tables allow a user to hold memberships in different hospitals. A login request can choose `hospital_id`; the resulting identity/token is for one selected hospital context. The invitation service rejects an already-existing account because account linking is not implemented. Do not infer from these tables and endpoints that every clinical, billing, scheduling, and pharmacy route enforces every permission consistently.

## 3. System architecture and request/data flow

```text
Browser
  ├─ React app / ThemeProvider / domain pages
  ├─ tenant resolver selects branding/configuration
  └─ AssignedPartnerGate (connected patient/admin views)
       └─ shared API facade/transport
            └─ FastAPI app (backend/main.py)
                 ├─ auth, hospital, team, scheduling, clinical, billing, pharmacy,
                 │  communications, feedback, reviews, telemetry routers
                 ├─ JSON/demo persistence paths
                 ├─ PostgREST / PostgreSQL paths
                 └─ optional provider integrations
```

The frontend is in `frontend/src/app`, `core`, `domains`, and `shared`. The backend routers are mounted in one process under `/api/v1`. A feature can have a page, domain service, route, database schema, and provider config without having a working end-to-end flow; see the [wiring matrix](WIRING_AND_DATA_FLOW.md) for per-feature status.

### Tenant request lifecycle

1. **Public/preview configuration:** the frontend resolver may choose a built-in or configured tenant for branding and public content.
2. **Connected patient/admin portal mount:** `AssignedPartnerGate` obtains the authenticated profile's `hospital_id`, calls the hospital metadata API, rejects missing/mismatched/inactive/incomplete configuration, registers the returned config, and selects it before rendering the portal.
3. **Authenticated API action:** the request is sent through the domain/shared API transport where wired. The backend must derive/verify the selected hospital against authenticated identity and resource ownership; a request header alone cannot establish that relationship.
4. **Persistence/provider operation:** the route may use a JSON store, PostgREST/database, or a provider integration. The adapter used and its transaction/security behavior vary by feature and must be verified.

### Frontend resolution behavior and security boundary

The primary `resolveActiveHospitalTenant` path currently checks:

1. In non-production builds, `?tenant=` / `?hospital=` query selection.
2. An explicit active user hospital context. If an `authorizedHospitals` list is present, the resolver checks it; if absent, it accepts the supplied ID for presentation.
3. Exact domain/subdomain matches from configured tenant records.
4. A default tenant configuration.

The separate `resolveTenantFromConfigs` helper has different precedence: it checks active user ID or explicit query value first, then hostname. It does not itself enforce the authenticated user's server-side membership. These are configuration selectors, not a unified security policy.

This selection logic exists for presentation/configuration, not access control. A query value, hostname, saved preference, `X-Tenant-ID`, or `X-Hospital-ID` must never be treated as proof of membership. The backend must reject unauthorized tenant/resource combinations independently.

In the connected gate, the frontend checks the API response's ID, required configuration sections, and active status. That prevents rendering a generic or mismatched partner after a failed lookup, but a malicious client can bypass the React component. Every protected backend endpoint still needs a server-side check.

## 4. Tenant configuration contract

The TypeScript `HospitalTenantConfig` is the frontend configuration shape. Its major sections are:

| Section | Representative fields | Intended use |
|---|---|---|
| Identity | `id`, `slug`, `name`, `shortName`, `facilityType`, `isActive` | Stable hospital/clinic identity and display labels |
| Routing | `domain`, `subdomains` | Public tenant lookup and domain branding; not authorization |
| Contact | phone/email/address, maps URL, optional Google Place ID | Public clinic profile |
| Branding | primary/dark/accent colors, neutral background, typography, card/button radius, logo/banner | CSS theme and approved display metadata |
| Doctors | primary and roster entries, qualifications, specialties, availability, fees, sharing preferences | Directory and scheduling presentation |
| Hours and legal | timezone, operating windows, slot duration, Sunday policy, terms/privacy/emergency text | Booking/display configuration; legal wording needs external review |
| Features | e-commerce, voice, prescription scan, payments, telemedicine, records, billing, reviews, profile, chatbot visibility | Product availability/presentation |
| Entitlements/customization | feature limits, permitted admin-customization sections and feature keys | Configuration policy; server must enforce changes |
| Integrations | LLM, payment gateway, Google, WhatsApp, Instagram/social settings | Provider configuration model |
| Deployment | frontend/backend URLs, status/version, target browsers/devices | Deployment metadata, not runtime health proof |

The frontend type includes optional credential-shaped properties (`apiKey`, `apiToken`, `accessToken`) for some integrations. Do not populate those values in browser-visible tenant config, local storage, fixtures, logs, or API responses. Provider secrets belong in a server-side secret manager/configuration boundary; the current type alone does not provide that protection.

### Safe configuration rules

- Validate tenant IDs and configuration schemas at API boundaries.
- Treat public branding/profile fields separately from secrets and private operational settings.
- Avoid returning integration credentials in hospital metadata responses.
- Use explicit allowlists for admin-editable fields; do not accept arbitrary configuration dictionaries for protected settings.
- Keep tenant-level feature entitlement separate from user-level operation authorization.
- Version configuration changes and audit privileged writes without recording secrets or clinical text.

## 5. White-label design-system contract

The goal is one shared application with tenant-owned design tokens, not tenant-specific component forks. Tenant branding should be applied as a validated theme over common primitives. A theme controls presentation only; it must not change authorization or data ownership.

### Token groups

| Token group | Current configuration examples | Guardrails |
|---|---|---|
| Brand colors | `primaryColor`, `primaryDarkColor`, `accentColor`, `neutralBg` | Validate color values; preserve readable text and focus contrast. |
| Shape | `cardRadius`, `buttonRadius` | Restrict to safe supported values rather than arbitrary CSS injection. |
| Typography | `fontSans` | Use an allowlist or safe font stack; avoid remote font loading with sensitive metadata. |
| Facility identity | logo/banner URLs, short name, tagline | Treat URLs as untrusted; validate scheme/host and avoid leaking internal storage paths. |
| Facility-specific content | doctor/hospital about text, specialties, legal and emergency notices | Render as text/encoded content; review clinical/legal copy independently. |

### Shared primitive reuse and acceptance criteria

`frontend/src/shared/ui/` is the current shared UI layer. Reuse its existing primitives before adding new dependencies or tenant-specific copies. The matrix below is a target checklist, not a claim that every criterion has been formally audited:

| Primitive | Expected behavior | Tenant-specific behavior |
|---|---|---|
| `Button` | Keyboard operable, visible focus, disabled/loading state, semantic button type | Color and shape tokens only; preserve contrast and state indicators |
| `Badge` | Text/icon communicates status without color alone | Approved semantic status palette |
| `Card` | Predictable structure and spacing | Surface/border/radius tokens |
| `Input` / `Textarea` | Associated label, validation message, keyboard/focus support | Focus and border tokens; not tenant-specific validation |
| `Select` | Accessible name, keyboard navigation, selected state | Themed surface and focus treatment |
| `Modal` | Dialog semantics, focus management, escape/close behavior | Surface and overlay appearance only |
| `Tabs` | Tablist semantics and keyboard behavior | Active indicator and approved theme colors |
| `Typography` | Consistent heading/body/caption hierarchy | Validated font stack and color tokens |

Component variants should be shared and typed (for example primary/secondary/outline/ghost buttons, semantic badge states, and small/medium/large sizing where already supported). Do not promise minimum touch sizes or conformance until measured and tested in the current components.

## 6. Proposed trusted tenant-resolution model

Keep two distinct operations:

1. **Public tenant discovery:** resolve a public tenant profile from an explicitly configured domain, approved slug, or published tenant directory. Unknown tenants should show a neutral not-found/landing state rather than silently displaying another facility's identity.
2. **Authenticated data access:** derive the active hospital from a verified membership in the signed-in identity. If the request includes a hospital selector, confirm that the selected hospital is one of that user's active memberships. Recheck tenant ownership at the resource query/mutation.

For authenticated requests, the server—not browser hostname, query string, local storage, `X-Tenant-ID`, or `X-Hospital-ID`—is authoritative. An internal service may use a trusted backend context, but must not accept client-supplied headers as proof of that context. A default tenant may be used for a public demo/landing page; it must not be used as a fallback for an authenticated user's missing membership.

The current frontend resolver does not fully implement this security model. It has a non-production query override and default configuration fallback for presentation. The connected `AssignedPartnerGate` improves the expected user experience but can be bypassed, so backend enforcement remains mandatory.

## 7. Database tenant model and current caveats

The checked-in schema/migrations define:

- `hospitals`: tenant identity, contact, branding, features, hours, legal/logistics metadata, and active state.
- `doctors`: hospital-owned practitioner profiles, qualifications, specialties, availability, and fee metadata.
- `tenant_roles`: hospital-owned role key, name, permission identifiers, and system/custom designation.
- `tenant_memberships`: user-to-hospital assignment, role ID, active/suspended state; uniqueness is per `(user_id, hospital_id)`.
- `tenant_invitations`: hospital and role, email/name/phone, hashed invitation token, expiry, acceptance, and revocation timestamps.
- Tenant ownership columns/indexes on selected entities such as appointments, invoices, patient records, and feedback (migration coverage varies by entity and legacy data).

`team_service.py` persists tenant roles, memberships, and invitations through the configured PostgREST service. Invitation tokens are hashed before persistence and are claimed through the database function; new staff activation requires password setup and MFA enrollment. Existing-account linking is explicitly rejected pending an account-linking workflow.

### RLS and grants are not a completed isolation proof

The schema enables row-level security on multiple tables, including clinical, appointment, billing, hospital, doctor, and tenant-team tables. However:

- Several policies in the consolidated schema use unconditional `USING (true)` or `WITH CHECK (true)` rather than a tenant-membership predicate.
- The schema also grants broad access to `service_role` and revokes ordinary `anon`/`authenticated` table privileges later in the script. The effective behavior depends on which role the application actually uses.
- A service-role backend path can bypass ordinary user RLS assumptions; application authorization must still be correct.
- Some business entities and legacy records do not have a verified, non-null tenant assignment.
- No live database policy/grant test or complete cross-tenant negative test was performed for this documentation review.

Before any real-data deployment, inspect the final applied migration state, roles, grants, RLS policies, PostgREST schema exposure, service credentials, and every query path. Test with the exact database roles used by public clients and the backend. Do not rely on the `ENABLE ROW LEVEL SECURITY` statements alone.

## 8. Gaps and implementation status

| Concern | Current state | Required evidence before calling complete |
|---|---|---|
| Tenant discovery and branding | Built-in and remote tenant config paths exist; mock custom configs can be browser-persisted. | Config validation, safe public fields, remote error behavior, and no secret leakage |
| Connected portal selection | Gate loads an assigned hospital for connected patient/admin views. | Browser E2E for missing/inactive/mismatched tenants plus backend checks bypassing the gate |
| Multiple hospital memberships | Database model supports one membership row per user/hospital; login selects one hospital context. | Verified account lifecycle, switch/re-auth/revocation semantics, and tests for multiple active memberships |
| Tenant roles/permissions | Service defines roles and granular permissions; team endpoints require selected permissions. | Route-by-route mapping from permission to operation, plus denial tests for every domain route |
| Clinical records | Tenant-aware structures/checks exist on selected paths. | Patient/encounter ownership checks on every read/write and cross-hospital negative tests |
| Scheduling | Hospital/doctor selection and tenant columns exist on selected contracts. | Database-backed transactions, conflict behavior, and concurrent multi-worker tests |
| Billing/orders/inventory | Tenant-aware data model and UI/API paths exist in parts. | Consistent tenant ownership, no cross-partner reads/writes, durable database integration |
| Tenant configuration editing | UI and hospital/customization APIs exist; a separate tenant-config path has a known mismatch. | Typed route contract, permission enforcement, persisted reload, and revocation tests |
| Domain/subdomain routing | Frontend resolver supports configured domain/subdomain matching. | Production DNS, trusted proxy/header configuration, server-side host validation, and deployment E2E |
| Database isolation | RLS enabled; policies/grants require review and include broad policies. | Exact-role policy tests and approved tenant predicates after migrations |
| Auditability | Request metadata and selected audit paths exist. | Tamper-resistant, privacy-reviewed audit events tied to actor and tenant without PHI leakage |

## 9. Target architecture and invariants

1. **Authoritative tenant:** use a verified account membership and server-side tenant context for every protected operation. Browser routing and tenant headers are hints only.
2. **Tenant-owned resources:** each tenant-owned row has a validated owner/tenant reference, and all repository queries include that scope.
3. **Operation-level authorization:** check the actor's current role/capability against the action and resource. Feature flags never grant permission.
4. **Account lifecycle:** support invitation, verification, MFA, membership selection, suspension/revocation, and account linking with consistent token invalidation.
5. **Explicit configuration boundary:** public tenant profile data is separate from private provider credentials and operational secrets.
6. **Single persistence contract per workflow:** choose a durable system of record, use transactions for coupled writes, and surface storage failures instead of returning demo-shaped success.
7. **Safe tenant onboarding:** create tenant, default roles, profiles, and required settings transactionally; invitations are explicit, expiring, and revocable; do not create shared default passwords.
8. **Auditable changes:** record actor, tenant, action, target, time, and request correlation while excluding credentials and clinical payloads.
9. **No silent tenant fallback for authenticated users:** missing or mismatched membership/configuration fails closed. A default theme may serve public pages only.
10. **Documented end-to-end ownership:** every feature row in the [wiring matrix](WIRING_AND_DATA_FLOW.md) identifies UI, transport, route, service, persistence, provider, and validation status.

## 10. Phased completion plan

| Phase | Current state | Work | Acceptance gate |
|---|---|---|---|
| 1. Design tokens and shared UI | Shared UI and tenant branding exist; full accessibility/conformance audit not done. | Preserve neutral shared primitives; validate labels, keyboard/focus behavior, responsive themes, and safe color contrast. | Component tests plus accessibility review for changed controls. |
| 2. Tenant resolution and portal gating | Resolver and assigned-partner gate exist. | Keep URL/domain selection as presentation; fail closed for missing connected account assignment; reconcile query/active-context precedence. | E2E verifies connected identity chooses the expected tenant and cannot gain access by editing URL/header/local storage. |
| 3. Membership and role lifecycle | SQL/team service/invitation/MFA support exists; existing-account linking and consistent endpoint enforcement remain open. | Define selected membership behavior, route permission map, role changes/revocation, and linking workflow. | API tests for multi-membership selection, wrong tenant, insufficient permission, suspended membership, invitation expiry/revocation, MFA and token lifecycle. |
| 4. Domain workflows | Frontend domains and backend routers exist; several flows are partial/mismatched. | Reconcile each UI service with the route/schema/service/persistence path; remove or gate unsupported provider calls. | Feature-level end-to-end tests for success, failure, authorization, tenant scope, and persistence. |
| 5. Database policy and migrations | Schema/migrations exist; applied state and policy behavior are unverified. | Review RLS/grants, remove unconditional protected-data policies where inappropriate, backfill tenant ownership, test upgrade/rollback/restore. | Tests execute under actual public and backend DB roles; no cross-tenant access; backup/restore and migration checks pass. |
| 6. Operations and release review | No production certification. | Configure secrets, logging/redaction, monitoring, rate limits, backups, incident response, and provider agreements; complete privacy/security/clinical review. | Signed release evidence; only then reconsider real-data use. |

The slice-specific implementation summaries are in [`doc/slices/`](slices/PHASE1_UI_PRIMITIVES_AND_TOKENS.md). They describe current status and gates; they are not completion certificates.

## 11. Verification checklist

### Frontend

- Verify `resolveActiveHospitalTenant` behavior for non-production query selection, authorized active context, hostname/subdomain, unknown tenant, and default fallback.
- Test `AssignedPartnerGate` with no assignment, inactive tenant, invalid config, mismatched ID, network failure, logout, and a valid assigned tenant.
- Confirm settings in mock local storage are not mistaken for connected server data.
- Run `npm run test:frontend`, `npm --prefix frontend run build`, and `npm --prefix frontend run check:arch`.

### Backend and database

- Test every protected route with anonymous, wrong-role, wrong-tenant, and correct-tenant identities.
- For a user with multiple memberships, test login with each allowed `hospital_id`, no selector, an unknown selector, suspended membership, and revoked membership.
- Exercise all reads/writes against the same tenant using the production-intended persistence adapter.
- Apply migrations from a clean database and upgrade a prior supported schema; inspect `pg_policies`, table grants, PostgREST exposure, and the role used by backend requests.
- Test that failures from PostgREST, database, mail, calendar, media, and AI integrations produce explicit errors rather than mock success.
- Run `npm run test:backend` and `npm run test:all` in a supported environment.

### Dated verification snapshot

The 2026-11-27 local snapshot recorded 233 frontend tests passing with 3 skipped and a successful frontend build/type-check. The frontend architecture check found one cross-domain import. Backend testing had 23 errors, including missing `aiofiles` and an invalid Fernet test key. No production PostgreSQL RLS/grant test, comprehensive cross-tenant clinical-data test, provider E2E test, or load/recovery test was completed.

## 12. Decision

**Not ready for real patient data or production multi-hospital deployment.** The system has meaningful tenant and team building blocks, but the security invariant must be demonstrated at the backend, data-access, and database layers—not inferred from theme selection, membership tables, feature flags, route visibility, or RLS being enabled.
