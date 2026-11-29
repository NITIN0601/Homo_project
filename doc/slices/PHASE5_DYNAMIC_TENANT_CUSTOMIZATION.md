# Phase 5: Tenant Customization

**Status reviewed:** 2026-11-27 — tenant branding/customization UI exists; production-grade provisioning and capability enforcement are not verified.

## Current state

Tenant configuration, branding, hospital/doctor profile screens, and feature-toggle UI are present. Some API paths support metadata and onboarding. A theme or feature flag only changes presentation/configuration; it does not grant access or prove that a provider or backend capability is connected.

Production persistence, transactional tenant onboarding, staff account provisioning, complete tenant authorization, and provider-backed modules remain unverified or incomplete. No default credentials should be documented or created.

## Extension checklist

1. Define the tenant-owned setting and its authoritative persistence location.
2. Enforce tenant and capability authorization in the backend.
3. Return typed errors for invalid, unavailable, or unauthorized changes.
4. Verify save/reload behavior and cross-tenant denial with synthetic data.
5. Update [wiring status](../WIRING_AND_DATA_FLOW.md), API contracts, and database docs.

Do not represent this phase as a completed scalable multi-hospital deployment.
