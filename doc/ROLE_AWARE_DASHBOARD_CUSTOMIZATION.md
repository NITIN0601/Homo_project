# Role-Aware Dashboard Customization: Design Status

**Document type:** Product/architecture proposal, reviewed 2026-11-27.
**Current implementation status:** Partial foundation only. Do not interpret the target model below as shipped capability.

## Current state

The application has broad role-oriented views and tenant configuration. PostgreSQL schema and team-service code define tenant roles, permissions, memberships, invitations, and MFA setup. A user can have memberships at multiple hospitals, while an authenticated session selects one `hospital_id` context. These building blocks are not yet enforced consistently across every business route. Persisted dashboard-layout preferences are not implemented.

The current architecture and gaps are documented in [ARCHITECTURE.md](ARCHITECTURE.md) and [WIRING_AND_DATA_FLOW.md](WIRING_AND_DATA_FLOW.md). This page describes a future direction, not evidence that these concepts already exist.

### Current backend role model

The team service defines tenant-scoped `tenant_roles`, `tenant_memberships`, and `tenant_invitations`. Default role keys are `tenant_admin`, `doctor`, `clinical_staff`, `receptionist`, `billing_staff`, and `pharmacy_staff`. The permission catalog includes team/role management, doctor and patient access, clinical records, appointments, billing, inventory, and orders. A membership currently selects one role record; a role can carry multiple permission strings. These are actual identity/team building blocks, but the catalog does not demonstrate that every domain route checks each permission.

The current connected login can select a hospital context. If an account has more than one active membership and does not specify a hospital, the service requires the caller to choose one. The issued profile/token then carries that `hospital_id`. Existing-account linking is not implemented. See [the tenant team service](../backend/services/team_service.py), [team routes](../backend/routes/team.py), and [tenant schema](../db/schema.sql).

## Recommended workspace presets

Presets are defaults for navigation and layout. They must be filtered by server-authorized capabilities and tenant-enabled modules. They do not grant rights and must not show placeholder modules as live.

| Preset | Suggested navigation groups | Overview priorities |
|---|---|---|
| Small clinic | Overview; Appointments; Patients; optional Pharmacy; optional Billing; Workforce; Settings | Today's appointments, follow-ups, low-stock exceptions, pending orders, outstanding invoices |
| Multi-provider clinic | Overview; Care; Pharmacy; Finance; Workforce; Reports; Settings | Provider workload, patient follow-ups, stock exceptions, orders awaiting action, billing queue |
| Hospital | Overview; Patient Care; Workforce; Pharmacy & Procurement; Finance; Operations; Reports & Quality; Administration | Service-line workload, staffing exceptions, supply/pharmacy alerts, authorized finance queues |

Use the same workspace shell for all facility types. A small clinic may use a compact navigation; larger facilities can use grouped/collapsible navigation. Add admissions, beds, claims, departments, or quality-report destinations only after matching backend workflows and permissions exist.

### Capability groups for product design

These are recommended experience groupings, not an additional set of shipped backend roles:

| Capability group | Example work area | Current backend starting point |
|---|---|---|
| Tenant administration | Permitted settings, staff, role, and operational configuration | `team.manage`, `roles.manage`; tenant admin role |
| Clinical/provider | Assigned appointments and authorized clinical records | `clinical.records.read/manage`, `appointments.read/manage`, `doctors.read` |
| Reception | Scheduling and patient-demographic queue work without unrestricted clinical access | `appointments.manage`, `patients.demographics.manage` |
| Pharmacy | Inventory and order workflows | `inventory.read/manage`, `orders.read/manage` |
| Finance | Invoices and reconciliation | `billing.read/manage` |
| Read-only/reporting | Explicitly permitted reports or audit information | No general reports/audit capability is currently in the supported catalog |

A custom tenant role may combine the supported permission strings for users with several duties. If a capability is missing from `SUPPORTED_PERMISSIONS`, do not simulate it by adding a frontend-only menu item; define and enforce the backend permission first.

### Combined-user and multi-hospital behavior

