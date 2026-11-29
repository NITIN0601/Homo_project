# Phase 2: Tenant Core

**Status reviewed:** 2026-11-27 — partial configuration and assigned-partner gate exist; backend tenant isolation is not complete or certified.

## Current implementation

Frontend tenant/configuration code and `frontend/src/app/AssignedPartnerGate.tsx` support selecting a configured partner for authenticated patient/admin views. PostgreSQL schema and team services support multiple user-to-hospital membership rows, and connected login can select one `hospital_id` context. Backend permission enforcement across business routes is not complete or certified.

## Not established

- URL, subdomain, or header tenant selection is not an authorization grant.
- Theme and feature flags do not prove data isolation.
- Database RLS/grants and JSON/PostgreSQL ownership consistency were not verified.
- All clinical, billing, schedule, and pharmacy routes do not yet have demonstrated cross-tenant denial coverage.

## Completion gate

Before calling this phase complete, require verified server-derived membership, resource-level checks on every protected path, PostgreSQL policy/grant verification, cross-tenant negative tests, and an end-to-end tenant switch/revocation test. See [multi-hospital design status](../MULTI_HOSPITAL_DESIGN_SYSTEM_PLAN.md).
