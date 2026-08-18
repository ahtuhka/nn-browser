import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { inspectLocalUserData, purgeReleaseUserData } from "./purgeLocalUserData.mjs";

test("purges all SQLite rows while preserving schemas and removes browser data", async () => {
  const root = await mkdtemp(join(tmpdir(), "nn-release-purge-"));
  const archive = await mkdtemp(join(tmpdir(), "nn-release-archive-"));
  const databasePath = join(root, "candidate-crm", "candidate-crm.v2.sqlite3");
  await mkdir(join(root, "candidate-crm"), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec("CREATE TABLE vacancies(id INTEGER PRIMARY KEY, title TEXT NOT NULL); INSERT INTO vacancies(title) VALUES('private vacancy');");
  database.close();
  await mkdir(join(root, "Partitions", "nn-space-private", "Local Storage"), { recursive: true });
  await writeFile(join(root, "Partitions", "nn-space-private", "Local Storage", "data"), "session", "utf8");
  await writeFile(join(root, "user-settings.v1.json"), "private profile", "utf8");

  try {
    await writeFile(join(archive, "private-log.txt"), "private", "utf8");
    const result = await purgeReleaseUserData(root, [archive]);
    assert.equal(result.databases[0]?.rows, 1);
    assert.deepEqual(await inspectLocalUserData(root), {
      root,
      databases: [{ path: databasePath, tables: 1, rows: 0 }],
      residualEntries: [],
    });
    const preserved = new DatabaseSync(databasePath, { readOnly: true });
    assert.equal(preserved.prepare("SELECT COUNT(*) AS count FROM vacancies").get().count, 0);
    preserved.close();
    assert.equal(existsSync(archive), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(archive, { recursive: true, force: true });
  }
});