- A user with a role granting clinical and pharmacy permissions in one membership should see one workspace with both permitted areas, not duplicate accounts or a role switcher.
- The database supports separate memberships for the same user at different hospitals. A user selects one active hospital context at login; all subsequent requests must remain scoped to that verified membership.
- A user's dashboard/widget preference may hide or reorder permitted content. It must not add modules, permissions, or another hospital.
- Removing a role permission or suspending a membership must affect existing tokens/session behavior, not just future navigation rendering.

### Workforce and onboarding

Keep the following concepts linked but distinct:

1. **Identity account:** login, verified email, password/MFA state, active status.
2. **Hospital membership:** hospital, role ID, active/suspended status, invitation provenance.
3. **Staff/provider profile:** professional details, department/team, license/credentials, schedules.
4. **Doctor roster record:** provider details consumed by availability and appointment flows.

A doctor profile is not automatically a staff account. The team invitation flow currently supports tenant roles and MFA activation; existing-account linking remains a gap. Do not silently map a doctor, receptionist, pharmacist, or finance user to a broad admin role to enable sign-in.

## Dashboard content and configuration layers

### Overview first screen

1. Show hospital/workspace identity and current date without a large marketing hero.
2. Show only a small row of actionable metrics that the user's grants permit.
3. Prioritize a “Needs attention” queue and today's authorized work.
4. Place secondary totals and optional widgets below the primary tasks.
5. Make every count link to a scoped detail view. Use backend values, show loading/error/empty states, and never label hardcoded or mock counts as live operational metrics.

### Keep the configuration layers independent

| Layer | Controls | Must not do |
|---|---|---|
| Platform limits | Which modules/capabilities may be offered | Grant a user access to a record |
| Tenant configuration | Enabled modules, facility preset, branding, allowed customization | Grant permissions beyond a user's membership |
| Membership grants | What the user may do at one hospital | Depend on hidden navigation or client flags |
| User preferences | Widget ordering/visibility and presentation | Enable a disabled module or alter authorization |

Hospital administrators may change settings only within their delegated scope. They must not grant themselves platform-level access, enable modules outside platform limits, or grant permissions they do not hold.

## Proposed backend/API work

### 1. Identity and membership authorization

- Use the existing membership/role tables and team service as the starting point; do not create a second competing membership model.
- Define how membership selection, suspension, role edits, revocation, and token invalidation work.
- Add reusable authorization dependencies for named permissions and tenant context; apply them to every relevant read, write, export, invite, and report endpoint.
- Derive the active hospital from a verified membership. Treat request headers/body hospital IDs as selectors that must be checked, not proof.
- Enforce tenant and resource ownership in repository/database queries as well as at route entry.
- Keep platform-wide `super_admin` operations distinct and explicitly audited.

### 2. Permission catalog

Current permission examples include:

```text
team.read                 team.manage
roles.manage              doctors.read / doctors.manage
patients.read             patients.demographics.manage
clinical.records.read     clinical.records.manage
appointments.read         appointments.manage
billing.read              billing.manage
inventory.read            inventory.manage
orders.read               orders.manage
```

Additional areas such as workforce schedule management, reports, audit, departments, admissions, or facilities require new catalog entries, API checks, and negative tests before appearing as authorized capabilities.

### 3. Staff/doctor invitation lifecycle

- Validate the inviter's permission to grant the selected role at that hospital.
- Keep invitation tokens hashed at rest, time-limited, one-time, revocable, and scoped to the role/hospital.
- Link accepted identity, membership, and staff/provider profile deliberately.
- Reject duplicate/existing account invites until the account-linking workflow is implemented.
- Audit invite, acceptance, resend, grant, suspension, and revocation without logging tokens, passwords, TOTP secrets, or clinical content.

### 4. Dashboard configuration API (proposed, not implemented)

No persisted dashboard preset or per-user widget preference API/table was found. Example future routes:

```text
GET    /me/workspaces
GET    /hospitals/{hospital_id}/workspace-config
PUT    /hospitals/{hospital_id}/workspace-config
GET    /hospitals/{hospital_id}/dashboard-preferences
PUT    /hospitals/{hospital_id}/dashboard-preferences
```

