import fs from "node:fs"
import path from "node:path"
const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), "utf8")
const source = read("src/model/capabilities.ts")
const required = [
  "cap.collect.enabled",
  "cap.ai_processing.enabled",
  "cap.response_submit.enabled",
  "cap.native_test_answering.enabled",
  "cap.followup_letter_attachment.enabled",
  "cap.resume_upkeep.enabled",
  "cap.companion_ai.enabled",
  "cap.market_intelligence.enabled",
  "cap.live_smoke.enabled",
  "cap.harness.enabled",
]
const violations = []
for (const flag of required) if (!source.includes(flag)) violations.push(`missing capability flag: ${flag}`)
for (const blocked of ["follow_up_letter", "supportedCapabilityFlags", "CapabilityFlags =", "response_submit: true"]) {
  if (source.includes(blocked)) violations.push(`blocked capability authority found: ${blocked}`)
}
if (!source.includes("CapabilityFlagState") || !source.includes("CockpitCapabilityView")) violations.push("capabilities must expose canonical state/view split")
if (violations.length) { console.error("Capability flag violations:"); for (const v of violations) console.error(`- ${v}`); process.exit(1) }
console.log("Capability flag names OK")
