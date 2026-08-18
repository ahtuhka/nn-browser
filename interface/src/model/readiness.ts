import { capabilityFlagStatesAllDisabled, enabledCapabilityNames, type CapabilityFlagName, type CapabilityFlagState } from "./capabilities"

export type ReleaseVerdictLevel =
  | "not_ready"
  | "ready_for_collect"
  | "ready_for_ai_processing"
  | "ready_for_full_response"
  | "ready_with_limited_scope"

export type ReleaseVerdict = {
  verdict: ReleaseVerdictLevel
  blockingReasons: string[]
  limitedScopeReasons: string[]
  evidenceRefs: string[]
}

export const missingReadinessGates = ["assets", "safety", "hh", "deepseek", "live-smoke"] as const

export type MissingReadinessGate = (typeof missingReadinessGates)[number]

export type ExtensionReadiness = {
  releaseVerdict: ReleaseVerdict
  enabledCapabilities: ReadonlyArray<CapabilityFlagName>
  missingGates: readonly MissingReadinessGate[]
  capabilityFlagStates: readonly CapabilityFlagState[]
}

export const notReadyReleaseVerdict: ReleaseVerdict = Object.freeze({
  verdict: "not_ready",
  blockingReasons: ["assets", "safety", "hh", "deepseek", "live-smoke"],
  limitedScopeReasons: [],
  evidenceRefs: [],
})

export const readiness: ExtensionReadiness = Object.freeze({
  releaseVerdict: notReadyReleaseVerdict,
  enabledCapabilities: enabledCapabilityNames(capabilityFlagStatesAllDisabled),
  missingGates: missingReadinessGates,
  capabilityFlagStates: capabilityFlagStatesAllDisabled,
})

export function renderReleaseVerdict(verdict: ReleaseVerdictLevel): string {
  switch (verdict) {
    case "not_ready": return "Не готово"
    case "ready_for_collect": return "Готово к сбору"
    case "ready_for_ai_processing": return "Готово к сбору и AI-анализу"
    case "ready_for_full_response": return "Готово к откликам"
    case "ready_with_limited_scope": return "Готово с ограничениями"
  }
}
