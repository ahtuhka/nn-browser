import { appendAcceptanceEvidenceIndexRecord } from "../../src/runtime/artifacts/AcceptanceEvidenceIndex";
import { setCapabilityFlag } from "../../src/runtime/capability/capabilityFlags";
import { buildAcceptanceReport } from "../../src/runtime/acceptance/buildAcceptanceReport";
import { buildRuntimeTruthProjection } from "../../src/runtime/truth/buildRuntimeTruthProjection";
import { createInitialRuntimeState } from "../../src/runtime/state/RuntimeState";
import { startOrResume } from "../../src/runtime/commands/startOrResume";
import { createMemoryRuntimeSessionStore } from "../../src/runtime/storage/RuntimeSessionStore";
import { runDurableLoop } from "../../src/runtime/workflow/runDurableLoop";
import { runCollectOnlyReadiness } from "../../src/runtime/collect-readiness/runCollectOnlyReadiness";
import { buildCollectOnlyAcceptanceEvidenceRecords } from "../../src/runtime/collect-readiness/collectOnlyAcceptanceEvidence";
import { createFakeAiProviderPort } from "../../src/testing/fakes/fakeAiProviderPort";
import { createFakeHhPort } from "../../src/testing/fakes/fakeHhPort";

const sessionId = "session_collect_readiness_smoke";
const checkedAt = "2026-01-01T00:00:00.000Z";
let state = createInitialRuntimeState(sessionId, checkedAt);
state = startOrResume(state, {
  commandId: "start_or_resume",
  commandInstanceId: "cmd_collect_readiness_smoke",
  sessionId,
  issuedAt: checkedAt,
  payload: { mode: "collect", externalAiConsentAccepted: false, candidateProfileContextAccepted: false, finalSelectedSettingsPreviewAccepted: true },
});
if (state.mode !== "collect" || state.sessionState === "start_blocked") {
  throw new Error(`collect readiness smoke started in invalid state: mode=${state.mode}, sessionState=${state.sessionState}`);
}

const collectReport = await runCollectOnlyReadiness(state, createFakeHhPort(), checkedAt);
const localEvidence = buildCollectOnlyAcceptanceEvidenceRecords(checkedAt, {
  productContract: {
    passed: collectReport.blockingReasons.length === 0 && collectReport.sourceBatchAccepted && collectReport.queueFreezeVerified,
    validationRuleId: "collect_only_runtime_readiness_execution",
  },
  adapterContract: {
    passed: collectReport.blockingReasons.length === 0 && collectReport.readOnlyCollectionVerified,
    validationRuleId: "collect_only_fake_hh_port_contract_execution",
  },
});
for (const evidence of localEvidence) {
  state = {
    ...state,
    acceptanceEvidenceIndex: appendAcceptanceEvidenceIndexRecord(state.acceptanceEvidenceIndex, { ...evidence, sessionId }),
  };
}
state = {
  ...state,
  capabilityFlags: setCapabilityFlag(state.capabilityFlags, "cap.collect.enabled", true, "ready_for_collect", checkedAt, localEvidence.map((record) => record.evidenceId)),
};

const finalState = await runDurableLoop(state, { hh: createFakeHhPort(), ai: createFakeAiProviderPort() }, createMemoryRuntimeSessionStore(), 10);
const acceptanceReport = buildAcceptanceReport(finalState, checkedAt);
const truth = buildRuntimeTruthProjection(finalState, checkedAt);

console.log(JSON.stringify({
  sessionState: finalState.sessionState,
  mode: finalState.mode,
  aiProcessingUsed: collectReport.aiProcessingUsed,
  responseSubmitUsed: collectReport.responseSubmitUsed,
  sourceBatchAccepted: collectReport.sourceBatchAccepted,
  vacancyObservationVerified: collectReport.vacancyObservationVerified,
  queueFreezeVerified: collectReport.queueFreezeVerified,
  currentBrowserContextResolution: collectReport.currentBrowserContextResolution,
  releaseVerdict: acceptanceReport.releaseVerdict.verdict,
  readinessBlockingReasons: truth.readiness.integrationReadiness.blockingReasons,
  events: finalState.events.map((event) => event.type),
}, null, 2));
