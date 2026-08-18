import { RUNTIME_COMMAND_IDS } from "../../src/runtime/commands/runtimeCommandIds";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { buildRuntimeTruthProjection } from "../../src/runtime/truth/buildRuntimeTruthProjection";
import { COCKPIT_UI_CONTRACTS } from "../../src/ui/cockpit/uiContractRegistry";

const projection = buildRuntimeTruthProjection(createInitialRuntimeState("ui_boundary", "2026-01-01T00:00:00.000Z"), "2026-01-01T00:00:00.000Z") as unknown as Record<string, unknown>;
const commands = new Set<string>(RUNTIME_COMMAND_IDS);
const missingCommands = COCKPIT_UI_CONTRACTS.filter((item) => item.owner === "runtime" && !commands.has(item.contract));
const missingProjectionPaths = COCKPIT_UI_CONTRACTS.filter((item) => item.owner === "runtime_projection" && !hasPath(projection, item.contract.replace("RuntimeTruthProjection.", "")));
const uiTruthOwners = COCKPIT_UI_CONTRACTS.filter((item) => !["runtime", "runtime_projection", "ui_draft_then_runtime_command", "workspace_export"].includes(item.owner));
const report = { smoke: "interface_core_boundary", controls: COCKPIT_UI_CONTRACTS.length, missingCommands, missingProjectionPaths, uiTruthOwners };
console.log(JSON.stringify(report, null, 2));
if (missingCommands.length || missingProjectionPaths.length || uiTruthOwners.length) process.exitCode = 1;

function hasPath(root: Record<string, unknown>, path: string): boolean {
  let value: unknown = root;
  for (const key of path.split(".")) value = value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  return value !== undefined;
}
