import { readFileSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const read = (file) => readFileSync(path.join(root, file), "utf8")
const productVocabulary = read("src/model/productVocabulary.ts")
const runtimeCommandEnvelope = read("src/ports/runtimeCommandEnvelope.ts")
const registry = read("src/model/uiControlRegistry.ts")
const startFlows = read("src/model/startFlowContracts.ts")
const resultsSchema = read("src/model/resultsExportSchema.ts")
const resultsContract = read("../shared/resultsExportContract.ts")
const finalReport = read("src/model/finalReportState.ts")

const requiredCommands = [
  "start_or_resume",
  "pause_session",
  "restart_session",
  "verify_blocker_resolution",
  "open_deepseek_surface",
  "open_journal_surface",
  "reconnect_workspace",
  "delete_local_product_data",
  "save_filter_settings",
  "add_unwanted_employer_rule",
  "add_unwanted_keyword_rule",
]

const requiredRowActions = [
  "open_vacancy_url",
  "copy_cover_letter",
  "hide_result_row_in_current_view",
  "add_unwanted_employer_rule",
  "add_unwanted_keyword_rule",
]

const requiredExportActions = [
  "export_results_table",
  "export_manual_response_table",
  "copy_journal",
  "download_journal_txt",
  "copy_final_report",
  "download_final_report_txt",
  "download_market_report_txt",
]

const requiredControls = [
  "cockpit.run_mode",
  "cockpit.duplicate_response_policy",
  "cockpit.route_response_policy",
  "cockpit.daily_response_limit",
  "results.table.all_vacancies",
  "results.table.attention",
  "results.data_storage",
  "journal.surface",
  "final_report.dialog",
]

const requiredResultHeaders = [
  "vacancy_id",
  "vacancy_url",
  "vacancy_title",
  "employer_name",
  "route",
  "cover_letter_text",
  "response_status",
  "response_outcome",
  "display_reason_code",
  "manual_response_context",
  "pending_state",
  "blocker_context",
  "native_test_state",
]

const requiredFinalReportFields = [
  "sessionHealthShortPreview",
  "sessionHealthDetailed",
  "responseOutcomesSummary",
  "marketShortPreview",
  "marketDetailedAnalysis",
  "profileVsMarket",
  "recommendations",
]

const violations = []
const has = (text, needle, label = needle) => { if (!text.includes(needle)) violations.push(`missing ${label}`) }
const runtimeCommandSources = productVocabulary + runtimeCommandEnvelope + registry

for (const command of requiredCommands) {
  has(productVocabulary + runtimeCommandEnvelope, `"${command}"`, `RUNTIME_COMMAND_IDS.${command}`)
  has(runtimeCommandSources, `"${command}"`, `registry command ${command}`)
}
for (const action of requiredRowActions) {
  has(productVocabulary, `"${action}"`, `RESULT_ROW_ACTION_IDS.${action}`)
  has(productVocabulary + registry, `"${action}"`, `registry row/export action ${action}`)
}
for (const action of requiredExportActions) {
  has(productVocabulary, `"${action}"`, `EXPORT_ACTION_IDS.${action}`)
  has(productVocabulary + registry, `"${action}"`, `registry export action ${action}`)
}
for (const id of requiredControls) has(registry, `id: "${id}"`, `control id ${id}`)
for (const header of requiredResultHeaders) has(resultsSchema + resultsContract, `"${header}"`, `approved results header ${header}`)
for (const field of requiredFinalReportFields) has(finalReport, field, `FinalReportState.${field}`)

const slideCount = (mode) => {
  const match = new RegExp(`${mode}:\\s*{[\\s\\S]*?slideOrder:\\s*\\[([\\s\\S]*?)\\]`).exec(startFlows)
  return match ? [...match[1].matchAll(/"[a-z_]+"/g)].length : 0
}
if (slideCount("collect") !== 3) violations.push("collect StartFlow must have exactly 3 slides")
if (slideCount("collect_plus_process") !== 7) violations.push("collect_plus_process StartFlow must have exactly 7 slides")
if (slideCount("collect_plus_process_plus_respond") !== 7) violations.push("collect_plus_process_plus_respond StartFlow must have exactly 7 slides")
has(startFlows, "response_policy_and_schedule_settings", "respond combined response policy and schedule slide")

for (const value of ["one_representative_per_duplicate_group", "respond_to_all_duplicate_locations", "respond_good_only", "respond_good_and_meh"]) has(productVocabulary + registry, `"${value}"`, `canonical policy value ${value}`)

if (violations.length) {
  console.error("UI contract registry violations:")
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log("UI contract registry OK")
