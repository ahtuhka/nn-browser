import { createInitialRuntimeState, createMemoryRuntimeSessionStore, RUNTIME_COMMAND_ID_MAP, runDurableLoop, startOrResume } from "../runtime/index";
import { createFakeHhPort } from "./fakes/fakeHhPort";
import { createFakeAiProviderPort } from "./fakes/fakeAiProviderPort";
import { setCapabilityFlag } from "../runtime/capability/capabilityFlags";
import { createDeepSeekSpacePool } from "../runtime/deepseek-space-pool/DeepSeekSpacePool";
import type { HhPort } from "../runtime/ports/HhPort";
import { testAiSessionSnapshot } from "../runtime/__tests__/fitContractTestFixture";

export async function runHappyPath(hh: HhPort = createFakeHhPort()) {
  const sessionId = "session_fake_1";
  const initial = { ...createInitialRuntimeState(sessionId), deepSeekSpacePool: createDeepSeekSpacePool(["deepseek-test-space"]) };
  const issuedAt = new Date().toISOString();
  const aiReady = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", issuedAt, ["test:ai_processing_enabled"]);
  const marketReady = setCapabilityFlag(aiReady, "cap.market_intelligence.enabled", true, "ready_with_limited_scope", issuedAt, ["test:market_intelligence_enabled"]);
  const companionReady = setCapabilityFlag(marketReady, "cap.companion_ai.enabled", true, "ready_with_limited_scope", issuedAt, ["test:companion_ai_enabled"]);
  const started = startOrResume({ ...initial, releaseCapabilityFlags: companionReady }, {
    commandId: RUNTIME_COMMAND_ID_MAP.startOrResume,
    commandInstanceId: "cmd_start_1",
    sessionId,
    issuedAt,
    payload: {
      mode: "collect_plus_process",
      externalAiConsentAccepted: true,
      candidateProfileContextAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
      sessionSnapshot: testAiSessionSnapshot(sessionId, "collect_plus_process", issuedAt),
    },
  });
  return runDurableLoop(started, { hh, ai: createFakeAiProviderPort() }, createMemoryRuntimeSessionStore());
}
