import { describe, expect, it } from "vitest";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { ACCEPTANCE_ACTION_IDS, type AcceptanceActionId } from "../acceptance/acceptanceActionRegistry";
import { createAcceptanceManifest } from "../acceptance/acceptanceManifest";

describe("acceptance action registry", () => {
  it("keeps manifest actions tied to registered contract ids", () => {
    const registered = new Set<AcceptanceActionId>(Object.values(ACCEPTANCE_ACTION_IDS));
    const actions = createAcceptanceManifest().flatMap((scenario) => scenario.actions);

    expect(actions.length).toBeGreaterThan(0);
    expect(actions.every((action) => registered.has(action))).toBe(true);
  });

  it("uses current HH/runtime ids instead of stale release text", () => {
    const actions = createAcceptanceManifest().flatMap((scenario) => scenario.actions);

    expect(ACCEPTANCE_ACTION_IDS.hhReadResponseMatrix).toBe(HH_COMMAND_IDS.readResponseMatrix);
    expect(actions).toContain(HH_COMMAND_IDS.readResponseMatrix);
    expect(actions).not.toContain("hh.inspect_response_surface");

    expect(ACCEPTANCE_ACTION_IDS.queueFreezeCompleted).toBe(RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted);
    expect(actions).toContain(RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted);
    expect(actions).not.toContain("HH_QUEUE_FREEZE_COMPLETED");
  });
});
