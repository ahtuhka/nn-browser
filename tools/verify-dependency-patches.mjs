import { createRequire } from "node:module"
import { readdirSync } from "node:fs"
import path from "node:path"
import process from "node:process"

const require = createRequire(import.meta.url)
const store = path.join(process.cwd(), "node_modules", ".pnpm")
const versions = ["1.1.16", "2.1.2"]

for (const version of versions) {
  const packageDirectory = readdirSync(store).find((entry) => entry.startsWith(`brace-expansion@${version}_`))
  if (!packageDirectory) throw new Error(`patched_brace_expansion_missing:${version}`)
  const expand = require(path.join(store, packageDirectory, "node_modules", "brace-expansion"))
  const ordinary = expand("file.{js,ts}")
  if (ordinary.join(",") !== "file.js,file.ts") throw new Error(`patched_brace_expansion_regression:${version}`)
  const hostile = "{a,b}".repeat(17)
  const bounded = expand(hostile)
  if (bounded.length !== 1 || bounded[0] !== hostile) throw new Error(`patched_brace_expansion_unbounded:${version}`)
}

console.log("Patched brace-expansion versions are installed, bounded, and preserve ordinary build globs.")
