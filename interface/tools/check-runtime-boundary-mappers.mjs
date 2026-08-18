import fs from "node:fs"
import path from "node:path"
const root = process.cwd()
const mustExist = [
  "src/ports/cockpitController.ts",
  "src/ports/runtimeTruthProjection.ts",
  "src/ports/runtimeCommandEnvelope.ts",
  "src/adapters/useCockpitController.ts",
  "src/adapters/runtime-connected/runtimeConnectedCockpitPort.ts",
  "src/adapters/runtime-connected/useRuntimeConnectedCockpitController.ts",
  "src/adapters/runtime-connected/mapRuntimeTruthToCockpitRuntimeViewProjection.ts",
  "src/adapters/runtime-connected/mapCockpitUiCommandToRuntimeCommandEnvelope.ts",
  "src/adapters/runtime-connected/mapSourceImportDraftToSourceBatch.ts",
]
const violations = []
for (const file of mustExist) if (!fs.existsSync(path.join(root, file))) violations.push(`missing runtime boundary file: ${file}`)
const app = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8")
if (!app.includes("useCockpitController")) violations.push("App.tsx must depend on useCockpitController boundary")
if (app.includes('useFixturePreviewCockpitController()')) violations.push("App.tsx must not directly instantiate fixture controller")
if (app.includes('projection.resultRows.filter((row) => row.response_status === "manual_response")')) violations.push("App.tsx must consume runtime-provided manualResponseRows instead of deriving manual membership")
if (app.includes("new Blob([finalReportText]") || app.includes("new Blob([marketReportText]")) violations.push("App.tsx must download runtime-generated report export snapshots, not local report text")
if (!app.includes('onExportReportText("final_companion_report")') || !app.includes('onExportReportText("market_report")')) violations.push("App.tsx must request report exports through the cockpit controller")
if (app.includes("finalReportState.")) violations.push("App.tsx must not render local finalReportState as a runtime-connected final report substitute")
const commandMapper = fs.readFileSync(path.join(root, "src/adapters/runtime-connected/mapCockpitUiCommandToRuntimeCommandEnvelope.ts"), "utf8")
const runtimeCommandEnvelope = fs.readFileSync(path.join(root, "src/ports/runtimeCommandEnvelope.ts"), "utf8")
for (const command of ["start_or_resume", "pause_session", "restart_session", "verify_blocker_resolution", "delete_local_product_data"]) {
  if (!runtimeCommandEnvelope.includes(`"${command}"`)) violations.push(`runtime command envelope missing ${command}`)
  if (!commandMapper.includes("runtimeCommandIds.has(command.type)") && !commandMapper.includes(`"${command}"`)) violations.push(`runtime command mapper missing ${command}`)
}
if (!commandMapper.includes("mapSourceInputsForRuntime")) violations.push("start command mapper must normalize UI sources before building SourceBatch")
if (commandMapper.includes("sources: snapshot.sessionPlan.sources")) violations.push("start command mapper must not pass raw UI sessionPlan.sources into core SourceBatch")
if (runtimeCommandEnvelope.includes("snapshot?:")) violations.push("RuntimeStartPayload must expose core payload fields, not the UI snapshot shape")
const projectionMapper = fs.readFileSync(path.join(root, "src/adapters/runtime-connected/mapRuntimeTruthToCockpitRuntimeViewProjection.ts"), "utf8")
if (!projectionMapper.includes("RuntimeTruthProjection") || !projectionMapper.includes("CockpitRuntimeViewProjection")) violations.push("projection mapper must declare RuntimeTruthProjection -> CockpitRuntimeViewProjection seam")
for (const requiredFragment of ["statusDetails", "exportReadiness", "visualStateFromStatus", "missingGatesFromReleaseVerdict"]) {
  if (!projectionMapper.includes(requiredFragment)) violations.push(`projection mapper must derive ${requiredFragment} from runtime truth`)
}
if (projectionMapper.includes("?? fallback.exportReadiness")) violations.push("runtime-connected projection mapper must not fall back to local export readiness")
if (projectionMapper.includes("truth.counters?.collection") || projectionMapper.includes("truth.counters?.analytics") || projectionMapper.includes("truth.counters?.responses")) violations.push("runtime-connected projection mapper must require canonical runtime counters")
if (projectionMapper.includes("sessionStateLabel: notReadyCockpitRuntimeViewProjection.sessionStateLabel")) violations.push("projection mapper must not keep not-ready session labels for runtime-connected projections")
if (projectionMapper.includes("stageLabel: notReadyCockpitRuntimeViewProjection.stageLabel")) violations.push("projection mapper must not keep not-ready stage labels for runtime-connected projections")
if (projectionMapper.includes("nextAction: notReadyCockpitRuntimeViewProjection.nextAction")) violations.push("projection mapper must not keep not-ready next actions for runtime-connected projections")
if (projectionMapper.includes("visualState: notReadyCockpitRuntimeViewProjection.visualState")) violations.push("projection mapper must not keep not-ready visual state for runtime-connected projections")
if (projectionMapper.includes("vacancyProgress: notReadyCockpitRuntimeViewProjection.vacancyProgress")) violations.push("projection mapper must not keep not-ready progress for runtime-connected projections")
const runtimeProjectionPort = fs.readFileSync(path.join(root, "src/ports/runtimeTruthProjection.ts"), "utf8")
if (!runtimeProjectionPort.includes("exportReadiness: ResultsExportReadiness")) violations.push("runtime truth port must require exportReadiness from runtime")
if (!runtimeProjectionPort.includes("counters: {")) violations.push("runtime truth port must require canonical counters from runtime")
const chromeRuntimePort = fs.readFileSync(path.join(root, "src/adapters/runtime-connected/chromeRuntimeCockpitPort.ts"), "utf8")
const runtimeTruthProjectionNormalizer = fs.readFileSync(path.join(root, "src/adapters/runtime-connected/normalizeRuntimeTruthProjection.ts"), "utf8")
if (!runtimeTruthProjectionNormalizer.includes("runtimeProjectionMissingReason")) violations.push("runtime truth projection normalizer must validate mandatory RuntimeTruthProjection sections")
if (!runtimeTruthProjectionNormalizer.includes('"ledgers"')) violations.push("runtime truth projection normalizer must require runtime ledgers before rendering ledger-derived counters")
for (const section of ["sourceSummary", "collectionDiagnostics", "responseSafety", "statusDetails", "reportCompanion", "resumeUpkeep", "queue", "counters", "plannedActions", "responseLedger", "marketLedger"]) {
  if (!runtimeTruthProjectionNormalizer.includes(`"${section}"`)) violations.push(`runtime truth projection normalizer must validate canonical RuntimeTruthProjection section ${section}`)
}
for (const field of ["collectedCandidates", "aiEligibleTotal", "completedAiProcessingCount", "sentAutomaticTotal", "manualQueue", "rolling24hSentCount"]) {
  if (!runtimeTruthProjectionNormalizer.includes(`"${field}"`)) violations.push(`runtime truth projection normalizer must fail closed when canonical numeric field ${field} is missing or invalid`)
}
if (runtimeTruthProjectionNormalizer.includes("manualResponseRows: resultRows.filter")) violations.push("runtime truth projection normalizer must not fabricate manualResponseRows from resultRows")
if (runtimeTruthProjectionNormalizer.includes("resultRows.length > 0")) violations.push("runtime truth projection normalizer must not infer export readiness from local row count")
if (!chromeRuntimePort.includes("reportText(kind)") || !chromeRuntimePort.includes("normalizeReportTextExportSnapshot")) violations.push("chrome runtime port must expose normalized runtime report text exports")
const runtimeController = fs.readFileSync(path.join(root, "src/adapters/runtime-connected/useRuntimeConnectedCockpitController.ts"), "utf8")
if (runtimeController.includes("fixturePreviewFinalReportState")) violations.push("runtime-connected controller must not use fixture final report state")
if (runtimeController.includes("selectCockpitRuntimeViewProjectionFromState")) violations.push("runtime-connected controller must not fall back to CockpitUiState truth projection")
if (!runtimeController.includes("selectRuntimeConnectedProjection")) violations.push("runtime-connected controller must fail closed through runtime projection selection")
if (!runtimeController.includes("buildRuntimeResultsTableProjection")) violations.push("runtime-connected controller must mirror RuntimeTruthProjection.resultRows into the Results table store")
if (!runtimeController.includes("exportReportText")) violations.push("runtime-connected controller must forward report text export requests to runtime")
const sourceMapper = fs.readFileSync(path.join(root, "src/adapters/runtime-connected/mapSourceImportDraftToSourceBatch.ts"), "utf8")
if (!sourceMapper.includes('validationState === "valid"') || !sourceMapper.includes('validationState === "duplicate"')) violations.push("source mapper must keep duplicate rows out of active runtime sources")
if (violations.length) { console.error("Runtime boundary mapper violations:"); for (const v of violations) console.error(`- ${v}`); process.exit(1) }
console.log("Runtime boundary mappers OK")
