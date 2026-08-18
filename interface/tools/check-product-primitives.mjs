import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const required = [
  'src/shared-ui/product-primitives/index.ts',
  'src/shared-ui/product-primitives/ProductBadge.tsx',
  'src/shared-ui/product-primitives/ProductButton.tsx',
  'src/shared-ui/product-primitives/ProductDialog.tsx',
  'src/shared-ui/product-primitives/ProductSwitch.tsx',
]
const issues = []
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) issues.push(`Missing product primitive facade: ${file}`)
}
if (!issues.length) {
  const index = fs.readFileSync(path.join(root, 'src/shared-ui/product-primitives/index.ts'), 'utf8')
  for (const exportName of ['ProductBadge', 'ProductButton', 'ProductDialog', 'ProductDialogContent', 'ProductDialogTitle', 'ProductSwitch']) {
    if (!index.includes(exportName)) issues.push(`Product primitive index must export ${exportName}`)
  }
}
const consumers = [
  ['src/auth/LoginGate.tsx', 'ProductButton'],
  ['src/shared-ui/components/ui/button.tsx', 'ProductButton'],
  ['external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'ProductSwitch'],
  ['external-surfaces/settings-dialog/results-table/ResultsTableView.tsx', 'ProductSwitch'],
  ['../code/src/ui/electron/CandidateCrmWorkspace.tsx', 'ProductBadge'],
]
for (const [file, primitive] of consumers) {
  const absolute = path.join(root, file)
  if (!fs.existsSync(absolute) || !fs.readFileSync(absolute, 'utf8').includes(primitive)) {
    issues.push(`${file} must consume ${primitive}; existence-only primitive checks are not sufficient`)
  }
}
if (issues.length) {
  console.error('Product primitive facade check failed:')
  for (const issue of issues) console.error(`- ${issue}`)
  process.exit(1)
}
console.log('Product primitive facade OK')
