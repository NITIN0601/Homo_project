# Phase 1: Shared UI Primitives and Tokens

**Status reviewed:** 2026-11-27 — shared UI components and utilities exist; completion of every historical acceptance criterion is not verified.

## Current location

Reusable UI is under `frontend/src/shared/ui/`; shared styling/configuration is in frontend source and app/core areas. The current layer structure is summarized in [FILE_HIERARCHY.md](../../FILE_HIERARCHY.md). Do not follow legacy `src/components/ui/` paths from earlier drafts.

## Scope and verification

The shared layer includes common controls such as buttons, badges, cards, inputs, modals, tabs, and typography, plus shared form and utility code. Confirm the actual component export and accessibility behavior before reusing or extending it.

For a new primitive:

1. Keep it domain-neutral and controlled through typed props.
2. Preserve keyboard, focus, labeling, and error-state behavior.
3. Add focused component tests for the behavior introduced.
4. Avoid a new dependency unless existing utilities cannot meet the need.

This phase is a design/maintenance reference, not a claim that every control passes a formal accessibility audit.
