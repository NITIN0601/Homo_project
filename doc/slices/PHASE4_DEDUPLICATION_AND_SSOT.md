# Phase 4: Shared Contracts and Persistence Boundaries

**Status reviewed:** 2026-11-27 — some shared helpers exist, but no universal API or persistence single source of truth is established.

## Current state

- The frontend has a shared HTTP client and API facade, but raw polling/mobile/upload paths bypass them.
- Backend helpers and services are shared across routers, while JSON and PostgreSQL-related persistence paths coexist.
- There are missing or mismatched API targets in event streaming, audit, tenant configuration, clinical storage, upload hash checking, and billing.
- A helper, schema, or database view does not prove that all callers use it or that data is properly authorized.

## Completion gate

For each business flow, record its frontend caller, shared transport, route/schema, authorization dependency, service, persistence adapter, and tests. Remove duplicate paths only after contracts and behavior match. Add focused tests for errors, cross-tenant access, retries, and persistence failures.

See [wiring status](../WIRING_AND_DATA_FLOW.md) and the [API guide](../API_TESTING_GUIDE.md) for concrete outstanding connections.
