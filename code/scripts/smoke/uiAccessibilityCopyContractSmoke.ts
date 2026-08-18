import assert from "node:assert/strict";
import { uiControlRegistry } from "../../../interface/src/model/uiControlRegistry";
import { uiSpecTraceabilityMatrix } from "../../../interface/src/model/uiSpecTraceabilityMatrix";
import { visibleTextTraceabilityMatrix } from "../../../interface/src/model/visibleTextTraceabilityMatrix";
import { RESULTS_VIEW_LABELS, RUNTIME_COMMAND_IDS, RUN_MODE_LABELS, SETTINGS_TAB_LABELS } from "../../../interface/src/model/productVocabulary";

const requiredVisibleTexts = [
  RUN_MODE_LABELS.collect,
  RUN_MODE_LABELS.collect_plus_process,
  RUN_MODE_LABELS.collect_plus_process_plus_respond,
  SETTINGS_TAB_LABELS.profile,
  SETTINGS_TAB_LABELS.filters,
  SETTINGS_TAB_LABELS.work_mode,
  SETTINGS_TAB_LABELS.results,
  SETTINGS_TAB_LABELS.general_settings,
  RESULTS_VIEW_LABELS.attention,
  RESULTS_VIEW_LABELS.dataAndStorage,
  "Журнал",
];

const visibleTexts = new Set(visibleTextTraceabilityMatrix.map((row) => row.visibleText));
for (const text of requiredVisibleTexts) assert.equal(visibleTexts.has(text), true, `missing visible text traceability: ${text}`);

for (const control of uiControlRegistry) {
  assert.ok(control.id.trim(), "control id is required");
  assert.ok(control.userFacingLabel.trim(), `control ${control.id} needs a user-facing label`);
  assert.ok(control.canonicalContract.trim(), `control ${control.id} needs a canonical contract`);
  assert.ok(control.surface.trim(), `control ${control.id} needs a surface`);
}

for (const command of RUNTIME_COMMAND_IDS) {
  const control = uiControlRegistry.find((item) => item.id === `runtime_command.${command}`);
  assert.ok(control, `missing runtime command control: ${command}`);
  assert.equal(control?.canonicalContract, `RuntimeCommandEnvelope.command:${command}`);
  assert.equal(control?.stateOwner, "runtime_truth_projection");
}

const dataStorage = uiControlRegistry.find((item) => item.id === "results.data_storage");
assert.ok(dataStorage, "Results data/storage control is required");
assert.equal(dataStorage?.surface, "results");
assert.equal(dataStorage?.stateOwner, "workspace_storage");
assert.deepEqual(dataStorage?.allowedValues, ["reconnect_workspace", "delete_local_product_data"]);

const generalSettingsControls = uiControlRegistry.filter((item) => item.surface === "settings" && item.id.includes("general"));
assert.equal(generalSettingsControls.some((item) => item.allowedValues.includes("delete_local_product_data") || item.allowedValues.includes("reconnect_workspace")), false);
assert.equal(uiControlRegistry.some((item) => /язык|language|locale/i.test(item.userFacingLabel) || /language|locale/i.test(item.canonicalContract)), false);

const requiredSpecs = [
  "07_UI_DESIGN_COPY_SYSTEM §Bottom Dock",
  "07_UI_DESIGN_COPY_SYSTEM §Command Bar Contracts",
  "07_UI_DESIGN_COPY_SYSTEM §Results, Journal, And Report Contracts",
  "12_SESSION_RESULTS_DATA_CONTRACT §User-Facing Results XLSX Columns",
];
for (const spec of requiredSpecs) assert.equal(uiSpecTraceabilityMatrix.some((row) => row.spec === spec), true, `missing spec traceability: ${spec}`);

const emptyTraceRows = visibleTextTraceabilityMatrix.filter((row) => !row.visibleText || !row.implementation || !row.canonicalContract || !row.spec);
assert.deepEqual(emptyTraceRows, []);

console.log(JSON.stringify({
  smoke: "ui_accessibility_copy_contract",
  controls: uiControlRegistry.length,
  visibleTexts: visibleTextTraceabilityMatrix.length,
  specs: uiSpecTraceabilityMatrix.length,
  dataStorageSurface: dataStorage?.surface,
}));
