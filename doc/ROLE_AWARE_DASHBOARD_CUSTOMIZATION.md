# Role-Aware Dashboards for Clinics and Hospitals

## Executive summary

This is achievable, but it is **not a frontend-only navigation change**.

The current system already has a multi-tenant hospital/clinic model, tenant-level
feature switches, hospital customization policies, doctor profiles, and an
admin dashboard with clinical and pharmacy sections. Those are useful
foundations. It does not yet have a complete staff identity, hospital
membership, multi-role permission, or dashboard-layout configuration model.

The recommended product model is:

1. Keep one account and one workspace for each user.
2. Grant that account one or more **hospital-scoped capability groups**.
3. Build the navigation and dashboard from the union of those capabilities,
   further limited by the hospital's enabled modules.
4. Keep Super Admin as a separate platform-wide console.
5. Enforce all permissions and tenant boundaries in the backend. Hiding a
   navigation item is not authorization.

An admin who also practices medicine and manages pharmacy should see one
combined Clinic Workspace, not three dashboards or a role-switcher.

## Scalability goal: scale up and scale out

The design must support both kinds of growth without creating separate
clinic/hospital products or tenant-specific code forks.

### Scale up: one organization becomes more capable

This is growth from a small clinic to a multi-provider clinic or hospital:
more staff, departments, workflows, sites, and permission detail. Preserve the
same workspace shell and domain modules. Grow by enabling modules, adding
departments and capability groups, and selecting a richer workspace preset.
Existing users, provider records, appointments, and clinical history should
not need to be recreated just because an organization grows.

### Scale out: more organizations and workload

This is growth in the number of hospitals, clinics, users, and simultaneous
requests. Reuse the same application and APIs for every tenant. Persist
membership, module configuration, and dashboard settings per tenant; scope
business data and authorization to a verified hospital membership. Avoid
per-hospital frontend branches or copied backend services.

Infrastructure scaling is a related but distinct concern. Keep application
services stateless where practical, measure database and API bottlenecks, and
add indexes, workers, caching, or partitioning based on measured demand. A
dashboard preset by itself does not provide infrastructure scalability.

### Architecture invariants

- Domain modules (Care, Pharmacy, Finance, Workforce, Operations, Reports)
  own their workflows and API contracts; the workspace shell composes them.
- Tenant feature availability and user permissions are independent gates.
- A facility preset controls defaults, not hard-coded authorization or
  separate application code.
- Adding a new tenant, department, or capability should use configuration and
  shared services rather than conditional logic spread across the UI.
- Build and validate each end-to-end capability as a vertical slice, while
  keeping the shared contracts and module boundaries stable.

## Scope and terminology

- **Facility type** describes the organization, currently `clinic` or
  `hospital`.
- **Workspace preset** describes a default information architecture for a
  small clinic, a multi-provider clinic, or a hospital.
- **Capability** is an operation a user may perform, such as reading patient
  records or managing inventory.
- **Feature/module flag** controls whether a tenant has a product area at all.
- **Dashboard preference** controls presentation, such as widget order. It
  never grants data access.
- **Super Admin** is the platform operator. Hospital staff and hospital
  administrators operate only within their assigned hospital memberships.

Organization size should select a sensible default preset, not implicitly
grant permissions. A small clinic may need pharmacy or billing, and a hospital
may not license every module.

## Current system: what exists today

The findings below are based on the repository code, not a production
authorization audit or a successful authenticated browser session.

### Frontend

- [`UserRole`](../frontend/src/core/types/index.ts) contains only `patient`,
  `admin`, and `super_admin`. There are no independent physician, pharmacist,
  receptionist, or finance roles.
- [`AdminTab`](../frontend/src/core/types/index.ts) and
  [`NavAdminLinks`](../frontend/src/app/layout/NavAdminLinks.tsx) define one
  static admin navigation. It includes appointments, patients, inventory,
  dispatches, billing, calendar, and customization across the dashboard.
- [`AdminDashboard`](../frontend/src/app/admin/AdminDashboard.tsx) combines
  doctor, clinic administration, and pharmacy workflows under the `admin`
  role. Its header also mixes doctor-specific actions with clinic-level
  information.