Validate every preset, module, widget, and setting against platform limits and the caller's permissions. Store versioned tenant defaults separately from per-user preferences. An unavailable preference service may use a safe static layout, but must not fall back to fabricated permissions.

### 5. Migration/compatibility

- Inventory existing accounts, hospital/doctor profiles, invitation records, and tenant-owned business rows.
- Backfill memberships only when ownership can be established; quarantine ambiguous records for review rather than assigning a default hospital.
- Map existing administrator accounts to a least-privilege tenant role, never implicitly to `super_admin`.
- Preserve patient identity and historical records while validating each tenant link.
- Keep legacy routes only as explicit compatibility adapters with tests and a retirement plan.
- Do not enable fine-grained staff dashboards until API enforcement and database role/policy behavior pass two-tenant negative tests.

## Implementation sequence

| Phase | Deliverable | Gate |
|---|---|---|
| 0. Product contract | Approve workspace presets, capability catalog, module entitlements, and role matrix | Every navigation/widget maps to both a tenant entitlement and a server permission where applicable |
| 1. Security foundation | Reuse memberships, add route-level permission checks and tenant-scoped repository queries | Anonymous, wrong-role, wrong-tenant, suspended, and revoked requests are denied |
| 2. Staff lifecycle | Profile linking, invitation, activation, MFA, grant/revoke lifecycle | Account has correct hospital and role; expired/revoked/duplicate invites fail safely |
| 3. Workspace config | Versioned tenant presets and optional user widget preferences | Invalid/unauthorized config is rejected and preferences cannot grant access |
| 4. Frontend workspace | One role-aware shell with contextual navigation and authorized widgets | Combined users see one coherent view; unauthorized deep links remain blocked server-side |
| 5. Rollout | Synthetic clinic/hospital pilot with monitoring and rollback | Authorization, tenant isolation, usability, migration, and recovery evidence reviewed |

## Acceptance criteria

- A user with multiple supported permissions sees one workspace containing only those modules.
- Doctor-only, receptionist, pharmacy, finance, and tenant-admin accounts see the correct starting view and cannot use ungranted APIs.
- Editing URL, body `hospital_id`, `X-Hospital-ID`, or local storage cannot expose another tenant's records.
- A multi-membership user can select only an active verified membership; changing or revoking membership is enforced for active sessions according to a documented policy.
- Moving a tenant between presets does not require duplicating its users or clinical records.
- Creating a tenant/module does not require tenant-specific source-code forks.
- Feature switches affect both UI composition and backend availability; they do not bypass authorization.
- Invitations, MFA, linking, expiry, revocation, and role changes are covered by tests.
- Dashboard counts are backend sourced, permission filtered, and truthfully show loading/error/empty states.
- Super Admin tenant governance is clearly distinct from a hospital administrator's workspace.
- Tests cover permission combinations, tenant isolation, migrations, invitation lifecycle, preferences, and disabled-module behavior.

## Target model

- A user may have one or more explicit memberships, each scoped to a hospital/clinic.
- Each membership grants named capabilities; the backend enforces them on every protected operation.
- Tenant module entitlements and user capabilities are independent gates.
- A dashboard preset changes navigation/layout defaults only. It never grants access to data or operations.
- Platform-wide administration remains separate from hospital-scoped workspaces.
- Users can combine permitted workflows in one workspace rather than switching between duplicate accounts.

## Safe implementation order

1. Define membership, capability, and tenant-entitlement contracts; migrate persisted data deliberately.
2. Enforce those contracts in backend dependencies/services and add negative cross-tenant tests.
3. Expose a typed frontend capability context from authenticated server state.
4. Derive navigation and dashboard visibility from capabilities plus tenant entitlements.
5. Add optional, persisted layout preferences only after authorization is independent and verified.
6. Prove role combinations, revocation, tenant switching, and stale-session handling end to end.

Do not add dashboard customization that implies capabilities the server does not enforce. The current product is not certified for real patient data.
