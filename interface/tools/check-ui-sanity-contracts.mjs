import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const failures = []
function must(file, needle, message) {
  if (!read(file).includes(needle)) failures.push(`${file}: ${message}`)
}
function mustNot(file, needle, message) {
  if (read(file).includes(needle)) failures.push(`${file}: ${message}`)
}

must('src/App.tsx', 'const [settingsDraft, setSettingsDraft]', 'Settings Dialog must use a real draft so Save is meaningful.')
must('src/App.tsx', 'sessionLocked = Boolean(cockpitController.store.activeSessionId)', 'Paused/running session settings must stay locked from runtime session authority.')
must('src/App.tsx', 'cockpitSurfaceInert', 'Cockpit must become inert behind overlays, including custom Start modals.')
must('src/App.tsx', 'controls.canRestart', 'Restart availability must come from runtime controls.')
must('src/App.tsx', 'controls.canPause', 'Pause availability must come from runtime controls.')
must('src/App.tsx', 'const useStaticMascot = usePrefersReducedMotion()', 'Companion must obey the operating-system reduced-motion preference.')
must('src/App.tsx', 'onAddUnwantedEmployerRule', 'Results row action must update unwanted-employer filters.')
must('src/App.tsx', 'onAddUnwantedKeywordRule', 'Results row action must update unwanted keyword filters.')
must('src/App.tsx', 'function assetUrl(path: string)', 'UI assets must be resolved from the installed extension root for portable dist.')
mustNot('src/App.tsx', '"/assets/', 'UI assets must not use absolute /assets paths; use assetUrl for portable dist.')

must('src/model/cockpitUiState.ts', 'signalId: connectionMode === "fixture_preview" ? "planned"', 'Initial fixture-preview state must not pretend a session is already running.')
must('src/model/cockpitUiState.ts', 'function applyUnwantedEmployerRule', 'Add-employer result action must mutate saved filters, not just log.')
must('src/model/cockpitUiState.ts', 'function applyUnwantedKeywordRule', 'Add-keyword result action must mutate saved filters, not just log.')

must('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'value: "system"', 'Theme setting must support system mode, not only light/dark.')
must('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'value: "light"', 'Theme setting must support light mode.')
must('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'value: "dark"', 'Theme setting must support dark mode.')
must('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'Результаты появятся после завершения сессии', 'Empty Results copy must be user-facing, not developer-facing.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'RuntimeTruthProjection.resultRows', 'User-facing Results empty state must not mention RuntimeTruthProjection.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'TEMPORARY STUB', 'User-facing settings surface must not ship disabled stub copy/comments in active code.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'advanced boolean-правило', 'Filter copy must be Russian and actionable, not developer jargon.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'runtime-слой', 'General Settings copy must not mention runtime layer.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'Помощник и движение', 'General Settings must not expose a redundant assistant-animation control.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'пока отключены', 'Controls must not be shipped as inert placeholders when they can store a preference.')
mustNot('external-surfaces/settings-dialog/SettingsDialogContent.tsx', 'пока фиксирован', 'General Settings must not ship placeholder motion copy.')
mustNot('external-surfaces/product-design-system.css', 'url("/fonts/', 'Font files must be bundled through local relative URLs for portable dist.')
must('external-surfaces/product-design-system.css', 'url("./assets/fonts/', 'Font files must have one module-asset owner next to the design system.')
mustNot('external-surfaces/product-design-system.css', '../public/fonts/', 'Font files must not be emitted once by Vite and copied again from public.')

must('external-surfaces/settings-dialog/results-table/ResultsTableCells.tsx', 'Скрыть строку', 'Results rows need a local hide action.')
must('external-surfaces/settings-dialog/results-table/ResultsTableCells.tsx', 'Исключить работодателя', 'Results rows need an add-employer-to-filters action.')
must('external-surfaces/settings-dialog/results-table/ResultsTableCells.tsx', 'Исключить фразу', 'Results rows need an add-keyword-to-filters action.')

must('external-surfaces/settings-dialog/settings-dialog.css', ':root[data-theme="dark"] .settings-ui-dialog-content', 'Dark theme must cover Settings Dialog tokens.')
must('external-surfaces/settings-dialog/settings-dialog.css', '.settings-theme-choice', 'System/light/dark theme choices must be visibly selectable.')
// Общая часть трёх стартовых модалов живёт в start-modal-base.css; файлы режимов
// держат только дельту. Тёмная тема — общая, поэтому проверяется в базе.
must('external-surfaces/start-modal-shared/start-modal-base.css', ':root[data-theme="dark"] .smp-icon-button', 'Dark theme must cover Start modal controls and cards.')
for (const file of [
  'external-surfaces/start-modal-for-collect/start-modal-for-collect.css',
  'external-surfaces/start-modal-for-collect-plus-process/start-modal-for-collect-plus-process.css',
]) {
  must(file, '../start-modal-shared/start-modal-base.css', 'Mode stylesheets must build on the shared Start modal base, not duplicate it.')
}
must('external-surfaces/start-modal-shared/AiStartModal.tsx', 'start-modal-for-collect-plus-process.css', 'AI Start modes must load the shared base stylesheet.')

for (const file of ['src/model/cockpitRuntimeViewProjection.ts', 'external-surfaces/settings-dialog/SettingsDialogContent.tsx']) {
  mustNot(file, 'Фикстурный предпросмотр', 'User-facing cockpit copy must not expose fixture-preview wording.')
  mustNot(file, 'RuntimeCommandEnvelope', 'User-facing cockpit copy must not expose command-envelope wording.')
}

if (failures.length) {
  console.error('UI sanity contracts failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}
console.log('UI sanity contracts OK')
