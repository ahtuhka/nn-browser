import type { ProviderHealthObservation } from "../contracts/deepseekObservations";
import { readDeepSeekPageObservation } from "../page-recognition/readDeepSeekPage";

export function readProviderGate(document: Document, observedAt = new Date().toISOString()): ProviderHealthObservation {
  const { observation } = readDeepSeekPageObservation(document);
  const blocker = observation.observationName === "login_gate" || observation.observationName === "provider_blocker" || observation.observationName === "provider_busy_instant_available" || observation.observationName === "provider_rate_limited_too_frequent";
  return { observedAt, provider: "deepseek", state: observation.observationName === "technical_error" ? "provider_unavailable_observed" : blocker ? "provider_blocker_observed" : "usable", diagnosticSubreason: observation.diagnostics[0], evidenceRefs: observation.evidenceRefs };
}
