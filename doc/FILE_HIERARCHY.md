# Repository Hierarchy

The maintained hierarchy and file-count snapshot live in the root [FILE_HIERARCHY.md](../FILE_HIERARCHY.md). That document is checked against tracked source paths and describes the current `frontend/`, `backend/`, database, infrastructure, tests, and documentation layout.

The application is a React SPA with `app/`, `core/`, `domains/`, and `shared/` layers plus one FastAPI backend composed from domain routers. It is not a set of independently deployable backend microservices. Runtime files under `backend/data/` are not source fixtures and may contain sensitive operational data.

Use the [feature wiring map](WIRING_AND_DATA_FLOW.md) for UI-to-API-to-persistence status and the [run/test guide](RUN_AND_TEST_GUIDE.md) for current validation commands and limitations.
