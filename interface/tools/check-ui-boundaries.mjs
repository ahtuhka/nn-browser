import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const forbiddenRuntimeDir = path.join(root, "src", "runtime")
const importRe = /(?:import|export)\s+(?:type\s+)?(?:[^"']*?from\s+)?["']([^"']+)["']/g
const tsFiles = []

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue
      walk(full)
      continue
    }
    if (/\.(ts|tsx)$/.test(entry)) tsFiles.push(full)
  }
}

function rel(file) {
  return path.relative(root, file).replaceAll(path.sep, "/")
}

function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith(".")) return specifier
  return path.normalize(path.join(path.dirname(fromFile), specifier)).replaceAll(path.sep, "/")
}

function isWithin(file, prefix) {
  return rel(file).startsWith(prefix)
}

const violations = []
if (existsSync(forbiddenRuntimeDir)) {
  violations.push("src/runtime must not exist in the interface package")
}

walk(path.join(root, "src"))
walk(path.join(root, "external-surfaces"))

for (const file of tsFiles) {
  const source = readFileSync(file, "utf8")
  const fileRel = rel(file)
  for (const match of source.matchAll(importRe)) {
    const specifier = match[1]
    const resolved = resolveImport(file, specifier)

    if (specifier.includes("/runtime/") || specifier === "src/runtime" || resolved.includes("/src/runtime/")) {
      violations.push(`${fileRel} imports forbidden runtime path: ${specifier}`)
    }

    if (isWithin(file, "src/model/") && resolved.includes("/src/adapters/")) {
      violations.push(`${fileRel} imports adapter from model: ${specifier}`)
    }

    const isPureUi = isWithin(file, "src/shared-ui/") || isWithin(file, "src/hello-onboarding/") || isWithin(file, "external-surfaces/")
    if (isPureUi && (resolved.includes("/src/adapters/") || resolved.includes("/src/ports/"))) {
      violations.push(`${fileRel} imports app wiring from pure UI: ${specifier}`)
    }
  }
}

if (violations.length) {
  console.error("UI boundary violations:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log("UI boundaries OK")
