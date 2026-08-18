import fs from "node:fs"
import path from "node:path"

/*
  Цвета шапки нативного окна заданы литералами в electron/main.ts. Это неизбежно:
  главный процесс выполняется до и вне рендерера и физически не может прочитать CSS.
  Литералы там — не ошибка. Ошибкой будет расхождение с дизайн-системой: поменяется
  --nn-surface, шапка останется прежней, и наверху экрана появится шов высотой 41px.

  Проверка сверяет копию с оригиналом. Сегодня все шесть значений совпадают.
*/

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), "utf8")
const tokensCss = read("external-surfaces/product-design-system.css")
const mainTs = read("../code/electron/main.ts")
const shellCss = read("../code/src/ui/electron/desktop.css")

const blockOf = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(tokensCss)
  return match ? match[1] : ""
}
const tokenValue = (block, name) => {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})`).exec(block)
  return match ? match[1].toLowerCase() : null
}

const light = blockOf(":root")
const dark = blockOf(':root[data-theme="dark"]')

const themeBlock = /NATIVE_WINDOW_THEME\s*=\s*\{([\s\S]*?)\}\s*as const/.exec(mainTs)
const violations = []
if (!themeBlock) {
  violations.push("electron/main.ts: не найден NATIVE_WINDOW_THEME")
} else {
  const readSide = (side) => {
    const match = new RegExp(`${side}:\\s*\\{([^}]*)\\}`).exec(themeBlock[1])
    return match ? match[1] : ""
  }
  const literal = (side, key) => {
    const match = new RegExp(`${key}:\\s*"(#[0-9a-fA-F]{3,8})"`).exec(readSide(side))
    return match ? match[1].toLowerCase() : null
  }

  const expectations = [
    ["light", "background", tokenValue(light, "--nn-bg"), "--nn-bg"],
    ["light", "overlay", tokenValue(light, "--nn-surface"), "--nn-surface"],
    ["light", "symbols", tokenValue(light, "--nn-text"), "--nn-text"],
    ["dark", "background", tokenValue(dark, "--nn-bg"), "--nn-bg"],
    ["dark", "overlay", tokenValue(dark, "--nn-surface"), "--nn-surface"],
    ["dark", "symbols", tokenValue(dark, "--nn-text"), "--nn-text"],
  ]
  for (const [side, key, expected, token] of expectations) {
    const actual = literal(side, key)
    if (!expected) violations.push(`продукт-токен ${token} не найден для темы ${side}`)
    else if (actual !== expected) {
      violations.push(`NATIVE_WINDOW_THEME.${side}.${key} = ${actual ?? "(нет)"}, а ${token} = ${expected}`)
    }
  }
}

// Высота оверлея заголовка — вторая копия того же числа.
const overlayHeight = /setTitleBarOverlay\(\{[^}]*height:\s*(\d+)/.exec(mainTs)
const stripHeight = /--browser-tab-strip-height:\s*(\d+)px/.exec(shellCss)
if (!overlayHeight) violations.push("electron/main.ts: не найдена высота titleBarOverlay")
else if (!stripHeight) violations.push("desktop.css: не найден --browser-tab-strip-height")
else if (overlayHeight[1] !== stripHeight[1]) {
  violations.push(`высота titleBarOverlay ${overlayHeight[1]}px не совпадает с --browser-tab-strip-height ${stripHeight[1]}px`)
}

if (violations.length) {
  console.error("Тема нативного окна разошлась с дизайн-системой:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}
console.log("Native window theme OK")
