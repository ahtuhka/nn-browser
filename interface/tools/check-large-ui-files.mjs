import fs from "node:fs"
import path from "node:path"
const root = process.cwd()
const roots = ["src", "external-surfaces"]
const warnings = []
const trackedLargeUiFiles = new Map([
  ["src/App.tsx", "cockpit shell still owns modal composition and command bar wiring"],
  ["src/hello-onboarding/HelloOnboarding.tsx", "first-run onboarding combines gate logic, video controls, and boot animation"],
  ["external-surfaces/journal-surface-v2/journal-model.ts", "journal vocabulary and projection model are awaiting shared runtime schema split"],
  ["external-surfaces/settings-dialog/SettingsDialogContent.tsx", "settings tabs remain in one migrated surface until tab extraction"],
  ["external-surfaces/start-modal-shared/resumePolicySurface.tsx", "resume policy editor pending smaller control extraction"],
])
function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = fs.statSync(full)
    if (stat.isDirectory()) {
      if (["node_modules", "dist", ".git"].includes(entry)) continue
      walk(full, files)
    } else if (/\.(ts|tsx)$/.test(entry)) files.push(full)
  }
  return files
}
for (const file of roots.flatMap((rootDir) => walk(path.join(root, rootDir)))) {
  const rel = path.relative(root, file).replaceAll(path.sep, "/")
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).length
  const isModel = rel.includes("Model.ts") || rel.includes("model/") || rel.endsWith(".ts")
  const preferred = isModel ? 180 : 180
  const hardWarning = isModel ? 500 : 350
  if (lines > hardWarning) warnings.push({ rel, lines, preferred, hardWarning })
}
const warningPaths = new Set(warnings.map((warning) => warning.rel))
const untrackedWarnings = warnings.filter((warning) => !trackedLargeUiFiles.has(warning.rel))
const staleTrackedWarnings = [...trackedLargeUiFiles.keys()].filter((rel) => !warningPaths.has(rel))
if (warnings.length) {
  console.log("Tracked large UI file exceptions:")
  for (const warning of warnings) {
    const reason = trackedLargeUiFiles.get(warning.rel) ?? "untracked"
    console.log(`- ${warning.rel}: ${warning.lines} lines; preferred ${warning.preferred}, hard warning ${warning.hardWarning}; ${reason}`)
  }
}
if (untrackedWarnings.length || staleTrackedWarnings.length) {
  console.error("Large UI file check failed:")
  for (const warning of untrackedWarnings) {
    console.error(`- untracked large file: ${warning.rel} (${warning.lines} lines)`)
  }
  for (const rel of staleTrackedWarnings) {
    console.error(`- stale large-file exception, remove it from trackedLargeUiFiles: ${rel}`)
  }
  process.exitCode = 1
} else {
  console.log("Large UI file check OK")
}
