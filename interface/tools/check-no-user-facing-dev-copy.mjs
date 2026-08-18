import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const issues = []
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(entry.name)) continue
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(rel, out)
    else if (/\.(tsx|html)$/.test(entry.name)) out.push(rel)
  }
  return out
}

const forbiddenUserFacingFragments = [
  'Запуск подтвержден. В workflow ушел собранный StartSessionSnapshot.',
  'Boolean preview',
  'RuntimeTruthProjection.resultRows',
  'manual queue',
  'UI-only',
]
for (const file of walk('.')) {
  if (file.includes('node_modules')) continue
  const source = fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  for (const fragment of forbiddenUserFacingFragments) {
    if (source.includes(fragment)) issues.push(`${file}: user-facing developer copy fragment ${JSON.stringify(fragment)}`)
  }
}
if (issues.length) {
  console.error('User-facing developer copy check failed:')
  for (const issue of issues) console.error(`- ${issue}`)
  process.exit(1)
}
console.log('User-facing developer copy OK')
