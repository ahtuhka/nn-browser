import { profileFields } from "../../../external-surfaces/start-modal-shared/candidateProfileFields"
import type { ProfileFieldKey } from "../../../external-surfaces/start-modal-shared/candidateProfileModel"

export const START_WIZARD_PROFILE_DRAFT_KEY = "nn.startWizard.profileDraft.v1"

export type StartWizardProfileDraft = Partial<Record<ProfileFieldKey, string>>

// Черновик мастера живёт отдельно от подтверждённого профиля: закрытие окна больше
// не стирает написанное, но и не переписывает канонический профиль до явного старта.
export function readStartWizardProfileDraft(): StartWizardProfileDraft {
  try {
    if (typeof window === "undefined") return {}
    const raw = window.localStorage.getItem(START_WIZARD_PROFILE_DRAFT_KEY)
    return raw ? filledFields(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

export function writeStartWizardProfileDraft(draft: StartWizardProfileDraft): void {
  try {
    if (typeof window === "undefined") return
    const filled = filledFields(draft)
    if (Object.keys(filled).length === 0) return
    window.localStorage.setItem(START_WIZARD_PROFILE_DRAFT_KEY, JSON.stringify(filled))
  } catch {
    return
  }
}

export function clearStartWizardProfileDraft(): void {
  try {
    if (typeof window === "undefined") return
    window.localStorage.removeItem(START_WIZARD_PROFILE_DRAFT_KEY)
  } catch {
    return
  }
}

// Пустые поля не сохраняются и не подмешиваются: черновик умеет только дополнять
// сохранённый профиль, но никогда не стирает его.
function filledFields(value: unknown): StartWizardProfileDraft {
  if (typeof value !== "object" || value === null) return {}
  const source = value as Record<string, unknown>
  const draft: StartWizardProfileDraft = {}
  for (const field of profileFields) {
    const text = source[field.key]
    if (typeof text === "string" && text.trim()) draft[field.key] = text
  }
  return draft
}
