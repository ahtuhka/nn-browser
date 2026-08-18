export type ProviderHealthObservationRecord = {
  providerHealthObservationRecordId: string;
  provider: "deepseek_web";
  aiProcessingUnitId?: string;
  deepSeekSpaceId?: string;
  status: "healthy" | "degraded" | "provider_unavailable" | "provider_blocked" | "unknown";
  observedAt: string;
  evidenceRefs: string[];
};
