import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const issues = []
const css = read('external-surfaces/settings-dialog/settings-dialog.css')
const dialog = read('external-surfaces/settings-dialog/SettingsDialog.tsx')
const content = read('external-surfaces/settings-dialog/SettingsDialogContent.tsx')
const preview = read('external-surfaces/settings-dialog/SettingsDialogPreview.tsx')
const model = read('external-surfaces/settings-dialog/settingsDialogModel.ts')

if (css.includes('color-scheme: only light')) issues.push('Settings Dialog must not force color-scheme: only light')
for (const selector of [
  '.settings-ui-dialog-content[data-theme="dark"]',
  '.settings-dialog-root[data-theme="dark"]',
  '.settings-dialog-shell[data-theme="dark"]',
]) {
  if (!css.includes(selector)) issues.push(`Settings dark theme must cover local ${selector}`)
}
if (!dialog.includes('data-theme={explicitTheme}')) issues.push('SettingsDialog must pass explicit theme data attributes to the Dialog surface')
if (!content.includes('data-theme={forcedTheme ?? (state.general.themeMode === "system" ? undefined : state.general.themeMode)}')) issues.push('SettingsDialogContent must expose the browser theme override with a standalone preview fallback')
if (!preview.includes('settings.general.themeMode') || !preview.includes('root.dataset.theme')) issues.push('SettingsDialogPreview must apply selected theme to document root for standalone theme verification')
for (const value of ['"system"', '"light"', '"dark"']) {
  if (!model.includes(value) || !content.includes(`value: ${value}`)) issues.push(`Theme selector must include ${value}`)
}
for (const marker of [
  'tabIndex={value === option.value ? 0 : -1}',
  '"ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"',
  "radios?.[nextIndex]?.focus()",
]) {
  if (!content.includes(marker)) issues.push(`Theme selector must implement radio keyboard behavior: ${marker}`)
}
if (issues.length) {
  console.error('Settings theme coverage failed:')
  for (const issue of issues) console.error(`- ${issue}`)
  process.exit(1)
}
console.log('Settings theme coverage OK')
