import fs from "node:fs"
import path from "node:path"

/*
  Панель NN занимает 45% ширины окна. Единицы вьюпорта (vw/vh/dvw/svw) внутри неё
  меряют ОКНО, а не панель, — ровно та же ошибка, что и @media по вьюпорту, только
  другим синтаксисом. При окне 1440 панель равна 648, а 3vw даёт 43 пикселя.

  Правильная единица — cqi/cqb (размер контейнера). Контейнеры уже объявлены:
  nn-native-panel, nn-command-bar, candidate-crm, candidate-crm2.

  Проверяются только поверхности, которые действительно рендерятся внутри панели.
  Поверхности на всё окно (CRM1, диалоги оболочки) в списке отсутствуют — там vw
  корректен и трогать его не нужно.
*/

const root = process.cwd()

// Файлы, чьи поверхности живут внутри 45%-й панели.
const PANEL_SURFACES = [
  "src/index.css",
  "../code/src/ui/electron/candidate-crm2.css",
]

// Запрещены только ГОРИЗОНТАЛЬНЫЕ доли вьюпорта. Панель узкая по ширине (45%),
// но во всю высоту окна — поэтому vh/dvh внутри неё честны, а vw врёт втрое.
// Ровно 100vw/100dvw разрешены: «вся ширина окна» — законное понятие для body и
// для полноэкранных оверлеев, которые действительно занимают окно.
const VIEWPORT_UNIT = /(?<![\w.-])(\d*\.?\d+)(vw|svw|lvw|dvw)(?![\w-])/g

const violations = []
for (const relative of PANEL_SURFACES) {
  const file = path.join(root, relative)
  if (!fs.existsSync(file)) continue
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/)
  lines.forEach((line, index) => {
    const trimmed = line.trimStart()
    if (trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("//")) return
    for (const match of line.matchAll(VIEWPORT_UNIT)) {
      if (Number(match[1]) === 100) continue
      violations.push(`${relative}:${index + 1}: ${match[0]} — доля ОКНА, а не панели; используйте cqi/cqb`)
    }
  })
}

// Контейнеры, на которые опираются cqi, должны существовать.
const shellCss = fs.readFileSync(path.join(root, "../code/src/ui/electron/desktop.css"), "utf8")
for (const container of ["container: nn-native-panel / inline-size", "container: nn-command-bar / inline-size"]) {
  if (!shellCss.includes(container)) violations.push(`desktop.css: пропал именованный контейнер (${container})`)
}
const crm2Css = fs.readFileSync(path.join(root, "../code/src/ui/electron/candidate-crm2.css"), "utf8")
if (!crm2Css.includes("container: candidate-crm2 / inline-size")) {
  violations.push("candidate-crm2.css: пропал именованный контейнер candidate-crm2")
}

if (violations.length) {
  console.error("Единицы вьюпорта внутри панели:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}
console.log("Panel container units OK")
