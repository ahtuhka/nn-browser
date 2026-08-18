import { describe, expect, it, vi } from "vitest";
import { createFakeAiProviderPort } from "../../testing/fakes/fakeAiProviderPort";
import { createFakeHhPort } from "../../testing/fakes/fakeHhPort";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { RuntimePorts } from "../workflow/executeEffect";
import { runEffectWithNetworkPreflight } from "../workflow/networkEffectPreflight";
import { createInitialRuntimeState } from "../state/RuntimeState";

describe("network effect preflight", () => {
  it("parks before starting a DeepSeek effect when hh.ru and DeepSeek are both unreachable", async () => {
    const state = createInitialRuntimeState("session_network_watch");
    const ports: RuntimePorts = {
      hh: createFakeHhPort(),
      ai: createFakeAiProviderPort(),
      network: {
        probeConnectivity: vi.fn(async (input) => ({
          kind: "offline" as const,
          checkedAt: "2026-01-01T00:00:02.000Z",
          targets: input.targets,
          reachableTargets: [],
          failedTargets: input.targets,
          diagnostics: ["hh:failed:Failed to fetch", "deepseek:failed:Failed to fetch"],
        })),
      },
    };
    const execute = vi.fn();

    const event = await runEffectWithNetworkPreflight(
      state,
      { type: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" },
      ports,
      execute,
      { probeTimeoutMs: 1000 },
    );

    expect(execute).not.toHaveBeenCalled();
    expect(ports.network?.probeConnectivity).toHaveBeenCalledWith(expect.objectContaining({ reason: "external_effect_preflight:DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" }));
    expect(event.type).toBe(RUNTIME_EVENT_TYPES.sessionParked);
    expect(event.payload.record).toMatchObject({
      kind: "network_wait",
      parkedSessionState: "network_wait",
      diagnostics: {
        reason: "network_connectivity_unavailable",
        workflowEffectType: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE",
        failedTargets: ["hh", "deepseek"],
      },
    });
  });

  it("executes exactly once after a reachable preflight and never races it against parking", async () => {
    const state = createInitialRuntimeState("session_network_online");
    const ports: RuntimePorts = {
      hh: createFakeHhPort(),
      ai: createFakeAiProviderPort(),
      network: {
        probeConnectivity: vi.fn(async (input) => ({
          kind: "online" as const,
          checkedAt: "2026-01-01T00:00:02.000Z",
          targets: input.targets,
          reachableTargets: input.targets,
          failedTargets: [],
          diagnostics: ["hh:reachable", "deepseek:reachable"],
        })),
      },
    };
    const completed = {
      eventId: "AI_STAGE1_ACCEPTED_1",
      eventSeq: 1,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      type: RUNTIME_EVENT_TYPES.aiStage1Accepted,
      occurredAt: "2026-01-01T00:00:03.000Z",
      payload: {},
    };
    const execute = vi.fn(async () => completed);

    const event = await runEffectWithNetworkPreflight(state, { type: "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE" }, ports, execute);

    expect(execute).toHaveBeenCalledOnce();
    expect(event).toBe(completed);
  });
});
