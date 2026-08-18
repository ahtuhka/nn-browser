import fs from "node:fs"
import path from "node:path"
const root = process.cwd()
const source = fs.readFileSync(path.join(root, "src/model/resultsExportSchema.ts"), "utf8")
const union = /export type DisplayReasonCode =([\s\S]*?)export const DISPLAY_REASON_LABELS/.exec(source)?.[1] ?? ""
const labels = /export const DISPLAY_REASON_LABELS[\s\S]*?Object\.freeze\(\{([\s\S]*?)\}\)/.exec(source)?.[1] ?? ""
const codes = [...union.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1])
const labelKeys = [...labels.matchAll(/\b([a-z0-9_]+):\s*"/g)].map((m) => m[1])
const violations = []
for (const code of codes) if (!labelKeys.includes(code)) violations.push(`DisplayReasonCode missing label: ${code}`)
for (const key of labelKeys) if (!codes.includes(key)) violations.push(`DISPLAY_REASON_LABELS has non-union key: ${key}`)
for (const forbidden of ["mode_not_collect_plus_process_plus_respond", "response_safety_denied", "submit_control_not_scoped", "planned_action_ready"]) {
  if (source.includes(forbidden)) violations.push(`forbidden internal reason code leaked to UI DisplayReasonCode: ${forbidden}`)
}
if (violations.length) { console.error("Display reason coverage violations:"); for (const v of violations) console.error(`- ${v}`); process.exit(1) }
console.log("Display reason code coverage OK")
