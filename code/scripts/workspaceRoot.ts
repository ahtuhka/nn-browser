import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function findWorkspaceRoot(start = process.cwd()): string {
  let cursor = resolve(start);
  for (let index = 0; index < 8; index += 1) {
    if (existsSync(resolve(cursor, "Specifications")) && existsSync(resolve(cursor, "code"))) return cursor;
    const next = resolve(cursor, "..");
    if (next === cursor) break;
    cursor = next;
  }
  return resolve(start);
}

export function resolveWorkspacePath(...segments: string[]): string {
  return resolve(findWorkspaceRoot(), ...segments);
}

export function resolveSavedFixtureRoot(): string {
  return resolve(process.env.NN_FIXTURE_ROOT ?? resolveWorkspacePath("fixtures"));
}
