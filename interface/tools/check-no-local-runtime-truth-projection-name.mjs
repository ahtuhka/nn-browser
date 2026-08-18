import fs from "node:fs"
import path from "node:path"
const root = process.cwd()
const violations = []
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
for (const file of walk(path.join(root, "src/model"))) {
  const rel = path.relative(root, file).replaceAll(path.sep, "/")
  const source = fs.readFileSync(file, "utf8")
  if (/type\s+RuntimeTruthProjection\b|interface\s+RuntimeTruthProjection\b/.test(source)) violations.push(`${rel}: model must not declare local RuntimeTruthProjection`)
  if (/selectRuntimeTruthProjection\b/.test(source)) violations.push(`${rel}: model selector must expose CockpitRuntimeViewProjection`)
}
if (fs.existsSync(path.join(root, "src/model/runtimeTruthProjection.ts"))) violations.push("src/model/runtimeTruthProjection.ts must not exist")
if (!fs.existsSync(path.join(root, "src/model/cockpitRuntimeViewProjection.ts"))) violations.push("CockpitRuntimeViewProjection model is missing")
if (!fs.existsSync(path.join(root, "src/ports/runtimeTruthProjection.ts"))) violations.push("canonical runtime truth boundary port is missing")
if (violations.length) { console.error("Runtime truth projection naming violations:"); for (const v of violations) console.error(`- ${v}`); process.exit(1) }
console.log("Runtime truth projection naming OK")
