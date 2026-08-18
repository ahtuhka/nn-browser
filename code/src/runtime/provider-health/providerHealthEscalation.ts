import type { ProviderHealthObservationRecord } from "../../domain/blockers/ProviderHealthObservationRecord";
import type { RuntimeState } from "../state/RuntimeState";

export function buildDeepSeekProviderHealthObservation(input: {
  state: RuntimeState;
  status: ProviderHealthObservationRecord["status"];
  reason: string;
  evidenceRefs: readonly string[];
  observedAt: string;
  deepSeekSpaceId?: string;
}): ProviderHealthObservationRecord {
  const vacancyId = input.state.currentVacancy?.vacancyId ?? input.state.queue[input.state.queueCursor]?.vacancyId ?? "unknown_vacancy";
  const aiProcessingUnitId = `ai_unit_${input.state.sessionId}_${vacancyId}`;
  return {
    providerHealthObservationRecordId: `provider_health_${input.state.sessionId}_${vacancyId}_${input.status}_${input.observedAt.replace(/[-:.]/g, "")}`,
    provider: "deepseek_web",
    aiProcessingUnitId,
    deepSeekSpaceId: input.deepSeekSpaceId,
    status: input.status,
    observedAt: input.observedAt,
    evidenceRefs: [...input.evidenceRefs, input.reason],
  };
}

export function countDistinctProviderHealthUnits(
  records: readonly ProviderHealthObservationRecord[],
  status: ProviderHealthObservationRecord["status"],
): number {
  return new Set(records.filter((record) => record.provider === "deepseek_web" && record.status === status).map((record) => record.aiProcessingUnitId ?? record.providerHealthObservationRecordId)).size;
}
