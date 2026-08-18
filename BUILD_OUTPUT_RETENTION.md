# Build output retention

The repository keeps source, audit documents, one lockfile, and reproducible
build instructions. Generated packages, build reports, profiles, and dependency
stores are not source.

- `code/release-desktop` may contain the one current locally verified package.
- Packaging first writes to `code/release-staging`, verifies that the build
  completed, and only then promotes it to `release-desktop`.
- A verified rollback installer belongs outside the repository together with its
  checksum and release notes. Old `release-desktop-*` directories are not
  rollbacks; they are unverified debris.
- `dist`, `dist-electron`, standalone `interface/dist`, and local `artifacts`
  are reproducible and may be deleted before archival.
- Browser profiles, cookies, local/session storage, diagnostics, and logs must
  never be used as release backups.
- The workspace owns one dependency store at `node_modules`. Nested
  `.pnpm` stores under `code` or `interface` indicate a broken
  workspace install.

Before archiving source, run:

```text
pnpm --dir code prearchive:check
```
