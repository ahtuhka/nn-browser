import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const scanRoots = ["src", "external-surfaces"]
const rootFiles = ["index.html", "settings-dialog.html", "start-modal-for-collect-plus-process-plus-respond.html"]
const extensions = new Set([".ts", ".tsx", ".js", ".jsx", ".json", ".md", ".css", ".html"])

const rx = (parts, flags = "i") => new RegExp(parts.join(""), flags)
const forbidden = [
  { pattern: rx(["\\b", "m", "ock", "\\b"]), reason: "use fixture / RuntimeTruthProjection vocabulary instead of blocked test double wording" },
  { pattern: rx(["\\b", "d", "emo", "\\b"]), reason: "use preview or fixture vocabulary instead of showcase wording" },
  { pattern: rx(["manual", "_", "attention"]), reason: "use manual_response / Нужно внимание vocabulary" },
  { pattern: rx(["manual", "_", "queue"]), reason: "use attention_required / Нужно внимание vocabulary" },
  { pattern: /ручн[а-яё]+ очеред/i, reason: "user-facing manual-response copy should use Нужно внимание" },
  { pattern: rx(["\\b", "limit", "24", "h", "\\b"]), reason: "use dailyResponseLimit" },
  { pattern: rx(["\\b", "duplicate", "Policy", "\\b"]), reason: "use duplicateResponsePolicy or duplicateProcessingPolicy" },
  { pattern: /\bProductRunMode\b/, reason: "use RunMode" },
  { pattern: /selectCockpitProjection/, reason: "use selectCockpitRuntimeViewProjection" },
  { pattern: /createMockCockpitUiState/, reason: "use createCockpitUiState" },
  { pattern: rx(["m", "ock", "Runtime"]), reason: "use RuntimeTruthProjection boundary / fixture vocabulary" },
  { pattern: rx(["UI", "-", "only"]), reason: "use product UI vocabulary" },
  { pattern: /Лимит откликов за 24 часа/, reason: "use Лимит откликов в сутки" },
  { pattern: /RuntimeStore/, reason: "avoid internal RuntimeStore as visible/user-facing vocabulary" },
  { pattern: /readiness gates|capability flags/i, reason: "use Russian readiness/capability copy in UI" },
]

const requiredTexts = [
  "Только сбор",
  "Сбор + Анализ",
  "Сбор + Анализ + Отклик",
  "Повторы вакансий",
  "Режим отклика",
  "Лимит откликов в сутки",
  "Нужно внимание",
  "Как прошла сессия",
  "Анализ рынка",
  "Профиль vs рынок",
  "Рекомендации",
  "RuntimeTruthProjection",
  "DraftRunSettings",
  "RuntimeCommandEnvelope",
]

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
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

function rel(file) {
  return path.relative(root, file).replaceAll(path.sep, "/")
}

const files = [
  ...scanRoots.flatMap((scanRoot) => walk(path.join(root, scanRoot))),
  ...rootFiles.map((file) => path.join(root, file)).filter((file) => statSafe(file)?.isFile()),
]
const violations = []
const corpus = []

function statSafe(file) {
  try { return statSync(file) } catch { return null }
}

for (const file of files) {
  const source = readFileSync(file, "utf8")
  const fileRel = rel(file)
  corpus.push(source)
  for (const { pattern, reason } of forbidden) {
    if (pattern.test(source)) violations.push(`${fileRel}: ${reason} (${pattern})`)
  }

  if (fileRel.includes("results-table/ResultsTableView.tsx") && /ручн[а-яё]+ очеред/i.test(source)) {
    violations.push(`${fileRel}: Results UI must say Нужно внимание instead of ручная очередь`)
  }
}

const all = corpus.join("\n")
for (const text of requiredTexts) {
  if (!all.includes(text)) violations.push(`required spec vocabulary not found: ${text}`)
}

const startFlow = readFileSync(path.join(root, "src/model/startFlowContracts.ts"), "utf8")
const collectMatch = /collect:\s*{[\s\S]*?slideOrder:\s*\[([\s\S]*?)\]/.exec(startFlow)?.[1] ?? ""
const processMatch = /collect_plus_process:\s*{[\s\S]*?slideOrder:\s*\[([\s\S]*?)\]/.exec(startFlow)?.[1] ?? ""
const respondMatch = /collect_plus_process_plus_respond:\s*{[\s\S]*?slideOrder:\s*\[([\s\S]*?)\]/.exec(startFlow)?.[1] ?? ""
const countSlides = (body) => [...body.matchAll(/"[a-z_]+"/g)].length
if (countSlides(collectMatch) !== 3) violations.push("collect StartFlow must have exactly 3 slides")
if (countSlides(processMatch) !== 7) violations.push("collect_plus_process StartFlow must have exactly 7 slides")
if (countSlides(respondMatch) !== 7) violations.push("collect_plus_process_plus_respond StartFlow must have exactly 7 slides")
if (!respondMatch.includes("response_policy_and_schedule_settings")) violations.push("respond StartFlow must combine response policy and schedule settings into one slide")

if (violations.length) {
  console.error("Spec vocabulary violations:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log("Spec vocabulary OK")
