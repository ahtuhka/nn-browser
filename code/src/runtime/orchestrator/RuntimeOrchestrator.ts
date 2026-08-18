import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimePorts } from "../workflow/executeEffect";
import type { RuntimeSessionStore } from "../storage/RuntimeSessionStore";
import { DEFAULT_DURABLE_LOOP_MAX_STEPS, runDurableLoop } from "../workflow/runDurableLoop";
import { runParkingResumeCheck } from "./parkingResumeRunner";
import type { WakeReasonId } from "../contracts/wakeReasons";
import { findOpenParkingResumeRecord } from "../parking/ParkingResumeLedger";
import { runTurboStep, runTurboUntilIdle, turboQueueInProgress, turboRequested, type TurboRuntimeHooks } from "../turbo/TurboRuntime";

export type RuntimeOrchestrator = {
  step(state: RuntimeState): Promise<RuntimeState>;
  runUntilIdle(state: RuntimeState, maxSteps?: number): Promise<RuntimeState>;
  wake(state: RuntimeState, wakeReasonId: WakeReasonId): Promise<RuntimeState>;
};

export function createRuntimeOrchestrator(ports: RuntimePorts, store: RuntimeSessionStore, turboHooks: TurboRuntimeHooks = {}): RuntimeOrchestrator {
  return {
    async step(state) {
      return turboQueueInProgress(state)
        ? runTurboStep(state, ports, store, turboHooks)
        : runDurableLoop(state, ports, store, 1, "yield");
    },
    async runUntilIdle(state, maxSteps = DEFAULT_DURABLE_LOOP_MAX_STEPS) {
      if (!turboRequested(state)) return runDurableLoop(state, ports, store, maxSteps);
      let current = state;
      for (let step = 0; step < maxSteps; step += 1) {
        const before = progressSignature(current);
        current = turboQueueInProgress(current)
          ? await runTurboUntilIdle(current, ports, store, maxSteps, turboHooks)
          : await runDurableLoop(current, ports, store, 1, "yield");
        if (String(current.sessionState) === "done" || current.sessionState === "paused_by_user" || current.sessionState === "failed_with_unresolved_action") return current;
        if (progressSignature(current) === before) return current;
      }
      return current;
    },
    async wake(state, wakeReasonId) {
      const checkedState = runParkingResumeCheck(state, wakeReasonId, new Date().toISOString());
      if (checkedState !== state) await store.writeSession(checkedState);
      const openParking = findOpenParkingResumeRecord(checkedState.parkingResumeLedger);
      if (openParking && !openParking.verifiedClearAt) return checkedState;
      return turboQueueInProgress(checkedState)
        ? runTurboUntilIdle(checkedState, ports, store, undefined, turboHooks)
        : runDurableLoop(checkedState, ports, store, 1, "yield");
    },
  };
}

function progressSignature(state: RuntimeState): string {
  const lanes = state.turboRuntime?.lanes.map((lane) => `${lane.laneId}:${lane.status}:${lane.vacancyId ?? ""}:${lane.runtime?.events.length ?? 0}`).join("|") ?? "";
  return `${state.sessionState}:${state.events.length}:${state.hhVacancyTerminals.length}:${state.durableUnits.length}:${lanes}`;
}
