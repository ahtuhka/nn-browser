import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const issues = []
function files(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(entry.name)) continue
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) files(rel, out)
    else if (/\.(ts|tsx|css|html)$/.test(entry.name)) out.push(rel)
  }
  return out
}
const forbidden = ['workflow-dock', 'prototype-design-system', 'local-preview', 'localPreview', 'local_preview', 'results-table-product UI shell-body']
for (const file of files('.')) {
  if (file.includes('external-surfaces/start-modal-shared/resumePolicySurface.tsx')) continue
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  for (const fragment of forbidden) {
    if (source.includes(fragment)) issues.push(`${file}: blocked UI vocabulary fragment ${JSON.stringify(fragment)}`)
  }
}
if (issues.length) {
  console.error('Clean UI vocabulary check failed:')
  for (const issue of issues) console.error(`- ${issue}`)
  process.exit(1)
}
console.log('Clean UI vocabulary OK')
