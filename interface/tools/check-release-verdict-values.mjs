import fs from "node:fs"
import path from "node:path"
const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), "utf8")
const readiness = read("src/model/readiness.ts")
const projection = read("src/model/cockpitRuntimeViewProjection.ts")
const required = ["not_ready", "ready_for_collect", "ready_for_ai_processing", "ready_for_full_response", "ready_with_limited_scope"]
const violations = []
for (const level of required) if (!readiness.includes(`"${level}"`)) violations.push(`missing ReleaseVerdictLevel: ${level}`)
if (readiness.includes('status: "not_ready" | "ready"') || projection.includes("readinessStatus")) violations.push("binary readinessStatus must not be used")
if (!projection.includes("releaseVerdict: ReleaseVerdict")) violations.push("CockpitRuntimeViewProjection must carry releaseVerdict")
if (violations.length) { console.error("Release verdict violations:"); for (const v of violations) console.error(`- ${v}`); process.exit(1) }
console.log("Release verdict values OK")