- [`HospitalTenantConfig`](../frontend/src/core/types/tenant.ts) has a
  `facilityType` of clinic or hospital, a primary doctor and optional doctor
  roster, tenant feature switches, and an `adminCustomization` policy.
- The current customization policy delegates selected hospital, doctor, and
  branding settings, plus selected features. It does not define staff
  permissions, navigation grants, dashboard presets, or widget layouts.
- The current admin tabs and dashboard layout are frontend-defined; there is
  no persisted per-tenant dashboard preset or per-user widget preference.

### Backend and database

- [`require_admin_role`](../backend/core/security.py) accepts `admin` and
  `super_admin`; it does not authorize granular clinic roles such as
  pharmacist or receptionist.
- Hospital feature and customization endpoints support tenant-level feature
  enablement and delegated customization. These are not per-user
  authorization grants.
- [`POST /auth/invite`](../backend/routes/auth.py) does not currently provision
  a separate doctor account; doctor invites return a service-unavailable
  response. [`onboarding_service`](../backend/services/onboarding_service.py)
  creates a doctor profile without granting login access.
- [`clinic_users` in the current schema](../db/schema.sql) stores one role
  value. The schema does not define a hospital membership/role-assignment
  model or a persisted dashboard configuration.
- The repository's
  [backend architecture review](./BACKEND_ARCHITECTURE_REVIEW.md) identifies
  tenant membership, authorization, and database row-level security as areas
  requiring verification/hardening. These must be resolved before relying on
  fine-grained role access for protected hospital data.

### Feasibility assessment

| Capability | Current support | Assessment |
|---|---|---|
| Clinic vs hospital terminology | `facilityType` supports clinic/hospital | Supported, but it does not distinguish small from medium clinics |
| Multiple doctors in a tenant | Doctor roster and hospital-scoped doctor endpoints exist | Foundation exists |
| Enable/disable product modules per tenant | Tenant feature switches and backend validation exist | Partly supported; keep separate from staff permissions |
| One admin landing page | Existing admin dashboard includes several work areas | Achievable in the frontend now |
| Different staff permissions | One broad `admin` authorization path | Requires backend RBAC and tests |
| One person with several duties | No multi-role assignment model | Requires membership/capability model; do not simulate with multiple accounts |
| Doctor/staff login onboarding | Doctor profile creation is separate from account/invitation | Requires backend identity and invitation work |
| Dashboard presets and saved layouts | No persisted preset/layout API found | Requires configuration model/API |
| Secure hospital-specific customization | Some tenant scoping exists; broader security concerns are documented | Verify and harden before production rollout |

**Conclusion:** A unified dashboard can be delivered incrementally. Secure,
role-specific staff access and dashboard personalization require backend work.
Do not treat the current feature flags or frontend visibility as a substitute
for backend authorization.

## Recommended workspace presets

The labels below describe starting presets. They should be editable by a
platform administrator within the features licensed/enabled for the tenant.

| Preset | Default navigation | Typical homepage |
|---|---|---|
| Small clinic | Overview; Appointments; Patients; Pharmacy (if enabled); Billing (if enabled); Workforce; Settings | Today's appointments, follow-ups, low-stock alerts, outstanding payments, and a small set of quick actions |
| Medium / multi-provider clinic | Overview; Care; Pharmacy; Finance; Workforce; Reports; Settings. Care contains Appointments, Patient Directory, and Records. Pharmacy contains Inventory and Purchase Orders/Dispatches. | Appointment and provider workload, patient follow-ups, inventory exceptions, pending orders, and billing work |
| Hospital | Overview; Patient Care; Workforce; Pharmacy & Procurement; Finance; Operations & Facilities; Reports & Quality; Hospital Administration | Operational exceptions, admission/transfer activity where supported, service-line workload, staffing gaps, pharmacy/supply alerts, and finance queues |

For medium clinics and hospitals, use a collapsible left navigation grouped by
work area. Do not try to place every department as a top-level horizontal
button. A small clinic can use a compact sidebar or a short desktop navigation,
but should use the same underlying workspace model.

