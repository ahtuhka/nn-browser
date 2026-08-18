import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { NetworkHealthPort, NetworkProbeResult } from "../ports/NetworkHealthPort";
import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimePorts } from "./executeEffect";
import type { WorkflowEffect } from "./effectTypes";

export type NetworkPreflightOptions = {
  probeTimeoutMs?: number;
};

type EffectExecutor = () => Promise<RuntimeEventRecord>;

const DEFAULT_NETWORK_PROBE_TIMEOUT_MS = 5000;

const NETWORK_PREFLIGHT_EFFECTS: ReadonlySet<WorkflowEffect["type"]> = new Set([
  "DEEPSEEK_STAGE0_PROMPT_INJECTION_SANITIZE",
  "DEEPSEEK_STAGE1_ROUTE_FIT_CAPSULE",
  "DEEPSEEK_STAGE2_RESPONSE_PLAN_FIXED_RESUME",
  "DEEPSEEK_STAGE3_COVER_LETTER",
  "DEEPSEEK_NATIVE_TEST_ANSWER",
  "RUN_MARKET_INTELLIGENCE_REPORT",
  "RUN_COMPANION_FINAL_SESSION_REPORT",
]);

export async function runEffectWithNetworkPreflight(
  state: RuntimeState,
  effect: WorkflowEffect,
  ports: RuntimePorts,
  execute: EffectExecutor,
  options: NetworkPreflightOptions = {},
): Promise<RuntimeEventRecord> {
  if (!ports.network || !NETWORK_PREFLIGHT_EFFECTS.has(effect.type)) return execute();
  const checkedAt = new Date().toISOString();
  const probeTimeoutMs = Math.max(1000, options.probeTimeoutMs ?? DEFAULT_NETWORK_PROBE_TIMEOUT_MS);
  const probe = await probeConnectivity(ports.network, state, effect, probeTimeoutMs);
  if (probe?.kind === "offline") return networkWaitEvent(state, effect, probe, checkedAt);
  return execute();
}

async function probeConnectivity(
  network: NetworkHealthPort,
  state: RuntimeState,
  effect: WorkflowEffect,
  timeoutMs: number,
): Promise<NetworkProbeResult | null> {
  try {
    return await network.probeConnectivity({
      operationId: `op_network_probe_${state.sessionId}_${effect.type}`,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      targets: ["hh", "deepseek"],
      timeoutMs,
      reason: `external_effect_preflight:${effect.type}`,
    });
  } catch {
    return null;
  }
}

function networkWaitEvent(
  state: RuntimeState,
  effect: WorkflowEffect,
  probe: Extract<NetworkProbeResult, { kind: "offline" }>,
  checkedAt: string,
): RuntimeEventRecord {
  const eventSeq = state.events.length + 1;
  const evidenceRefs = [`network_probe:offline:${probe.failedTargets.join(",")}`];
  return {
    eventId: `${RUNTIME_EVENT_TYPES.sessionParked}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionParked,
    occurredAt: checkedAt,
    payload: {
      record: {
        parkingResumeRecordId: `parking_network_${state.sessionId}_${checkedAt.replace(/[-:.]/g, "")}`,
        sessionId: state.sessionId,
        kind: "network_wait",
        parkedSessionState: "network_wait",
        queueCursor: state.queueCursor,
        wakeReasonId: WAKE_REASON_ID_MAP.adapterRetryDelay,
        conditionEvidenceRefs: evidenceRefs,
        parkedAt: checkedAt,
        diagnostics: {
          reason: "network_connectivity_unavailable",
          workflowEffectType: effect.type,
          failedTargets: probe.failedTargets,
          reachableTargets: probe.reachableTargets,
          probeDiagnostics: probe.diagnostics,
        },
      },
    },
    evidenceRefs,
  };
}
