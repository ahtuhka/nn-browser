import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import process from "node:process"

const root = process.cwd()
const desktopRoot = path.join(root, "code")
const forbidden = [
  path.join(root, "..", "artifacts"),
  path.join(desktopRoot, "artifacts"),
  path.join(desktopRoot, "electron-dist-clean"),
  path.join(desktopRoot, "electron-builder.fresh.config.cjs"),
  path.join(desktopRoot, "release-desktop-promotion.json"),
  path.join(desktopRoot, "release-staging"),
  path.join(desktopRoot, "prototypes", "crm2-funnel-lab", "vite.stdout.log"),
  path.join(desktopRoot, "prototypes", "crm2-funnel-lab", "vite.stderr.log"),
  path.join(desktopRoot, "node_modules", ".pnpm"),
  path.join(root, "interface", "node_modules", ".pnpm"),
]

for (const name of existsSync(desktopRoot) ? readdirSync(desktopRoot) : []) {
  if (name.startsWith("release-desktop-")) forbidden.push(path.join(desktopRoot, name))
}

const findings = forbidden.filter(existsSync).map((entry) => path.relative(root, entry).replaceAll("\\", "/"))
if (findings.length) {
  console.error("Stale or duplicated build outputs violate BUILD_OUTPUT_RETENTION.md:")
  for (const finding of findings) console.error(`- ${finding}`)
  process.exit(1)
}

console.log("Build output retention check OK")
