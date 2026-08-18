# Product Fixtures

This directory contains small checked-in fixtures for deterministic local tests.

These files are product test assets, not the saved page corpus. The saved hh.ru and DeepSeek page corpus lives in the workspace root `fixtures/` directory and can be overridden with `NN_FIXTURE_ROOT`.

## Layout

- `hh/` contains synthetic hh.ru DOM surfaces and expected observations.
- `deepseek/` contains small DeepSeek DOM and answer fixtures for parser and adapter contracts.
- `prompts/` contains prompt/parser fixture notes.
- `runtime/` contains runtime fixture notes.
- `source-import/` contains source import fixture notes.

## Rules

- Keep fixtures small and deterministic.
- Do not store private user data here.
- Do not use saved fixtures as live browser or account evidence.
- Update the relevant smoke or contract test with any fixture shape change.
