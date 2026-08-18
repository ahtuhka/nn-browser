import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

/*
  Прогоняет ВСЕ проверки интерфейса и печатает полный отчёт.

  Зачем отдельный прогонщик: раньше verify:ui был цепочкой `&&`, поэтому первая
  упавшая проверка глушила все последующие. При падении седьмой из двадцати одной
  человек видел одну ошибку и считал, что это вся картина. Здесь падение проверки
  фиксируется и прогон продолжается — отчёт всегда полный.
*/

const root = process.cwd()
const toolsDir = path.join(root, "tools")

// Порядок: сначала дешёвые структурные проверки, потом дорогой typecheck.
const CHECKS = [
  "check-ui-boundaries.mjs",
  "check-spec-vocabulary.mjs",
  "check-ui-contract-registry.mjs",
  "check-visible-text-traceability.mjs",
  "check-final-laboratory-seal.mjs",
  "check-ui-sanity-contracts.mjs",
  "check-visual-consistency.mjs",
  "check-runtime-boundary-mappers.mjs",
  "check-capability-flag-names.mjs",
  "check-release-verdict-values.mjs",
  "check-display-reason-code-coverage.mjs",
  "check-no-local-runtime-truth-projection-name.mjs",
  "check-large-ui-files.mjs",
  "check-start-modal-shared-boundaries.mjs",
  "check-micro-regression-contracts.mjs",
  "check-settings-theme-coverage.mjs",
  "check-no-user-facing-dev-copy.mjs",
  "check-z-index-scale.mjs",
  "check-product-primitives.mjs",
  "check-clean-ui-vocabulary.mjs",
  "check-color-contrast.mjs",
  "check-panel-container-units.mjs",
  "check-native-window-theme.mjs",
]

const missing = CHECKS.filter((file) => !fs.existsSync(path.join(toolsDir, file)))
if (missing.length) {
  console.error("Проверка объявлена в run-all-checks, но файла нет:")
  for (const file of missing) console.error(`- tools/${file}`)
  process.exit(1)
}

const results = []
for (const file of CHECKS) {
  const run = spawnSync(process.execPath, [path.join(toolsDir, file)], { cwd: root, encoding: "utf8" })
  const ok = run.status === 0
  results.push({ file, ok, output: `${run.stdout ?? ""}${run.stderr ?? ""}`.trimEnd() })
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${file.replace(/^check-|\.mjs$/g, "")}\n`)
}

const typecheck = spawnSync(
  process.execPath,
  [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-b"],
  { cwd: root, encoding: "utf8" },
)
const typecheckOk = typecheck.status === 0
results.push({ file: "typecheck", ok: typecheckOk, output: `${typecheck.stdout ?? ""}${typecheck.stderr ?? ""}`.trimEnd() })
process.stdout.write(`${typecheckOk ? "PASS" : "FAIL"}  typecheck\n`)

const failed = results.filter((result) => !result.ok)
console.log("")
console.log(`Итог: ${results.length - failed.length} из ${results.length} зелёные.`)
if (!failed.length) process.exit(0)

console.error("")
console.error("=== ПОДРОБНОСТИ ПАДЕНИЙ ===")
for (const result of failed) {
  console.error("")
  console.error(`--- ${result.file}`)
  console.error(result.output || "(без вывода)")
}
process.exit(1)
