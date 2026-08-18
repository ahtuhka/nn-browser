import assert from "node:assert/strict";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { routeRuntimeCommand } from "../../src/runtime/commands/commandRouter";
import { evaluateWorkspaceArtifactWritePolicy } from "../../src/runtime/workspace/workspaceArtifactPolicy";
import { buildWorkspaceArtifactRelativePath } from "../../src/runtime/workspace/workspaceArtifactNaming";
import { recordWorkspaceArtifactWrite } from "../../src/runtime/workspace/WorkspaceArtifactWriter";
import { createWorkspaceArtifactIndex } from "../../src/runtime/artifacts/WorkspaceArtifactIndex";
import { buildJournalProjection } from "../../src/runtime/journal/buildJournalProjection";
import type { RuntimeCommandEnvelope } from "../../src/runtime/contracts/RuntimeCommandEnvelope";

const at = "2026-01-01T00:00:00.000Z";
const blockedWrite = evaluateWorkspaceArtifactWritePolicy({ workspaceStatus: { status: "not_selected" }, operation: "service_artifact_write", now: at });
const allowedDownload = evaluateWorkspaceArtifactWritePolicy({ workspaceStatus: { status: "not_selected" }, operation: "explicit_export_download", now: at });
const allowedWrite = evaluateWorkspaceArtifactWritePolicy({ workspaceStatus: { status: "connected", lastSuccessfulWriteAt: at }, operation: "service_artifact_write", now: at });

assert.equal(blockedWrite.decision, "deny");
assert.equal(allowedDownload.decision, "allow");
assert.equal(allowedWrite.decision, "allow");

const relativePath = buildWorkspaceArtifactRelativePath({ sessionId: "workspace_smoke", kind: "results_export_snapshot", createdAt: at });
assert.equal(relativePath, "sessions/workspace_smoke/results-20260101T0000.csv");
assert.equal(relativePath.includes(".."), false);
assert.equal(/^[a-z]:/i.test(relativePath), false);
assert.equal(relativePath.startsWith("/") || relativePath.startsWith("\\"), false);

const written = recordWorkspaceArtifactWrite({
  workspaceArtifactIndex: createWorkspaceArtifactIndex(),
  plan: {
    workspaceArtifactPlanId: "plan_workspace_smoke_results",
    sessionId: "workspace_smoke",
    kind: "results_export_snapshot",
    relativePath,
    requiredWorkspaceStatus: "connected",
    contentKind: "tab_delimited_csv",
    evidenceRefs: ["workspace_smoke_policy"],
  },
  createdAt: at,
});
assert.equal(written.workspaceArtifactIndex.records.length, 1);
assert.equal(written.workspaceArtifactRecord.path, relativePath);

const reconnectCommand = command("reconnect_workspace", { folder: { name: "NN", pathLabel: "NN workspace" } });
const reconnected = routeRuntimeCommand({ ...createInitialRuntimeState("workspace_smoke", at), sessionState: "workspace_blocked" }, reconnectCommand);
assert.equal(reconnected.sessionState, "planned");
assert.equal(reconnected.events.at(-1)?.type, "WORKSPACE_RECONNECTED");

const dirty = {
  ...reconnected,
  workspaceArtifactIndex: written.workspaceArtifactIndex,
  queue: [{ sourceId: "source_1", sourceAttributionKey: "source_1:1", vacancyId: "1", url: "https://hh.ru/vacancy/1" }],
  sessionState: "done" as const,
};
const sessionCleared = routeRuntimeCommand(dirty, command("delete_local_product_data", { scope: "session_artifacts" }));
assert.equal(sessionCleared.workspaceArtifactIndex.records.length, 0);
assert.equal(sessionCleared.queue.length, 0);
assert.equal(sessionCleared.events.at(-1)?.type, "LOCAL_PRODUCT_DATA_DELETED");
assert.equal(buildJournalProjection(sessionCleared).at(-1)?.message.includes("physicalFileDeletion=false"), true);

const allCleared = routeRuntimeCommand(dirty, command("delete_local_product_data", { scope: "all_local_product_data" }));
assert.equal(allCleared.events.length, 1);
assert.equal(allCleared.workspaceArtifactIndex.records.length, 0);
assert.equal(allCleared.events[0].type, "LOCAL_PRODUCT_DATA_DELETED");

const invalid = routeRuntimeCommand(dirty, command("delete_local_product_data", { scope: "outside_workspace" }));
assert.equal(invalid.sessionState, "failed_with_unresolved_action");
assert.equal(invalid.workspaceArtifactIndex.records.length, 1);
assert.equal(invalid.events.at(-1)?.type, "RUNTIME_BLOCKED");

console.log(JSON.stringify({
  smoke: "workspace_artifacts_data_delete",
  blockedWrite: blockedWrite.reasonCode,
  relativePath,
  sessionClearedArtifacts: sessionCleared.workspaceArtifactIndex.records.length,
  invalidScopeState: invalid.sessionState,
}));

function command(commandId: RuntimeCommandEnvelope["commandId"], payload: unknown): RuntimeCommandEnvelope {
  return {
    commandId,
    commandInstanceId: `cmd_${commandId}`,
    sessionId: "workspace_smoke",
    issuedAt: at,
    payload,
  };
}
