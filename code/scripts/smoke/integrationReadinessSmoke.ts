import { HH_COMMAND_IDS } from "../../src/adapters/hh/contracts/hhCommandIds";
import { createBridgeBackedHhPort } from "../../src/runtime/integration-readiness/BridgeBackedHhPort";
import { acceptCurrentBrowserContextObservation } from "../../src/runtime/integration-readiness/CurrentBrowserContextResolution";
import { createFakeHhContentActionPort } from "../../src/testing/fakes/fakeBridgePorts";

const hh = createBridgeBackedHhPort(createFakeHhContentActionPort(), 101);
const result = await hh.inspectCurrentContext({
  commandId: HH_COMMAND_IDS.inspectCurrentContext,
  operationId: "op_inspect_current_context_smoke",
  sessionId: "session_integration_smoke",
  correlationId: "corr_session_integration_smoke",
});
if (result.kind !== "success") throw new Error(`unexpected bridge result ${result.kind}`);
const accepted = acceptCurrentBrowserContextObservation(result.observation);

console.log(JSON.stringify({
  currentBrowserContextResolution: accepted.resolution,
  sourceResolutionBranch: accepted.sourceBatch?.sources[0]?.sourceResolutionBranch,
}, null, 2));
