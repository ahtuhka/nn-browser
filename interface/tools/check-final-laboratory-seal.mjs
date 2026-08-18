import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const scanRoots = ["src", "external-surfaces", "tools"]
const rootFiles = ["index.html", "settings-dialog.html", "start-modal-for-collect-plus-process-plus-respond.html", "package.json"]
const extensions = new Set([".ts", ".tsx", ".js", ".jsx", ".json", ".css", ".html"])
const violations = []

const rx = (parts, flags = "i") => new RegExp(parts.join(""), flags)
const forbiddenPathTokens = [rx(["local", "-", "preview"]), rx(["proto", "type", "-design-system"]), rx(["m", "ock"]), rx(["d", "emo"]), rx(["UI", "-", "only"])]
const forbiddenSourceTokens = [
  rx(["local", "Preview"]),
  rx(["Local", "Preview"], ""),
  rx(["local", "_", "preview"]),
  rx(["local", "-", "preview"]),
  rx(["proto", "type", "-design-system"]),
  rx(["\\b", "m", "ock", "\\b"]),
  rx(["\\b", "d", "emo", "\\b"]),
  rx(["manual", "AttentionRows"], ""),
  rx(["manual", "_", "attention"]),
  rx(["manual", "_", "queue"]),
  /ручн[а-яё]+ очеред/i,
]

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const rel = path.relative(root, full).replaceAll(path.sep, "/")
    for (const pattern of forbiddenPathTokens) {
      if (pattern.test(rel)) violations.push(`forbidden path token ${pattern}: ${rel}`)
    }
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (["node_modules", "dist", ".git"].includes(entry)) continue
      walk(full, files)
    } else if (extensions.has(path.extname(entry))) {
      files.push(full)
    }
  }
  return files
}

const files = [
  ...scanRoots.flatMap((dir) => walk(path.join(root, dir))),
  ...rootFiles.map((file) => path.join(root, file)),
]
for (const file of files) {
  const rel = path.relative(root, file).replaceAll(path.sep, "/")
  const source = readFileSync(file, "utf8")
  for (const pattern of forbiddenSourceTokens) {
    if (pattern.test(source)) violations.push(`${rel}: forbidden source token ${pattern}`)
  }
}

const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
for (const script of ["check:ui-contracts", "check:visible-text", "check:laboratory-seal"]) {
  if (!packageJson.scripts?.[script]) violations.push(`package script missing: ${script}`)
}
// verify:ui больше не цепочка `&&`: она глушила все проверки после первой упавшей.
// Теперь это прогонщик, и печать лаборатории обязана быть в его списке.
if (!packageJson.scripts?.["verify:ui"]?.includes("run-all-checks.mjs")) {
  violations.push("verify:ui must run tools/run-all-checks.mjs so a single failure cannot hide the rest")
}
const runnerSource = readFileSync(path.join(root, "tools", "run-all-checks.mjs"), "utf8")
for (const check of ["check-final-laboratory-seal.mjs", "check-visible-text-traceability.mjs", "check-ui-contract-registry.mjs", "check-color-contrast.mjs"]) {
  if (!runnerSource.includes(check)) violations.push(`run-all-checks must include ${check}`)
}

if (violations.length) {
  console.error("Final laboratory seal violations:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}
console.log("Final laboratory seal OK")
