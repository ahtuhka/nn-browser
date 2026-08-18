import { readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const SQLITE_FILE = /\.(?:sqlite|sqlite3)$/iu;

export async function inspectLocalUserData(userDataPath) {
  const root = resolve(userDataPath);
  const databases = await sqliteFiles(root);
  const databaseReports = databases.map(inspectDatabase);
  const residualEntries = await nonDatabaseEntries(root, new Set(databases));
  return { root, databases: databaseReports, residualEntries };
}

export async function purgeLocalUserData(userDataPath) {
  const root = resolve(userDataPath);
  const databases = await sqliteFiles(root);
  const databaseReports = databases.map(wipeDatabase);
  await removeNonDatabaseData(root, new Set(databases));
  const verification = await inspectLocalUserData(root);
  if (verification.databases.some((database) => database.rows !== 0) || verification.residualEntries.length !== 0) {
    throw new Error("local_user_data_purge_verification_failed");
  }
  await removeSqliteSidecars(databases);
  return { root, databases: databaseReports, removedEntries: verification.residualEntries.length };
}

export async function purgeReleaseUserData(userDataPath, archivePaths = []) {
  const result = await purgeLocalUserData(userDataPath);
  const archives = archivePaths.map((path) => resolve(path));
  await Promise.all(archives.map((archive) => rm(archive, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })));
  if (archives.some(existsSync)) throw new Error("local_user_data_archive_purge_verification_failed");
  return { ...result, archives };
}

function inspectDatabase(path) {
  const database = new DatabaseSync(path, { readOnly: true, defensive: true, timeout: 5_000 });
  try {
    const tables = userTables(database);
    return { path, tables: tables.length, rows: totalRows(database, tables) };
  } finally {
    database.close();
  }
}

function wipeDatabase(path) {
  const database = new DatabaseSync(path, { defensive: true, timeout: 5_000 });
  try {
    const tables = userTables(database);
    const rows = totalRows(database, tables);
    database.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;");
    try {
      for (const table of tables) database.exec(`DELETE FROM ${quoteIdentifier(table)};`);
      database.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
    } catch (error) {
      try { database.exec("ROLLBACK;"); } catch {}
      throw error;
    }
    return { path, tables: tables.length, rows };
  } finally {
    database.close();
  }
}

function userTables(database) {
  return database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String(row.name));
}

function totalRows(database, tables) {
  return tables.reduce((total, table) => total + Number(database.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`).get().count), 0);
}

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

async function sqliteFiles(root) {
  if (!existsSync(root)) return [];
  const found = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) found.push(...await sqliteFiles(path));
    else if (entry.isFile() && SQLITE_FILE.test(entry.name)) found.push(path);
  }
  return found.sort();
}

async function nonDatabaseEntries(root, databases) {
  if (!existsSync(root)) return [];
  const entries = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) {
      const nested = await nonDatabaseEntries(path, databases);
      if (!nested.length && [...databases].some((database) => dirname(database) === path)) continue;
      entries.push(...nested);
      if (!nested.length && ![...databases].some((database) => database.startsWith(`${path}\\`) || database.startsWith(`${path}/`))) entries.push(path);
    } else if (!databases.has(path) && !isDatabaseSidecar(path, databases)) entries.push(path);
  }
  return entries;
}

function isDatabaseSidecar(path, databases) {
  return [...databases].some((database) => path === `${database}-wal` || path === `${database}-shm`);
}

async function removeSqliteSidecars(databases) {
  await Promise.all(databases.flatMap((database) => [`${database}-wal`, `${database}-shm`]).map((path) => rm(path, { force: true })));
}

async function removeNonDatabaseData(root, databases) {
  if (!existsSync(root)) return;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (databases.has(path)) continue;
    if (entry.isDirectory() && [...databases].some((database) => database.startsWith(`${path}\\`) || database.startsWith(`${path}/`))) {
      await removeNonDatabaseData(path, databases);
    } else {
      await rm(path, { recursive: entry.isDirectory(), force: true, maxRetries: 3, retryDelay: 200 });
    }
  }
}

function usage() {
  return "Usage: pnpm release:purge-local-data -- --apply | --verify";
}

async function main() {
  const mode = process.argv.slice(2).find((argument) => argument === "--apply" || argument === "--verify");
  if (!mode || process.argv.length !== 3) throw new Error(usage());
  const appData = process.env.APPDATA;
  const localAppData = process.env.LOCALAPPDATA;
  if (!appData || !localAppData) throw new Error("APPDATA and LOCALAPPDATA are required");
  const root = resolve(appData, "nn-runtime");
  const archives = [
    resolve(appData, "nn-runtime-reset-backups"),
    resolve(localAppData, "NN Browser", "audit-vault"),
    resolve(localAppData, "NN", "runner-profile"),
  ];
  const result = mode === "--apply" ? await purgeReleaseUserData(root, archives) : await inspectLocalUserData(root);
  if (mode === "--verify" && (result.databases.some((database) => database.rows !== 0) || result.residualEntries.length !== 0)) {
    throw new Error("local_user_data_not_empty");
  }
  if (mode === "--verify" && archives.some(existsSync)) throw new Error("local_user_data_archive_not_empty");
  if (mode === "--verify") await removeSqliteSidecars(result.databases.map((database) => database.path));
  console.log(JSON.stringify({ mode, root: result.root, databases: result.databases, residualEntries: result.residualEntries?.length ?? 0, archivesRemoved: mode === "--apply" ? archives.length : 0 }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
