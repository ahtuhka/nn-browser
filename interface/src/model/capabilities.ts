import type { ReleaseVerdictLevel } from "./readiness"

export type CapabilityFlagName =
  | "cap.collect.enabled"
  | "cap.ai_processing.enabled"
  | "cap.response_submit.enabled"
  | "cap.native_test_answering.enabled"
  | "cap.followup_letter_attachment.enabled"
  | "cap.resume_upkeep.enabled"
  | "cap.companion_ai.enabled"
  | "cap.market_intelligence.enabled"
  | "cap.live_smoke.enabled"
  | "cap.harness.enabled"

export type CapabilityFlagState = {
  flagName: CapabilityFlagName
  state: "disabled" | "enabled"
  readinessLevel?: ReleaseVerdictLevel
  updatedAt: string
  evidenceRefs: string[]
}

export type CockpitCapabilityView = {
  flagName: CapabilityFlagName
  label: string
  enabled: boolean
  disabledReason?: string
}

export const CAPABILITY_FLAG_NAMES: readonly CapabilityFlagName[] = Object.freeze([
  "cap.collect.enabled",
  "cap.ai_processing.enabled",
  "cap.response_submit.enabled",
  "cap.native_test_answering.enabled",
  "cap.followup_letter_attachment.enabled",
  "cap.resume_upkeep.enabled",
  "cap.companion_ai.enabled",
  "cap.market_intelligence.enabled",
  "cap.live_smoke.enabled",
  "cap.harness.enabled",
])

export const CAPABILITY_LABELS: Record<CapabilityFlagName, string> = Object.freeze({
  "cap.collect.enabled": "Сбор вакансий",
  "cap.ai_processing.enabled": "ИИ-анализ",
  "cap.response_submit.enabled": "Автоотклик",
  "cap.native_test_answering.enabled": "Тесты отклика",
  "cap.followup_letter_attachment.enabled": "Вложение письма",
  "cap.resume_upkeep.enabled": "Поднятие резюме",
  "cap.companion_ai.enabled": "ИИ-компаньон",
  "cap.market_intelligence.enabled": "Анализ рынка",
  "cap.live_smoke.enabled": "Живой smoke-тест",
  "cap.harness.enabled": "Тестовый контур",
})

export const fixtureCapabilityFlagStates: readonly CapabilityFlagState[] = Object.freeze(
  CAPABILITY_FLAG_NAMES.map((flagName): CapabilityFlagState => ({
    flagName,
    state: "disabled",
    updatedAt: "fixture",
    evidenceRefs: [],
  })),
)

export const capabilityFlagStatesAllDisabled = fixtureCapabilityFlagStates

export function createCockpitCapabilityView(states: readonly CapabilityFlagState[]): CockpitCapabilityView[] {
  return states.map((state) => ({
    flagName: state.flagName,
    label: CAPABILITY_LABELS[state.flagName],
    enabled: state.state === "enabled",
    disabledReason: state.state === "enabled" ? undefined : "Возможность станет доступна после проверок готовности.",
  }))
}

export function enabledCapabilityNames(states: readonly CapabilityFlagState[]): CapabilityFlagName[] {
  return states.filter((state) => state.state === "enabled").map((state) => state.flagName)
}
