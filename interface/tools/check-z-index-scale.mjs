import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const issues = []
const tokens = read('external-surfaces/product-design-system.css')
for (const token of ['--nn-z-backdrop', '--nn-z-dialog', '--nn-z-popover', '--nn-z-tooltip', '--nn-z-sonner']) {
  if (!tokens.includes(token)) issues.push(`Missing layer token ${token}`)
}
const settingsCss = read('external-surfaces/settings-dialog/settings-dialog.css')
for (const literal of ['z-index: 50;', 'z-index: 51;', 'z-index: 1000;', 'z-index: 1200;']) {
  if (settingsCss.includes(literal)) issues.push(`Settings Dialog should use layer tokens instead of ${literal}`)
}
for (const token of ['var(--nn-z-backdrop)', 'var(--nn-z-dialog)', 'var(--nn-z-popover)', 'var(--nn-z-tooltip)']) {
  if (!settingsCss.includes(token)) issues.push(`Settings Dialog missing layer token use: ${token}`)
}
const sharedDialog = read('src/shared-ui/components/ui/dialog.tsx')
for (const token of ['z-[var(--nn-z-backdrop)]', 'z-[var(--nn-z-dialog)]']) {
  if (!sharedDialog.includes(token)) issues.push(`Shared Dialog must use ${token}`)
}

// Раньше проверка смотрела ровно один файл из пятнадцати, поэтому вторая шкала
// слоёв в index.css и сырые значения в оболочке проходили мимо неё.
// Порог 3 оставляет в покое законные локальные наложения внутри собственного
// контекста (вкладка над соседней, фокус над рамкой, липкая шапка таблицы),
// но требует токен для всего, что претендует на общую иерархию.
const LOCAL_STACKING_LIMIT = 3
const layeredStylesheets = [
  'src/index.css',
  'src/hello-onboarding/hello-onboarding.css',
  'src/auth/login-gate.css',
  'external-surfaces/journal-surface-v2/journal-surface-v2.css',
  'external-surfaces/global-blocker-modal/global-blocker-dialog.css',
  'external-surfaces/start-modal-for-collect/start-modal-for-collect.css',
  'external-surfaces/start-modal-for-collect-plus-process/start-modal-for-collect-plus-process.css',
  'external-surfaces/settings-dialog/settings-dialog.css',
  'external-surfaces/settings-dialog/results-table/results-table.css',
  '../code/src/ui/electron/desktop.css',
  '../code/src/ui/electron/candidate-crm.css',
  '../code/src/ui/electron/candidate-crm2.css',
]
for (const file of layeredStylesheets) {
  const source = read(file)
  source.split(/\r?\n/).forEach((line, index) => {
    const match = /z-index:\s*(-?\d+)/.exec(line)
    if (!match) return
    const value = Number(match[1])
    if (Math.abs(value) <= LOCAL_STACKING_LIMIT) return
    issues.push(`${file}:${index + 1}: raw z-index ${value}; use a --nn-z-* token`)
  })
}

// Второй шкалы слоёв быть не должно: локальные имена обязаны быть псевдонимами.
const appCss = read('src/index.css')
for (const [alias, token] of [['--z-header', '--nn-z-sticky'], ['--z-modal', '--nn-z-dialog'], ['--z-tooltip', '--nn-z-tooltip']]) {
  if (!new RegExp(`${alias}:\\s*var\\(${token}\\)`).test(appCss)) {
    issues.push(`src/index.css: ${alias} must alias var(${token}), not carry its own value`)
  }
}
if (issues.length) {
  console.error('Layering scale check failed:')
  for (const issue of issues) console.error(`- ${issue}`)
  process.exit(1)
}
console.log('Layering scale OK')
