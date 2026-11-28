# Git Commit Grouping and Push Guide

This is a manual commit plan for the broad set of current changes in
`Homo_project`. It groups related application code, tests, database changes, and
documentation so each commit can be reviewed on its own. It does not create
commits or push anything.

## Important: re-check the worktree first

At the time this guide was prepared, `git status --short` showed **248 changed
paths**: 159 modified, 3 deleted, and 86 untracked. Your editor may report a
different number (for example, counting changed lines or including changes made
since this inventory), so treat `git status` as authoritative and review any
new or missing paths before following this plan.

The current branch is `main`. Create a feature branch before committing:

```bash
git status --short
git switch -c feat/platform-workflow-updates
```

If that branch already exists, switch to it instead of creating it:

```bash
git switch feat/platform-workflow-updates
```

Do **not** use `git add .` or `git add -A`. The working tree has unrelated and
generated files mixed with the product changes. For each commit below:

1. Stage only that commit's paths.
2. Run `git diff --cached --check` and inspect `git diff --cached --stat`.
3. Inspect `git diff --cached` and confirm no unrelated or sensitive content is
   staged.
4. Commit with the suggested message.

`git add -u -- <paths>` stages modifications and deletions under only the
specified tracked paths. Add new, untracked source/test files explicitly with
`git add -- <file>`.

## Do not commit these without review

- `backend/data/audit_traces.jsonl` and `backend/data/crash_reports.jsonl` are
  runtime logs and may contain sensitive diagnostic information.
- `backend/data/supabase_fallback/patient_records.json.lock` and
  `backend/data/supabase_fallback/uploaded_file_hashes.json.lock` are generated
  lock artifacts, not application source.
- Review `.env.example`, `backend/.env.example`, and `frontend/.env.demo`
  locally. Commit examples only if they contain placeholders and no real
  credentials, tokens, private URLs, or other secrets. The suggested commands
  below intentionally do not stage `frontend/.env.demo`.

If any excluded file is staged accidentally, unstage only that path, for
example:

```bash
git restore --staged backend/data/audit_traces.jsonl
```

## Suggested commit sequence

### 1. Database schema and migrations

**Message**

```text
feat(db): add migrations for tenant and workflow updates
```

**Files:** `db/schema.sql` and the four new migration files:
`db/migrations/003_backend_only_rest_access.sql`,
`db/migrations/004_multi_doctor_appointments.sql`,
`db/migrations/005_patient_feedback.sql`, and
`db/migrations/006_tenant_team_rbac.sql`.

```bash
git add -u -- db/schema.sql
git add -- db/migrations/003_backend_only_rest_access.sql db/migrations/004_multi_doctor_appointments.sql db/migrations/005_patient_feedback.sql db/migrations/006_tenant_team_rbac.sql
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(db): add migrations for tenant and workflow updates"
```

### 2. Runtime configuration, API startup, and persistence

**Message**

```text
chore(platform): update runtime configuration and API readiness
```

**Files:** root `.env.example`, `.gitignore`, `package.json`, and
`package-lock.json`; `backend/.dockerignore`, `backend/.env.example`,
`backend/requirements.txt`, and the changed files under `backend/core/` listed
below; `backend/main.py`, `backend/routes/telemetry.py`,
`backend/schemas/telemetry.py`, and the listed persistence/notification
services; `frontend/package.json`, the listed frontend core files, `infra/`,
`vercel.json`, and the platform tests.

```bash
git add -u -- .env.example .gitignore package.json package-lock.json backend/.env.example backend/requirements.txt backend/core/audit.py backend/core/config.py backend/main.py backend/routes/telemetry.py backend/schemas/telemetry.py backend/services/data_store.py backend/services/notification_service.py backend/services/supabase_service.py frontend/package.json frontend/src/core/api/client/httpClient.ts frontend/src/core/config/app.ts frontend/src/core/config/env.ts frontend/src/core/observability/telemetry.ts infra/docker-compose.yml infra/gateway/kong.yml infra/nginx.conf test/test_config_validation.py test/test_data_store.py frontend/src/test/Telemetry.test.ts
git add -- backend/.dockerignore backend/core/openapi.py backend/tests/test_data_store_safety.py backend/tests/test_main_readiness.py backend/tests/test_openapi.py backend/tests/test_request_traceability.py frontend/src/test/EnvironmentMode.test.ts vercel.json
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "chore(platform): update runtime configuration and API readiness"
```

### 3. Authentication, MFA, and team access

**Message**

```text
feat(auth): add MFA and tenant team access controls
```

**Files:** backend auth/access files (`backend/core/dependencies.py`,
`backend/core/security.py`, `backend/core/totp.py`, auth/team routes, schemas,
and services); `frontend/src/domains/iam-auth/`,
`frontend/src/core/security/tokenStorage.ts`, and
`frontend/src/app/admin/TeamManagementTab.tsx`; the auth and team regression
tests listed below.

