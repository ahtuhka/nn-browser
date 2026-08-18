import { RUNTIME_BRIDGE_KINDS } from "../../runtime/contracts/runtimeBridgeKinds";
import { RUNTIME_COMMAND_ID_MAP } from "../../runtime/commands/runtimeCommandIds";

export type CockpitUiContract = {
  id: string;
  controlType: "button" | "select" | "projection" | "export";
  contract: string;
  owner: "runtime" | "runtime_projection" | "ui_draft_then_runtime_command" | "workspace_export";
};

export const COCKPIT_UI_CONTRACTS: readonly CockpitUiContract[] = [
  { id: "mode_select", controlType: "select", contract: "StartOrResumePayload.mode", owner: "ui_draft_then_runtime_command" },
  { id: "start_pause_button", controlType: "button", contract: RUNTIME_COMMAND_ID_MAP.startOrResume, owner: "runtime" },
  { id: "start_pause_button", controlType: "button", contract: RUNTIME_COMMAND_ID_MAP.pauseSession, owner: "runtime" },
  { id: "restart_button", controlType: "button", contract: RUNTIME_COMMAND_ID_MAP.restartSession, owner: "runtime" },
  { id: "queued_counter", controlType: "projection", contract: "RuntimeTruthProjection.counters.vacanciesQueued", owner: "runtime_projection" },
  { id: "ai_stage_counter", controlType: "projection", contract: "RuntimeTruthProjection.counters.aiAcceptedStages", owner: "runtime_projection" },
  { id: "manual_counter", controlType: "projection", contract: "RuntimeTruthProjection.counters.manualAttentionCount", owner: "runtime_projection" },
  { id: "response_counter", controlType: "projection", contract: "RuntimeTruthProjection.counters.responsesSentRolling24h", owner: "runtime_projection" },
  { id: "journal_list", controlType: "projection", contract: "RuntimeTruthProjection.journalEvents", owner: "runtime_projection" },
  { id: "journal_copy", controlType: "export", contract: RUNTIME_BRIDGE_KINDS.journalExport, owner: "workspace_export" },
] as const;

export const COCKPIT_RUNTIME_COMMANDS = COCKPIT_UI_CONTRACTS.filter((item) => item.owner === "runtime").map((item) => item.contract);