### Small clinic

Optimize for one person wearing several hats. The default should be a single
Clinic Workspace with concise primary destinations:

- **Overview**
- **Appointments**
- **Patients**
- **Pharmacy**, when enabled
- **Billing**, when enabled
- **Workforce**
- **Settings**

If the clinic owner is also the doctor and pharmacy operator, their account
receives the relevant capability groups and the dashboard combines those
workflows. It does not ask them to switch between Admin, Doctor, and Pharmacy
portals.

### Medium clinic

Make the separation between clinical work and practice operations clearer:

- **Overview**
- **Care**: appointments, patient directory, clinical records
- **Pharmacy**: dispensing, inventory, purchase orders, dispatches
- **Finance**: invoices, payments, reconciliation
- **Workforce**: staff/doctors, credentials, teams, schedules, invitations
- **Reports**
- **Settings**

Sub-navigation appears only inside a selected group. For example, Calendar is
inside Appointments; Inventory and Dispatches are inside Pharmacy. Do not repeat
these destinations in a second global navigation row.

### Hospital

Use a grouped, searchable, collapsible sidebar. Suggested groups:

- **Home**: Overview
- **Patient Care**: Appointments, Admissions/Transfers, Patient Directory,
  Medical Records
- **Pharmacy & Procurement**: Dispensing, Inventory, Purchase Orders
- **Finance**: Patient Billing, Claims, Payments/Reconciliation
- **Workforce**: Staff & Doctors, Onboarding, Credentials, Roles & Access,
  Departments/Teams, Shifts/Availability/Leave
- **Operations**: Beds/Facilities and other operational modules when supported
- **Reports & Quality**
- **Hospital Settings**

Only include areas for which the backend workflows and permissions exist.
Avoid displaying navigation destinations that are placeholders.

## Roles, capabilities, and combined users

Use **capability groups assigned to hospital memberships**, rather than a
single mutually exclusive role deciding the whole UI.

| Capability group | Example access |
|---|---|
| Hospital administration | Manage permitted tenant settings, staff, and operational configuration |
| Clinical/provider | Work with assigned appointments and authorized clinical records |
| Reception | Manage appointment and registration queues without unrestricted clinical access |
| Pharmacy | Dispensing and pharmacy inventory/order workflows |
| Finance | Billing, payments, and reconciliation |
| Workforce management | Invite/manage staff, assign teams, and manage schedules |
| Read-only/audit | View explicitly authorized reports or audit information |

These are proposed groups, not roles currently implemented in the backend.
Hospitals may need additional job-specific permissions, but begin with a small,
explicit permission catalog rather than an unrestricted custom-role editor.

### Combined user behavior

When a user has several capability groups in the same hospital:

- Show the union of the allowed navigation areas.
- Show one Overview with widgets relevant to those capabilities.
- Prioritize urgent tasks across the user's work areas.
- Keep each data operation limited by its own permission and hospital scope.
- Do not show a role switcher just to change between clinical and pharmacy
  tasks.

An individual may reorder or hide optional Overview widgets. That preference
must never expand access or change their role grants. For users with multiple
hospital memberships, require an explicit active-hospital context and re-check
membership on every protected request.

## Workforce and onboarding

Put **staff and doctor onboarding under Workforce**:

- Staff & Doctors directory
- Invite / onboard person
- Identity and account status
- Professional credentials and license verification
- Hospital membership, department/team assignment, and role grants
- Shifts, availability, and leave

Appointments should use the same provider records; they must not create a
second doctor profile. Patient onboarding belongs under Patient Care.
Onboarding a new hospital/tenant belongs to Super Admin.

The current doctor profile is not equivalent to a staff login. The backend
needs an explicit invitation and account-activation flow that links an identity
to a provider/staff record and one or more hospital memberships. Never silently
map a doctor, pharmacist, or receptionist to the broad `admin` role to make
login work.

## Dashboard content and customization

### Overview first screen

Keep the first screen focused on work, not a large branding hero or a long list
of shortcuts:

