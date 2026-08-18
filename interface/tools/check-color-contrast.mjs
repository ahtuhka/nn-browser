import fs from "node:fs"
import path from "node:path"

/*
  Считает контраст по WCAG 2.x для ролей дизайн-системы и для акцентов этажей
  левой рейки. Ни одна из прежних двадцати проверок цвет не измеряла, а это
  интерфейс, в котором человек сидит часами.

  Пороги:
    текст          4.50 (WCAG 1.4.3 AA)
    крупный текст  3.00
    графика/фокус  3.00 (WCAG 1.4.11)

  Отключённый текст (--nn-text-disabled) выведен из-под требований 1.4.3
  (исключение для неактивных элементов) и здесь не проверяется.
*/

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), "utf8")

const srgbToLin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const linToSrgb = (c) => { const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(v * 255))) }
const parseHex = (value) => {
  let hex = value.trim().replace("#", "")
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("")
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null
  return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
}
const toHex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`

const linToOklab = ([R, G, B]) => {
  const r = srgbToLin(R), g = srgbToLin(G), b = srgbToLin(B)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ]
}
const oklabToRgb = ([L, a, bb]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * bb) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * bb) ** 3
  const s = (L - 0.0894841775 * a - 1.2914855480 * bb) ** 3
  return [
    linToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ]
}
const mixOklab = (a, b, ratio) => {
  const A = linToOklab(parseHex(a)), B = linToOklab(parseHex(b))
  return toHex(oklabToRgb([0, 1, 2].map((i) => A[i] * ratio + B[i] * (1 - ratio))))
}
const luminance = (hex) => {
  const [r, g, b] = parseHex(hex)
  return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b)
}
const contrast = (a, b) => {
  const la = luminance(a), lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// --- разбор токенов дизайн-системы -----------------------------------------
const tokensCss = read("external-surfaces/product-design-system.css")
const blockOf = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(tokensCss)
  return match ? match[1] : ""
}
const parseTokens = (block) => {
  const map = new Map()
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) map.set(m[1], m[2].trim())
  return map
}
const lightTokens = parseTokens(blockOf(":root"))
const darkTokens = new Map([...lightTokens, ...parseTokens(blockOf(':root[data-theme="dark"]'))])

const resolve = (name, tokens, depth = 0) => {
  if (depth > 8) return null
  const raw = tokens.get(name)
  if (!raw) return null
  const direct = parseHex(raw)
  if (direct) return toHex(direct)
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(raw)
  if (ref) return resolve(ref[1], tokens, depth + 1)
  return null
}

const failures = []
const check = (label, fg, bg, threshold) => {
  if (!fg || !bg) return
  const ratio = contrast(fg, bg)
  if (ratio < threshold) {
    failures.push(`${label}: ${fg} на ${bg} даёт ${ratio.toFixed(2)}:1, нужно ${threshold.toFixed(2)}:1`)
  }
}

for (const [themeName, tokens] of [["светлая", lightTokens], ["тёмная", darkTokens]]) {
  const surface = resolve("--nn-surface", tokens)
  const bg = resolve("--nn-bg", tokens)

  for (const role of ["--nn-text", "--nn-text-strong", "--nn-text-muted", "--nn-text-faint"]) {
    check(`${themeName} ${role} на --nn-surface`, resolve(role, tokens), surface, 4.5)
    check(`${themeName} ${role} на --nn-bg`, resolve(role, tokens), bg, 4.5)
  }

  // Акцент в текстовой роли и его подложка.
  check(`${themeName} --nn-action на --nn-surface`, resolve("--nn-action", tokens), surface, 4.5)
  check(`${themeName} --nn-action на --nn-action-bg`, resolve("--nn-action", tokens), resolve("--nn-action-bg", tokens), 4.5)

  // Семантические пары: цвет означает состояние, значит обязан читаться.
  for (const family of ["route-good", "route-meh", "route-bad", "route-error", "success", "warning", "danger"]) {
    check(`${themeName} --nn-${family} на --nn-${family}-bg`,
      resolve(`--nn-${family}-text`, tokens) ?? resolve(`--nn-${family}`, tokens),
      resolve(`--nn-${family}-bg`, tokens), 4.5)
  }

  // Ряды графика активности — нецелевая графика, порог 3:1.
  for (const series of ["view", "response", "interest", "session"]) {
    check(`${themeName} --nn-timeline-${series} на --nn-surface`, resolve(`--nn-timeline-${series}`, tokens), surface, 3)
  }

  // Кольцо фокуса. Полупрозрачное значение накладываем на поверхность.
  const ringRaw = tokens.get("--nn-focus-ring") ?? ""
  const ringHex = parseHex(ringRaw)
  let ringColour = ringHex ? toHex(ringHex) : null
  const alpha = /rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*(\d+)%\s*\)/.exec(ringRaw)
  if (alpha && surface) {
    const base = [Number(alpha[1]), Number(alpha[2]), Number(alpha[3])]
    const over = parseHex(surface)
    const ratio = Number(alpha[4]) / 100
    ringColour = toHex([0, 1, 2].map((i) => Math.round(base[i] * ratio + over[i] * (1 - ratio))))
  }
  check(`${themeName} --nn-focus-ring на --nn-surface`, ringColour, surface, 3)
}

// --- акценты этажей левой рейки ---------------------------------------------
// Цвет этажа задуман как заливка под чёрную подпись. В текстовой роли он обязан
// проходить через затемнённый --rail-accent-text.
const shell = read("../code/src/ui/electron/DesktopShell.tsx")
const shellCss = read("../code/src/ui/electron/desktop.css")
const accents = [...shell.matchAll(/accent="(#[0-9a-fA-F]{6})"/g)].map((m) => m[1])
if (!accents.length) failures.push("не найдено ни одного accent=\"#...\" в DesktopShell.tsx")

const textMix = /--rail-accent-text:\s*color-mix\(in oklab,\s*var\(--rail-accent\)\s*(\d+)%,\s*black\)/.exec(shellCss)
if (!textMix) {
  failures.push("desktop.css: не найден --rail-accent-text как затемнение --rail-accent")
} else {
  const share = Number(textMix[1]) / 100
  const lightSurface = resolve("--nn-surface", lightTokens)
  for (const accent of accents) {
    const wash = mixOklab(accent, lightSurface, 0.14)
    const text = mixOklab(accent, "#000000", share)
    check(`акцент этажа ${accent}: текстовый тон на --nn-surface`, text, lightSurface, 4.5)
    check(`акцент этажа ${accent}: текстовый тон на подложке этажа`, text, wash, 4.5)
    check(`акцент этажа ${accent}: чёрная подпись поверх заливки`, "#000000", accent, 4.5)
  }
}

const ringMix = /--nn-focus-ring:\s*color-mix\(in oklab,\s*var\(--rail-accent\)\s*(\d+)%,\s*black\)/.exec(shellCss)
if (!ringMix) {
  failures.push("desktop.css: кольцо фокуса этажа должно быть непрозрачным затемнением акцента")
} else {
  const share = Number(ringMix[1]) / 100
  const lightSurface = resolve("--nn-surface", lightTokens)
  for (const accent of accents) {
    check(`акцент этажа ${accent}: кольцо фокуса`, mixOklab(accent, "#000000", share), lightSurface, 3)
  }
}

if (failures.length) {
  console.error("Контраст ниже нормы:")
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}
console.log("Colour contrast OK")