```bash
git add -u -- backend/core/dependencies.py backend/core/security.py backend/routes/auth.py backend/schemas/auth.py backend/services/auth_service.py backend/services/email_service.py frontend/src/core/security/tokenStorage.ts frontend/src/domains/iam-auth
git add -- backend/core/totp.py backend/routes/team.py backend/schemas/team.py backend/services/team_service.py backend/tests/test_auth_readiness.py backend/tests/test_jwt_claim_validation.py frontend/src/app/admin/TeamManagementTab.tsx frontend/src/domains/iam-auth/api/tenantTeamService.ts frontend/src/domains/iam-auth/components/MfaVerificationForm.tsx frontend/src/test/AssignedAdminGate.test.tsx frontend/src/test/InvitationReadiness.test.tsx frontend/src/test/LoginFormMode.test.tsx frontend/src/test/RegistrationReadiness.test.tsx frontend/src/test/SessionRevocation.test.ts
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(auth): add MFA and tenant team access controls"
```

### 4. Tenant registry, branding, and hospital onboarding

**Message**

```text
feat(tenancy): load tenant registry and govern hospital onboarding
```

**Files:** `backend/core/tenant_domains.py`, hospital routes/schemas/services,
and onboarding service; `frontend/src/core/config/tenants/`,
`frontend/src/core/tenancy/`, `frontend/src/core/types/`,
`frontend/src/domains/tenant-governance/`, and
`frontend/src/app/AssignedPartnerGate.tsx`; tenant/governance tests listed below.
The `ThemeProvider` change is part of this commit.

```bash
git add -u -- backend/routes/hospital.py backend/schemas/hospital.py backend/services/hospital_service.py backend/services/onboarding_service.py frontend/src/core/config/tenants frontend/src/core/tenancy/branding/ThemeProvider.tsx frontend/src/core/tenancy/configuration/tenantConfigService.ts frontend/src/core/tenancy/identity/tenantResolver.ts frontend/src/core/types/index.ts frontend/src/core/types/tenant.ts frontend/src/domains/tenant-governance
git add -- backend/core/tenant_domains.py frontend/src/app/AssignedPartnerGate.tsx frontend/src/domains/tenant-governance/components/AdminCustomizationPolicyFields.tsx frontend/src/domains/tenant-governance/components/GoogleReviewLinkFields.tsx backend/tests/test_customization_governance.py backend/tests/test_tenant_resolution.py frontend/src/test/AdminCustomizationGroups.test.tsx frontend/src/test/AssignedPartnerGate.test.tsx frontend/src/test/BackendTenantRegistry.test.ts frontend/src/test/BackendTenantTheme.test.tsx frontend/src/test/HospitalGovernanceApi.test.ts frontend/src/test/SuperAdminPartners.test.tsx frontend/src/test/TenantGovernance.test.tsx frontend/src/test/TenantResolver.test.ts
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(tenancy): load tenant registry and govern hospital onboarding"
```

### 5. Scheduling and booking policies

**Message**

```text
feat(scheduling): support multi-doctor booking policies
```

**Files:** `backend/routes/scheduling.py`, `backend/schemas/scheduling.py`,
`backend/services/doctor_service.py`, the new
`backend/services/scheduling_service.py`, all changed/deleted files under
`frontend/src/domains/scheduling/`, and scheduling/booking tests.

```bash
git add -u -- backend/routes/scheduling.py backend/schemas/scheduling.py backend/services/doctor_service.py frontend/src/domains/scheduling frontend/src/test/TimezoneScheduling.test.ts
git add -- backend/services/scheduling_service.py backend/tests/test_appointment_mapping.py backend/tests/test_multi_doctor_scheduling.py frontend/src/domains/scheduling/components/BookingPolicies.tsx frontend/src/test/BookingPolicies.test.tsx frontend/src/test/GuestBookingPoliciesFlow.test.tsx frontend/src/test/MultiDoctorScheduling.test.tsx frontend/src/test/SchedulingTransport.test.ts
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(scheduling): support multi-doctor booking policies"
```

### 6. Clinical record access and voice workflows

**Message**

```text
feat(clinical): strengthen record access and voice workflows
```

**Files:** `backend/routes/clinical_records.py`,
`backend/routes/communications.py`, `backend/services/continuity_service.py`,
`backend/services/llm_scribe.py`, all changed files under
`frontend/src/domains/clinical-ehr/`, and clinical safety/readiness tests.

```bash
git add -u -- backend/routes/clinical_records.py backend/routes/communications.py backend/services/continuity_service.py backend/services/llm_scribe.py frontend/src/domains/clinical-ehr
git add -- backend/tests/test_clinical_access_scope.py backend/tests/test_clinical_ai_gate.py frontend/src/test/RealDataClinicalSafety.test.tsx frontend/src/test/VisitWriteReadiness.test.tsx
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(clinical): strengthen record access and voice workflows"
```

### 7. Billing and payment gateway

**Message**

```text
fix(billing): harden consultation payment handling
```