1. Compact hospital name, department/context, and current date.
2. A small KPI row with actionable values (for example appointments needing
   attention, patient follow-ups, low-stock items, pending orders, and unpaid
   invoices). Show only modules the user can access.
3. A **Needs attention** queue ordered by urgency.
4. Today's schedule or work queue.
5. Secondary totals and optional widgets below the first screen.

Each KPI should navigate to its detail view using an accessible button or link.
Counts must come from the backend or a clearly defined source; do not show
hardcoded values as live operational metrics.

### Configuration layers

Keep these layers separate:

1. **Platform limits:** modules and capabilities made available to a tenant.
2. **Hospital configuration:** workspace preset, enabled modules, allowed
   customization, and tenant branding.
3. **Membership grants:** what a specific user can do in that hospital.
4. **User preferences:** ordering/visibility of permitted dashboard widgets.

Hospital administrators may configure presentation within their delegated
scope. They cannot grant themselves platform-level access, enable a module
outside the platform limit, or grant permissions they do not hold.

## Backend changes required

### 1. Identity and hospital membership

Add a durable relationship between an authenticated identity and each
hospital. A starting model is:

- `hospital_memberships`: user, hospital, active/invited/suspended status,
  timestamps, and audit metadata.
- `membership_role_assignments` or equivalent: one or more approved
  capability groups per membership.
- `staff_profiles`: employment/department data, linked to the account and,
  for clinicians, to the existing doctor/provider record.
- A controlled permission catalog and role-to-permission mapping.

One user can have multiple capability groups and/or memberships. Keep the
identity global, but scope permissions and resource access to the active
hospital membership.

### 2. Backend authorization

- Add reusable dependencies such as `require_permission("pharmacy.inventory.read")`
  and hospital-scope validation. Apply them to every relevant read, write,
  export, invite, and report endpoint.
- Derive the active hospital from a verified membership. Do not trust a
  client-supplied hospital header or body field without checking membership.
- Enforce tenant and resource access in repository/database queries as well as
  at route entry. Review RLS policies for the same scope.
- Keep Super Admin operations separate and explicitly audited.
- Treat module feature flags as availability gates, not user permissions.

Example permission identifiers (illustrative, not existing API contracts):

```text
appointments.read
appointments.manage
patients.read
patients.records.write
pharmacy.inventory.read
pharmacy.inventory.manage
finance.billing.read
finance.reconciliation.manage
workforce.staff.manage
hospital.settings.manage
reports.read
```

### 3. Staff and doctor invitations

- Extend invitations to supported staff capability groups, with an explicit
  hospital scope, expiration, and activation workflow.
- Link accepted invitations to the staff/provider record and membership.
- Replace the current doctor-profile-only flow with an explicit account
  invitation flow when doctor login is intended.
- Validate that the inviter can grant the requested capability group.
- Audit invitation, acceptance, role-grant, suspension, and revocation events.

### 4. Dashboard configuration API

Add validated, versioned configuration for a tenant's workspace preset and
allowed widgets, plus optional per-user preferences. Example API shape:

```text
GET    /me/workspaces
GET    /hospitals/{hospital_id}/workspace-config
PUT    /hospitals/{hospital_id}/workspace-config
GET    /hospitals/{hospital_id}/dashboard-preferences
PUT    /hospitals/{hospital_id}/dashboard-preferences
POST   /hospitals/{hospital_id}/staff-invitations
```

These routes are proposed examples, not current endpoints. The server must
validate every preset, widget, module, and permission against platform and
hospital policy. If the UI configuration API is unavailable, the frontend
should use a safe default, but it must still receive authoritative access
grants from the backend.

### 5. Migration and compatibility

- Inventory existing admin, patient, doctor, tenant, and invite records.
- Backfill memberships only where hospital ownership can be established
  reliably; flag ambiguous records for review.
- Map existing admin accounts to a least-surprise clinic administration
  capability set, not to an implicit super-admin or unrestricted global role.
- Preserve existing patient access and hospital/doctor links.
- Keep old routes only as compatibility adapters during a tested migration;
  remove them after clients have moved.
- Do not enable fine-grained roles until tenant scoping and RLS behavior have
  negative tests and have been verified against the deployed database.

