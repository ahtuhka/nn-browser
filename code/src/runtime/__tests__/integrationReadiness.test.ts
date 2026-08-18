import { expect, it } from "vitest";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { createBridgeBackedHhPort } from "../integration-readiness/BridgeBackedHhPort";
import { acceptCurrentBrowserContextObservation } from "../integration-readiness/CurrentBrowserContextResolution";
import { createFakeHhContentActionPort } from "../../testing/fakes/fakeBridgePorts";
import { buildIntegrationReadinessReport } from "../integration-readiness/buildIntegrationReadinessReport";
import { createInitialRuntimeState } from "../state/RuntimeState";

it("keeps current browser context resolution on the hh adapter/runtime boundary", async () => {
  const hh = createBridgeBackedHhPort(createFakeHhContentActionPort(), 101);
  const result = await hh.inspectCurrentContext({
    commandId: HH_COMMAND_IDS.inspectCurrentContext,
    operationId: "op_inspect_current_context_1",
    sessionId: "session_integration_1",
    correlationId: "corr_session_integration_1",
  });
  expect(result.kind).toBe("success");
  if (result.kind !== "success") return;
  const accepted = acceptCurrentBrowserContextObservation(result.observation);
  expect(accepted.resolution).toBe("fallback_open_search_tabs");
  expect(accepted.sourceBatch?.sources[0]?.sourceResolutionBranch).toBe("fallback_open_search_tabs");
});

it("reports only readiness signals connected to runtime evidence", () => {
  const report = buildIntegrationReadinessReport(createInitialRuntimeState("session_readiness_shape", "2026-01-01T00:00:00.000Z"));

  expect(report).toEqual({
    targetReadiness: "ready_for_collect",
    bridgeJobLifecycleVerified: false,
    hhReadOnlyAdapterContractVerified: false,
    collectOnlyAcceptanceVerified: false,
    blockingReasons: [
      "bridge_job_lifecycle_evidence_missing",
      "collect_only_acceptance_evidence_missing:product_contract_unit_evidence",
    ],
  });
});
