import { describe, expect, it } from "vitest";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import { createFakeDeepSeekTabActionPort } from "../../testing/fakes/fakeBridgePorts";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { createBridgeBackedAiProviderPort } from "../integration-readiness/BridgeBackedAiProviderPort";

describe("AiProviderPort contract", () => {
  it("returns provider output through AdapterCommandResult without becoming a product decision", async () => {
    const state = createInitialRuntimeState("session_ai_port_contract", "2026-01-01T00:00:00.000Z");
    const truthBefore = buildRuntimeTruthProjection(state, "2026-01-01T00:00:00.000Z");
    const ai = createBridgeBackedAiProviderPort(createFakeDeepSeekTabActionPort(), 202);

    const result = await ai.runStage({
      commandId: DEEPSEEK_COMMAND_IDS.submitPrompt,
      operationId: "op_ai_port_contract_stage1",
      sessionId: state.sessionId,
      correlationId: "corr_ai_port_contract",
      aiTaskId: "ai_task_port_contract_stage1",
      stage: "stage1_route_fit_capsule",
      promptText: "Classify vacancy using author-approved prompt contract.",
      promptHash: "prompt_hash_port_contract_stage1",
      timeoutMs: 30000,
      attemptNumber: 1,
    });
    const truthAfter = buildRuntimeTruthProjection(state, "2026-01-01T00:00:00.000Z");

    expect(result.kind).toBe("retryable_infrastructure_error");
    expect(truthAfter.identity.lastEventSeq).toBe(truthBefore.identity.lastEventSeq);
    expect(truthAfter.analytics.routeGoodCount).toBe(truthBefore.analytics.routeGoodCount);
    if (result.kind !== "retryable_infrastructure_error") return;
    expect(result.reason).toBe("synthetic_harness_evidence_required_before_provider_transfer");
  });
});
