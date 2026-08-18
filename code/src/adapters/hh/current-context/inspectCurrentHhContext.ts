import type { HhAdapterCommandResult } from "../contracts/HhAdapterCommandResult";
import { HH_COMMAND_IDS } from "../contracts/hhCommandIds";
import type { HhCurrentContextResolverInput } from "./resolveCurrentHhSource";
import { resolveCurrentHhSource } from "./resolveCurrentHhSource";
import type { HhCurrentContextResolutionObservation } from "./HhCurrentContextResolutionObservation";

export type HhInspectCurrentContextInput = HhCurrentContextResolverInput & {
  operationId: string;
};

export function inspectCurrentHhContext(
  input: HhInspectCurrentContextInput,
): HhAdapterCommandResult<HhCurrentContextResolutionObservation> {
  const observation = resolveCurrentHhSource(input);
  const diagnostics = {
    operationId: input.operationId,
    commandId: HH_COMMAND_IDS.inspectCurrentContext,
    confidence: observation.status === "resolved" ? "high" as const : "medium" as const,
    sourceId: observation.sourceInput?.sourceId,
    sourceAttributionKey: observation.sourceInput?.sourceAttributionKey,
    notes: observation.diagnostics,
  };

  if (observation.status === "resolved") {
    return { kind: "success", observation, diagnostics };
  }

  return {
    kind: "safe_terminal_state",
    terminal: { reason: "no_source_available", observation },
    diagnostics,
  };
}