**Files:** `backend/routes/billing.py`, all changed files under
`frontend/src/domains/billing-finance/`, and
`frontend/src/test/PaymentGatewaySafety.test.ts`.

```bash
git add -u -- backend/routes/billing.py frontend/src/domains/billing-finance
git add -- frontend/src/test/PaymentGatewaySafety.test.ts
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "fix(billing): harden consultation payment handling"
```

### 8. Pharmacy, inventory, and prescriptions

**Message**

```text
fix(pharmacy): improve inventory and prescription workflows
```

**Files:** `backend/routes/dispensary.py`, all changed files under
`frontend/src/domains/dispensary-pharmacy/`, and inventory/prescription tests.

```bash
git add -u -- backend/routes/dispensary.py frontend/src/domains/dispensary-pharmacy
git add -- backend/tests/test_inventory_mapping.py frontend/src/test/PrescriptionModalSafety.test.tsx frontend/src/test/PrescriptionUploadReadiness.test.ts
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "fix(pharmacy): improve inventory and prescription workflows"
```

### 9. Patient feedback and Google Reviews

**Message**

```text
feat(patient-engagement): add feedback and Google Reviews
```

**Files:** feedback/review routes, schemas, and services; the Google review
link helpers; all changed files under `frontend/src/domains/patient-engagement/`;
the changed Google review link field in tenant governance is already included
in commit 4; Google Maps attribution; and feedback/review tests.

```bash
git add -u -- backend/services/social_media_service.py frontend/src/domains/patient-engagement
git add -- backend/core/google_review_links.py backend/routes/feedback.py backend/routes/google_reviews.py backend/schemas/feedback.py backend/services/feedback_service.py backend/services/google_places_reviews.py frontend/src/core/tenancy/googleReviewLinks.ts frontend/public/google-maps-attribution.svg frontend/src/domains/patient-engagement/api/feedbackService.ts frontend/src/domains/patient-engagement/api/googleReviewsService.ts frontend/src/domains/patient-engagement/components/GoogleReviewsCarousel.tsx frontend/src/domains/patient-engagement/pages/GoogleReviewsPage.tsx backend/tests/test_feedback_routes.py backend/tests/test_google_review_onboarding.py backend/tests/test_google_reviews.py backend/tests/test_social_public_config.py frontend/src/test/GoogleReviews.test.tsx frontend/src/test/PatientFeedbackSafety.test.tsx
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "feat(patient-engagement): add feedback and Google Reviews"
```

### 10. Shared portal shell, navigation, and app state

**Message**

```text
refactor(portal): streamline navigation and application state
```

**Files:** changed/deleted app composition, dashboard, navigation/layout,
router/store, shared modal, and portal-level regression tests.

```bash
git add -u -- frontend/src/app/App.tsx frontend/src/app/AppProviders.tsx frontend/src/app/admin/AdminDashboard.tsx frontend/src/app/api/apiServiceFacade.ts frontend/src/app/error/NotFoundPage.tsx frontend/src/app/layout frontend/src/app/router frontend/src/app/store frontend/src/core/config/navigation.ts frontend/src/shared/ui/Modal.tsx frontend/src/test/AppContext.test.ts frontend/src/test/DashboardE2EIntegration.test.tsx frontend/src/test/DomainSlices.test.tsx
git add -- frontend/src/app/store/useAppLifecycle.ts frontend/src/test/BackendAdminNavigation.test.tsx frontend/src/test/ModalAccessibility.test.tsx frontend/src/test/PlatformLanding.test.tsx frontend/src/test/PopupActions.test.tsx
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "refactor(portal): streamline navigation and application state"
```

### 11. Documentation

**Message**

```text
docs: update platform guides and architecture references
```

**Files:** root `README.md` and `FILE_HIERARCHY.md`; all changed or new files
under `doc/`, including this guide and `doc/README.md`.

```bash
git add -u -- README.md FILE_HIERARCHY.md doc
git add -- doc/API_TESTING_GUIDE.md doc/BACKEND_ARCHITECTURE_REVIEW.md doc/FRONTEND_ARCHITECTURE_REVIEW.md doc/GIT_PUSH_AND_COMMIT_GUIDE.md doc/ROLE_AWARE_DASHBOARD_CUSTOMIZATION.md
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m "docs: update platform guides and architecture references"
```

## After committing: verify the remaining worktree

Run the relevant checks from the repository root before pushing:

```bash
npm run build
npm run test:frontend
./test/run_tests.sh
git status --short
git log --oneline -11
```

The final `git status` should show only files you deliberately excluded or
changes that have appeared since the inventory. Review each such path; do not
silently add runtime logs, lock artifacts, or unverified environment files just
to make the worktree clean.

## Push the feature branch

Confirm the branch and remote, then push:

```bash
git branch --show-current
git remote -v
git push -u origin feat/platform-workflow-updates
```

If your branch or remote has a different name, substitute the correct value.
Open a pull request after pushing; do not push directly to `main` unless your
team's process explicitly requires it.
