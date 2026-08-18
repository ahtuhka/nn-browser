import { describe, expect, it } from "vitest";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { createFakeHhContentActionPort } from "../../testing/fakes/fakeBridgePorts";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { createBridgeBackedHhPort } from "../integration-readiness/BridgeBackedHhPort";
import type { HhContentActionPort } from "../ports/HhContentActionPort";

describe("HhPort contract", () => {
  it("returns AdapterCommandResult observations without becoming RuntimeTruthProjection", async () => {
    const state = createInitialRuntimeState("session_hh_port_contract", "2026-01-01T00:00:00.000Z");
    const truthBefore = buildRuntimeTruthProjection(state, "2026-01-01T00:00:00.000Z");
    const hh = createBridgeBackedHhPort(createFakeHhContentActionPort(), 101);

    const result = await hh.collectSearchPage({
      commandId: HH_COMMAND_IDS.collectSearchPage,
      operationId: "op_hh_port_contract_collect_search_page",
      sessionId: state.sessionId,
      correlationId: "corr_hh_port_contract",
      sourceId: "source_batch_bridge_1",
      url: "https://hh.ru/search/vacancy",
    });
    const truthAfter = buildRuntimeTruthProjection(state, "2026-01-01T00:00:00.000Z");

    expect(result.kind).toBe("success");
    expect(truthAfter.identity.lastEventSeq).toBe(truthBefore.identity.lastEventSeq);
    expect(truthAfter.collection.collectedCandidates).toBe(truthBefore.collection.collectedCandidates);
    if (result.kind !== "success") return;
    expect("route" in result.observation).toBe(false);
    expect(result.observation.candidates[0].vacancyId).toBe("hh:bridge-1");
  });

  it("keeps read-only collect separate from response submit commands", async () => {
    const hh = createBridgeBackedHhPort(createFakeHhContentActionPort(), 101);
    const result = await hh.scrapeVacancy({
      commandId: HH_COMMAND_IDS.scrapeVacancy,
      operationId: "op_hh_port_contract_scrape_vacancy",
      sessionId: "session_hh_port_contract",
      correlationId: "corr_hh_port_contract",
      vacancy: {
        vacancyId: "hh:bridge-1",
        sourceId: "source_batch_bridge_1",
        sourceAttributionKey: "bridge-search",
        url: "https://hh.ru/vacancy/bridge-1",
        title: "Chrome Extension Developer",
      },
    });

    expect(result.kind).toBe("success");
    if (result.kind !== "success") return;
    expect(result.diagnostics.commandId).toBe("hh.scrape_vacancy");
    expect(result.observation.vacancy.vacancyId).toBe("hh:bridge-1");
    expect(result.observation.responseAvailable).toBe(true);
  });

  it("routes submit only as an explicit Capital command without changing its denial", async () => {
    let bridgedCommandId = "";
    const port: HhContentActionPort = {
      async runHhBridgeJob(envelope) {
        bridgedCommandId = envelope.commandId;
        return {
          bridgeJobId: envelope.bridgeJobId, sessionId: envelope.sessionId, correlationId: envelope.correlationId, commandId: envelope.commandId,
          status: "succeeded", startedAt: envelope.createdAt, finishedAt: envelope.createdAt, timeoutMs: envelope.timeoutMs, attempt: envelope.attempt,
          evidenceRefs: [], diagnostics: {},
          adapterCommandResult: {
            kind: "success",
            observation: {
              attemptId: "attempt_42", vacancyId: "42", canonicalUrl: "https://hh.ru/vacancy/42", attemptNumber: 1,
              responseGateRecordId: "gate_42", responseSafetyAllowed: false, clickStatus: "not_attempted", clickConfidence: "none",
              diagnostics: ["submit_authorization_missing_or_invalid"], evidenceRefs: [],
            },
            diagnostics: { operationId: "submit_42", commandId: HH_COMMAND_IDS.submitResponseAttempt, confidence: "high" },
          },
        };
      },
    };
    const hh = createBridgeBackedHhPort(port, 101);
    const result = await hh.submitResponseAttempt!({
      commandId: HH_COMMAND_IDS.submitResponseAttempt, operationId: "submit_42", sessionId: "session_42", correlationId: "corr_42",
      vacancyId: "42", canonicalUrl: "https://hh.ru/vacancy/42", responseGateRecordId: "gate_42", attemptNumber: 1,
      beforeSubmitSnapshotRef: "snapshot_42", responseFormSnapshotRef: "snapshot_42",
      authorization: {
        authority: "capital_runtime", decision: "deny", authorizationId: "deny_42", sessionId: "session_42", vacancyId: "42",
        canonicalUrl: "https://hh.ru/vacancy/42", responseGateRecordId: "gate_42", responseFormSnapshotRef: "snapshot_42",
        capabilityFlag: "cap.response_submit.enabled", requiredRedGateIds: [], passedRedGateIds: [], browserEvidenceRefs: [],
        liveSmokeEvidenceRefs: [], manualAccountEvidenceRefs: [], issuedAt: "2026-01-01T00:00:00.000Z", reasonCodes: ["cap_response_submit_not_enabled"],
      },
    });

    expect(bridgedCommandId).toBe(HH_COMMAND_IDS.submitResponseAttempt);
    expect(result.kind).toBe("success");
    if (result.kind === "success") expect(result.observation.clickStatus).toBe("not_attempted");
  });
});
