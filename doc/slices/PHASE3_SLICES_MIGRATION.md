# Phase 3: Domain Slice Organization

**Status reviewed:** 2026-11-27 — the current frontend is organized into domain folders; migration completion and dependency-boundary conformance are partial.

## Current domain areas

The source tree contains `iam-auth`, `tenant-governance`, `scheduling`, `clinical-ehr`, `dispensary-pharmacy`, `billing-finance`, and `patient-engagement` under `frontend/src/domains/`. Application composition lives under `frontend/src/app/`; cross-domain infrastructure lives under `frontend/src/core/`.

These folders improve organization but do not make a feature independently deployable or prove its backend flow is connected. Some callers still bypass shared transport. The architecture checker currently detects a tenant-governance import into internal IAM code.

## Migration guidance

- Keep feature UI, state, and API modules with the owning domain.
- Export cross-domain dependencies through stable public entry points.
- Keep shared UI/platform behavior outside domain-specific modules.
- Add or update the backend contract and wiring status as part of the same feature.
- Remove compatibility code only after checking imports, routes, and tests.

For current paths and known integration gaps, see [frontend migration status](../../frontend/docs/migration/MIGRATION_MANIFEST.md) and [wiring map](../WIRING_AND_DATA_FLOW.md).
