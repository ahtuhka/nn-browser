# NN Cockpit Interface

This package owns the React cockpit UI used by the MV3 sidepanel and standalone UI development surfaces.

The product package in `../code` imports this UI through explicit bridge paths. The UI consumes runtime projections and sends runtime command envelopes; it does not own workflow state, adapter decisions, evidence, or release gates.

## Layout

- `src/` contains the cockpit app, UI state models, runtime-connected adapters, ports, and shared UI primitives.
- `external-surfaces/` contains standalone surfaces used by the cockpit and direct Vite entries.
- `public/` contains static UI assets served by Vite.
- `tools/` contains UI boundary, vocabulary, copy, and consistency checks.
- `dist/` is generated output.
- `node_modules/` is dependency output.

## Verification

```text
pnpm typecheck
pnpm build
pnpm verify:ui
```

Runtime truth enters the UI through `src/ports/` and `src/adapters/runtime-connected/`. UI-local state is presentation state only.
