import { vacancyIdFromHhSourceInput } from "../../../external-surfaces/start-modal-shared/hhSourceInputAdapter"

export type SourceValidationState = "valid" | "invalid" | "disabled" | "duplicate"

export type SourceInputDraft = {
  enabled: boolean
  validationState: SourceValidationState
  type?: string
  url?: string
  vacancyId?: string
  sourceId?: string
  sourceAttributionKey?: string
  sourceResolutionBranch?: "active_hh_tab" | "fallback_open_search_tabs" | "fallback_open_vacancy_tabs" | "no_source_available"
}

export type RuntimeSourceInput = {
  sourceId: string
  type: "hh_search_url" | "hh_vacancy_url" | "current_hh_search" | "current_hh_vacancy"
  url: string
  enabled: true
  validationState: "valid"
  sourceAttributionKey: string
  vacancyId?: string
  sourceResolutionBranch?: SourceInputDraft["sourceResolutionBranch"]
}

export type SourceImportSummary = {
  activeSourceRows: number
  duplicateSourceRows: number
  invalidSourceRows: number
}

export function mapSourceInputsForRuntime(inputs: readonly SourceInputDraft[]): RuntimeSourceInput[] {
  return inputs
    .filter((source) => source.enabled && source.validationState === "valid")
    .map((source) => {
      if (!source.sourceId || !source.sourceAttributionKey || !source.url || !isRuntimeSourceType(source.type)) {
        throw new Error("Источник вакансий повреждён. Удалите строку и импортируйте её заново.")
      }
      const vacancyId = source.vacancyId ?? vacancyIdFromHhSourceInput(source.url)
      return {
        sourceId: source.sourceId,
        type: source.type,
        url: source.url,
        enabled: true,
        validationState: "valid",
        sourceAttributionKey: source.sourceAttributionKey,
        ...(vacancyId ? { vacancyId } : {}),
        ...(source.sourceResolutionBranch ? { sourceResolutionBranch: source.sourceResolutionBranch } : {}),
      }
    })
}

export function summarizeSourceInputsForRuntime(inputs: readonly SourceInputDraft[]): SourceImportSummary {
  return {
    activeSourceRows: mapSourceInputsForRuntime(inputs).length,
    duplicateSourceRows: inputs.filter((source) => source.validationState === "duplicate").length,
    invalidSourceRows: inputs.filter((source) => source.validationState === "invalid").length,
  }
}

function isRuntimeSourceType(value: unknown): value is RuntimeSourceInput["type"] {
  return value === "hh_search_url"
    || value === "hh_vacancy_url"
    || value === "current_hh_search"
    || value === "current_hh_vacancy"
}
