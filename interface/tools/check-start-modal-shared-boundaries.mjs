import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const requiredSharedFiles = [
  "external-surfaces/start-modal-shared/candidateProfileModel.ts",
  "external-surfaces/start-modal-shared/filterSettingsModel.ts",
  "external-surfaces/start-modal-shared/filterRulesDraft.ts",
  "external-surfaces/start-modal-shared/hhSourceInputAdapter.ts",
  "external-surfaces/start-modal-shared/hhSourceInputSignatures.ts",
  "external-surfaces/start-modal-shared/resumePolicyModel.ts",
  "external-surfaces/start-modal-shared/sourceImportDraft.ts",
  "external-surfaces/start-modal-shared/sourceInputModel.ts",
  "external-surfaces/start-modal-shared/startModalConstants.ts",
  "external-surfaces/start-modal-shared/StartModalHost.tsx",
  "external-surfaces/start-modal-shared/SourceStep.tsx",
  "external-surfaces/start-modal-shared/ProfileStep.tsx",
  "external-surfaces/start-modal-shared/FiltersStep.tsx",
  "external-surfaces/start-modal-shared/ResumeStep.tsx",
  "external-surfaces/start-modal-shared/AiConsentStep.tsx",
  "external-surfaces/start-modal-shared/FinalStep.tsx",
  "external-surfaces/start-modal-shared/AppleTimePicker.tsx",
  "external-surfaces/start-modal-shared/startModalCommonModel.ts",
  "external-surfaces/start-modal-shared/resumePolicyOperations.ts",
  "external-surfaces/start-modal-shared/start-modal-base.css",
]

const perModeModels = [
  "external-surfaces/start-modal-for-collect/startModalForCollectModel.ts",
  "external-surfaces/start-modal-for-collect-plus-process/startModalForCollectPlusProcessModel.ts",
  "external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel.ts",
]

const perModeSurfaces = [
  "external-surfaces/start-modal-for-collect/StartModalForCollect.tsx",
  "external-surfaces/start-modal-for-collect-plus-process/StartModalForCollectPlusProcess.tsx",
  "external-surfaces/start-modal-for-collect-plus-process-plus-respond/StartModalForCollectPlusProcessPlusRespond.tsx",
]

const missing = requiredSharedFiles.filter((file) => !fs.existsSync(path.join(root, file)))
if (missing.length) {
  console.error("Missing shared start-modal boundary files:")
  for (const file of missing) console.error(`- ${file}`)
  process.exit(1)
}

const forbiddenPerModeBlocks = [
  "/* START: source import model */",
  "/* START: employer and keyword filters */",
  "export type SourceInput = {",
  "export type CandidateProfileSnapshot = {",
  "export type EmployerFilterRules = {",
  "export type SavedFilterSettingsSnapshot = {",
  "export type ResumeCandidate = {",
]

const violations = []
for (const rel of perModeModels) {
  const source = fs.readFileSync(path.join(root, rel), "utf8")
  for (const marker of forbiddenPerModeBlocks) {
    if (source.includes(marker)) violations.push(`${rel} still owns shared model block: ${marker}`)
  }
}

const forbiddenPerModeUi = [
  "const FOCUSABLE_SELECTOR",
  "function SourceStep(",
  "function ProfileStep(",
  "function FiltersStep(",
  "function ResumeStep(",
  "function AiConsentStep(",
  "function FinalStep(",
  "function AppleTimePicker(",
  "function TimeWheel(",
]
for (const rel of perModeSurfaces) {
  const source = fs.readFileSync(path.join(root, rel), "utf8")
  for (const marker of forbiddenPerModeUi) {
    if (source.includes(marker)) violations.push(`${rel} still owns shared UI block: ${marker}`)
  }
}

const allowedHhSourceParsingFiles = new Set([
  "external-surfaces/start-modal-shared/hhSourceInputAdapter.ts",
  "external-surfaces/start-modal-shared/hhSourceInputSignatures.ts",
])
const sourceParsingLeakPatterns = [
  { pattern: /\.pathname\.match\(/, label: "URL pathname regex parsing" },
  { pattern: /\bhh\\\.ru\\\/employer\\\//, label: "inline hh.ru employer URL regex" },
  { pattern: /\/\^?\\\/vacancy\\\/\\\(\d/, label: "inline hh.ru vacancy path regex" },
]
for (const rel of walk(["src", "external-surfaces"])) {
  const normalized = rel.replaceAll(path.sep, "/")
  if (allowedHhSourceParsingFiles.has(normalized)) continue
  const source = fs.readFileSync(path.join(root, rel), "utf8")
  for (const { pattern, label } of sourceParsingLeakPatterns) {
    if (pattern.test(source)) violations.push(`${normalized} owns ${label}; use start-modal-shared/hhSourceInputAdapter instead`)
  }
}

if (violations.length) {
  console.error("Start modal shared boundary violations:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log("Start modal shared boundaries OK")

function walk(dirs) {
  const out = []
  for (const dir of dirs) collect(dir, out)
  return out
}

function collect(dir, out) {
  const fullDir = path.join(root, dir)
  if (!fs.existsSync(fullDir)) return
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (["dist", "node_modules"].includes(entry.name)) continue
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(rel, out)
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(rel)
    }
  }
}