## Implementation sequence

| Phase | Deliverable | Gate |
|---|---|---|
| 0. Product contract | Approve workspace presets, capability catalog, and role-to-capability matrix | Every navigation item maps to a capability and tenant feature |
| 1. Security foundation | Membership model, permission checks, tenant-scoped repositories/RLS, audit events | Cross-tenant and missing-permission requests are denied in backend tests |
| 2. Staff lifecycle | Staff/provider linking, invitations, activation, grants, revocation | Doctor/staff login is scoped to the correct hospital and grants |
| 3. Workspace config | Versioned tenant presets and user widget preferences | Invalid/unauthorized config is rejected; preferences do not grant access |
| 4. Frontend workspace | One role-aware shell, contextual navigation, capability-filtered widgets | Combined users see one coherent dashboard; no duplicate navigation |
| 5. Rollout | Backfill, pilot clinic, pilot hospital, monitoring and rollback | Audit, authorization, usability, and tenant-isolation checks pass |

## Acceptance criteria

- A user with admin, clinical, and pharmacy capabilities sees one workspace
  with all three permitted areas and no role-switch requirement.
- A doctor-only, pharmacy-only, reception, and finance user each sees an
  appropriate default dashboard and only authorized navigation.
- Removing a navigation item from the UI is not required for backend denial:
  direct API calls without permission are rejected.
- A user cannot read or modify another hospital's data by changing a URL,
  request body, or tenant header.
- A user assigned to multiple hospitals can operate in only the explicitly
  selected, verified active membership context.
- Moving a tenant from a clinic preset to a hospital preset does not require
  duplicating its users or clinical records.
- Adding a tenant or enabling a supported department/module does not require a
  tenant-specific frontend or backend fork.
- Dashboard customization cannot expose disabled modules or grant access.
- Doctor and staff invitations create a valid account-to-membership link;
  expired, revoked, duplicate, or unauthorized invitations are rejected.
- The first screen prioritizes actionable work, and operational counts are
  sourced rather than hardcoded.
- Super Admin can manage platform tenants without being confused with a
  hospital-level admin workspace; preview mode is clearly indicated and
  reversible.
- Automated tests cover the permission matrix, tenant isolation, migrations,
  invitation lifecycle, and customized dashboard response.

## Recommendation

Proceed in two tracks:

1. **Near-term UI:** keep the existing `admin` role, rename the experience to
   Clinic Workspace, remove duplicated navigation, and build one useful
   overview from the modules already available. This improves the current
   experience without pretending to have fine-grained staff roles.
2. **Backend-backed scale-up:** implement memberships, capability-based
   authorization, staff/doctor identity onboarding, and persisted presets
   before launching distinct staff dashboards or hospital-wide customization.

Do not market the second track as supported until the backend permission and
tenant-isolation acceptance criteria pass.

## Repository references

- Frontend roles, tabs, and tenant configuration:
  [`types/index.ts`](../frontend/src/core/types/index.ts),
  [`types/tenant.ts`](../frontend/src/core/types/tenant.ts)
- Current admin navigation and dashboard:
  [`NavAdminLinks.tsx`](../frontend/src/app/layout/NavAdminLinks.tsx),
  [`NavAdminSubBar.tsx`](../frontend/src/app/layout/NavAdminSubBar.tsx),
  [`AdminDashboard.tsx`](../frontend/src/app/admin/AdminDashboard.tsx),
  [`OverviewTab.tsx`](../frontend/src/app/admin/OverviewTab.tsx)
- Backend authorization and onboarding:
  [`security.py`](../backend/core/security.py),
  [`auth.py`](../backend/routes/auth.py),
  [`onboarding_service.py`](../backend/services/onboarding_service.py),
  [`hospital.py`](../backend/routes/hospital.py),
  [`hospital.py` schemas](../backend/schemas/hospital.py)
- Database and current security review:
  [`schema.sql`](../db/schema.sql),
  [`BACKEND_ARCHITECTURE_REVIEW.md`](./BACKEND_ARCHITECTURE_REVIEW.md)
