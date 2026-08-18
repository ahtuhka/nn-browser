import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const matrix = readFileSync(path.join(root, "src/model/visibleTextTraceabilityMatrix.ts"), "utf8")
const scanRoots = ["src", "external-surfaces"]
const extensions = new Set([".ts", ".tsx", ".css", ".html"])

const requiredVisibleTexts = [
  "Старт",
  "Пауза",
  "Сбросить",
  "Только сбор",
  "Сбор + Анализ",
  "Сбор + Анализ + Отклик",
  "Сбор",
  "Аналитика",
  "Отклики",
  "Повторы вакансий",
  "Режим отклика",
  "Лимит откликов в сутки",
  "Профиль",
  "Фильтры",
  "Режим работы",
  "Результаты",
  "Настройки",
  "Нужно внимание",
  "Данные и хранение",
  "Журнал",
  "Как прошла сессия",
  "Анализ рынка",
  "Итоги",
  "Профиль vs рынок",
  "Рекомендации",
]

const rx = (parts, flags = "i") => new RegExp(parts.join(""), flags)
const forbiddenVisibleTexts = [
  rx(["Руч", "ная очеред", "ь"]),
  rx(["manual", " queue"]),
  rx(["manual", "_", "queue"]),
  rx(["manual", "_", "attention"]),
  rx(["UI", "-", "only"]),
  /локальный предпросмотр/i,
  rx(["local", " preview"]),
  rx(["proto", "type"]),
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

const corpus = scanRoots.flatMap((dir) => walk(path.join(root, dir))).map((file) => readFileSync(file, "utf8")).join("\n")
const violations = []
for (const text of requiredVisibleTexts) {
  if (!matrix.includes(`visibleText: "${text}"`)) violations.push(`visible text traceability row missing: ${text}`)
  if (!corpus.includes(text)) violations.push(`visible text not found in implementation corpus: ${text}`)
}
for (const pattern of forbiddenVisibleTexts) {
  if (pattern.test(corpus)) violations.push(`forbidden visible/code vocabulary found: ${pattern}`)
}

if (!matrix.includes("canonicalContract") || !matrix.includes("spec:")) {
  violations.push("visibleTextTraceabilityMatrix rows must include canonicalContract and spec fields")
}

if (violations.length) {
  console.error("Visible text traceability violations:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}
console.log("Visible text traceability OK")
