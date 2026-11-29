# AI and JEV Integration Status

**Reviewed:** 2026-11-27
**Status:** Prototype code paths only. No clinical validation or production AI integration is claimed.

## Current shape

AI/voice-related UI and services are organized under `frontend/src/domains/clinical-ehr/`. Backend AI/clinical routes are mounted by the FastAPI application under `/api/v1`. The exact route contract and production restrictions are listed in [API_TESTING_GUIDE.md](API_TESTING_GUIDE.md) and [WIRING_AND_DATA_FLOW.md](WIRING_AND_DATA_FLOW.md).

| Capability | Current evidence | Limit |
|---|---|---|
| Text parsing / JEV classification | UI and route paths exist; mock mode can return simulated results. | Production operation is gated/returns 503 pending provider and policy configuration. |
| Voice capture / transcription | Voice Studio and upload helpers exist. | Provider connectivity, consent, secure storage, and end-to-end media flow are not verified. |
| Model provider settings | Provider configuration UI and client code exist. | A UI setting does not prove a secure server-side credential boundary or provider contract. |
| Clinical suggestions | Prototype prompts/response rendering exist. | No clinical validation, regulatory assessment, or decision-support approval is claimed. |

## Requirements before enabling real data

- Route provider calls through an approved server-side boundary; do not expose provider secrets in browser code.
- Document consent, data minimization, retention, deletion, and provider processing terms.
- Validate authentication, role, tenant, and encounter ownership before upload or inference.
- Return explicit failures; never disguise unavailable providers as successful synthetic results.
- Add redacted audit events and focused tests for authorization, timeout, malformed output, provider outage, and deletion.
- Obtain appropriate clinical, privacy, security, and legal review before any patient-data use.

Never submit real patient data to the current prototype or an unapproved provider.
