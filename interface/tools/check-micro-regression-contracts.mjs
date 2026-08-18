import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const exists = (file) => fs.existsSync(path.join(root, file))

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(entry.name)) continue
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel)
  }
  return out
}

function resolveLocalImport(from, spec) {
  if (!spec.startsWith('.')) return null
  const base = path.normalize(path.join(path.dirname(from), spec))
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (exists(candidate)) return candidate
  }
  return null
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function exportNames(file) {
  const source = stripComments(read(file))
  const names = new Set()
  for (const match of source.matchAll(/export\s+(?:type\s+)?\{([\s\S]*?)\}\s*(?:from\s*["'][^"']+["'])?/g)) {
    for (const raw of match[1].split(',')) {
      const part = raw.trim()
      if (!part) continue
      const name = part.replace(/^type\s+/, '').split(/\s+as\s+/).pop().trim()
      if (name) names.add(name)
    }
  }
  for (const match of source.matchAll(/export\s+(?:const|let|var|function|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1])
  return names
}

function importDeclarations(source) {
  return [...stripComments(source).matchAll(/\bimport\s+(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([\s\S]*?)\}\s+from\s+["']([^"']+)["']/g)]
    .map((match) => ({ names: match[1], spec: match[2] }))
}

const exportCache = new Map()
const targetPattern = /(startModal.*Model|cockpit\/CockpitPrimitives)$/
const importIssues = []
for (const file of walk('.')) {
  const source = read(file)
  for (const declaration of importDeclarations(source)) {
    if (!targetPattern.test(declaration.spec)) continue
    const target = resolveLocalImport(file, declaration.spec)
    if (!target) {
      importIssues.push(`${file}: cannot resolve ${declaration.spec}`)
      continue
    }
    const exports = exportCache.get(target) ?? exportNames(target)
    exportCache.set(target, exports)
    for (const raw of declaration.names.split(',')) {
      const imported = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()
      if (imported && !exports.has(imported)) importIssues.push(`${file}: ${imported} is imported from ${declaration.spec} but is not exported by ${target}`)
    }
  }
}

const requiredCssRules = [
  { file: 'src/index.css', selector: '.stream-dashboard', props: ['display: grid', 'grid-template-columns'] },
  { file: 'src/index.css', selector: '.session-companion', props: ['display: grid', 'grid-template-columns'] },
  { file: 'src/index.css', selector: '.dialog-overlay', props: ['position: fixed', 'z-index'] },
  { file: 'src/index.css', selector: '.dialog-card', props: ['position: fixed', 'z-index', 'display: grid'] },
  { file: 'external-surfaces/settings-dialog/settings-dialog.css', selector: '.settings-ui-dialog-overlay', props: ['position: fixed', 'z-index', 'background: var(--nn-modal-overlay)'] },
  { file: 'external-surfaces/global-blocker-modal/global-blocker-dialog.css', selector: '.gbm-backdrop', props: ['position: fixed', 'backdrop-filter'] },
  // .smp-root общий для трёх режимов и живёт в базе; файлы режимов держат дельту.
  { file: 'external-surfaces/start-modal-shared/start-modal-base.css', selector: '.smp-root', props: ['position: fixed', 'z-index'] },
]

const cssIssues = []
for (const rule of requiredCssRules) {
  if (!exists(rule.file)) {
    cssIssues.push(`${rule.file}: missing stylesheet`)
    continue
  }
  const css = read(rule.file)
  const escaped = rule.selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`))
  if (!match) {
    cssIssues.push(`${rule.file}: missing ${rule.selector}`)
    continue
  }
  for (const prop of rule.props) {
    if (!match[1].includes(prop)) cssIssues.push(`${rule.file}: ${rule.selector} does not contain ${prop}`)
  }
}

const app = read('src/App.tsx')
const appIssues = []
for (const snippet of [
  'inert={cockpitSurfaceInert ? true : undefined}',
  'aria-hidden={cockpitSurfaceInert ? true : undefined}',
  'open={!hello && !globalBlockerModalOpen && overlay === "start"}',
  'open={!hello && !globalBlockerModalOpen && overlay === "settings"}',
  'onOpenProvider={async () => {',
  'dispatchCockpitCommand({ type: RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface })',
  'externalActionForBlocker(blocker.projection.code)',
]) {
  if (!app.includes(snippet)) appIssues.push(`src/App.tsx missing ${snippet}`)
}

const globalBlockerDialog = read('external-surfaces/global-blocker-modal/GlobalBlockerDialog.tsx')
const globalBlockerModel = read('external-surfaces/global-blocker-modal/GlobalBlockerDialogModel.ts')
const runtimeReasonDisplay = read('src/adapters/runtime-connected/runtimeReasonDisplay.ts')
const blockerIssues = []
for (const snippet of [
  'provider_rate_limited',
  'externalActionForBlocker',
  'onOpenProvider',
  'Открыть ${DEEPSEEK_PROVIDER_NAME}',
]) {
  if (!(globalBlockerDialog + globalBlockerModel).includes(snippet)) blockerIssues.push(`global blocker provider action missing ${snippet}`)
}
if (!/externalAction\s*&&\s*onOpenProvider/.test(globalBlockerDialog)) {
  blockerIssues.push('GlobalBlockerDialog must render provider external action only when a provider action and callback are present')
}
for (const snippet of [
  'providerRateLimitedTooFrequent: "provider_rate_limited_too_frequent"',
  'RUNTIME_WAIT_REASON_IDS.providerRateLimitedTooFrequent',
  'if (isAutoRecoverableWaitProblemCause(waitProblemCause)) return null',
  'waitProblemCategory === "deepseek_rate_limit") return null',
  'submit_retry_uncertainty',
]) {
  if (!runtimeReasonDisplay.includes(snippet)) blockerIssues.push(`runtime wait/blocker mapping missing ${snippet}`)
}
for (const snippet of [
  'ограничил частоту сообщений',
  'сообщения отправляются слишком часто',
  'сохранил текущую вакансию, стадию и очередь',
  'снизьте темп работы или смените аккаунт',
]) {
  if (!globalBlockerModel.includes(snippet)) blockerIssues.push(`global blocker rate-limit copy missing ${snippet}`)
}

const modelIssues = []
for (const model of [
  'external-surfaces/start-modal-for-collect/startModalForCollectModel.ts',
  'external-surfaces/start-modal-for-collect-plus-process/startModalForCollectPlusProcessModel.ts',
  'external-surfaces/start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel.ts',
]) {
  const source = read(model)
  if (!source.includes('normalizeOperator')) modelIssues.push(`${model}: normalizeOperator is not re-exported from shared filter draft helpers`)
}

const issues = [...importIssues, ...cssIssues, ...appIssues, ...blockerIssues, ...modelIssues]
if (issues.length) {
  console.error('Micro regression contracts failed:')
  for (const issue of issues) console.error(`- ${issue}`)
  process.exit(1)
}
console.log('Micro regression contracts OK')
