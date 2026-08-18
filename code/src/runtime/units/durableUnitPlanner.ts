import type { DurableUnitRecord } from "../contracts/DurableUnitRecord";
import type { RuntimeState } from "../state/RuntimeState";
import type { WorkflowEffect } from "../workflow/effectTypes";
import { createDurableUnitId } from "./durableUnitId";
import { classifyWorkflowEffect } from "./effectClassification";
import { createAdapterCommandDispatchWithPromptIdentity } from "../adapter-dispatch/adapterCommandDispatcher";

export async function planDurableUnit(state: RuntimeState, effect: WorkflowEffect, now: string): Promise<DurableUnitRecord> {
  const vacancyId = state.currentVacancy?.vacancyId ?? state.queue[state.queueCursor]?.vacancyId;
  const adapterCommandDispatch = await createAdapterCommandDispatchWithPromptIdentity(state, effect, now);
  return {
    durableUnitId: createDurableUnitId(state, effect),
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    vacancyId,
    effectKind: classifyWorkflowEffect(effect),
    effect,
    status: "planned",
    phase: "before_effect",
    wakeReasonId: state.currentWakeReasonId,
    bridgeJobId: adapterCommandDispatch?.bridgeJobId,
    adapterCommandId: adapterCommandDispatch?.commandId,
    attemptNumber: 1,
    evidenceRefs: [],
    diagnostics: adapterCommandDispatch ? { adapterCommandDispatchId: adapterCommandDispatch.adapterCommandDispatchId, ...adapterCommandDispatch.diagnostics } : {},
    createdAt: now,
    updatedAt: now,
  };
}
