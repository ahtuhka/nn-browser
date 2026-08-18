# NN Runtime Package

This package is the authoritative Electron browser target for this workspace.

It builds the Electron main/preload/page-agent/renderer bundles, owns runtime
commands and state transitions, connects browser adapters, imports the cockpit
UI from `../interface`, and exposes release verification scripts.

## Ownership

- `src/runtime/` owns workflow state, command routing, planning, evidence, capability flags, acceptance reports, exports, and release verdicts.
- `src/adapters/hh/` owns typed hh.ru observations and exact browser actions requested by runtime commands.
- `src/adapters/deepseek/` owns DeepSeek page observation, fresh-chat setup checks, prompt submission, answer binding, and provider diagnostics.
- `electron/` owns Electron main/preload host wiring and WebContents lifecycle.
- `src/desktop/` owns the bounded runtime bridge/kernel contracts.
- `src/page-agent/` owns isolated HH, DeepSeek, and Google Forms page jobs.
- `src/ui/cockpit/` owns the renderer/runtime UI contract registry.
- `prompts/` contains approved prompt assets. `src/prompts/approvedPromptAssetManifest.generated.ts` contains only prompt ids and relative asset paths.
- `scripts/` contains build, smoke, acceptance, release, and audit entry points.

Runtime state is the product authority. UI projections, adapter observations, saved fixtures, and harness evidence do not become product truth by themselves.

## Local Data

- `fixtures/` contains small checked-in synthetic fixtures for local parser and smoke contracts.
- The workspace root `fixtures/` directory contains the saved page corpus. Set `NN_FIXTURE_ROOT` to override that corpus location.
- `artifacts/` is generated under the workspace root by acceptance, live-smoke, and harness runs.
- `dist-electron/` is generated Electron output.
- `node_modules/` is dependency output.

Generated output is not source. Electron is the only supported product host.

## Verification

```text
pnpm build
pnpm typecheck
pnpm typecheck:runtime-core
pnpm lint
pnpm test
pnpm test:contract
pnpm test:fixtures
pnpm test:browser
pnpm test:a11y
pnpm audit:boundaries
pnpm audit:dom-signatures
pnpm audit:test-focus
pnpm acceptance:report
pnpm release:browser-evidence-check
pnpm release:verdict
```

All `smoke:*` scripts are runnable from `package.json`.

`pnpm test:browser` compiles and runs the Electron host smoke. Its evidence is
written under workspace `artifacts/harness/<run-id>/`.

`pnpm release:browser-evidence-check` only inspects the generated acceptance
report and must not be treated as browser execution proof.

## Proof Boundary

- Fixture HTML proves parser behavior only.
- Current browser samples require explicit fresh browser metadata.
- Submit success requires accepted post-click evidence.
- Unknown or missing evidence fails closed.
