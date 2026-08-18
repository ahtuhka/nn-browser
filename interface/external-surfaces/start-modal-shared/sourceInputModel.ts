export type SourceChoiceMode = "current_context" | "uploaded_table" | null
export type SessionPlanLaunchKind = "planned_sources" | "current_context" | "uploaded_vacancy_table" | "uploaded_search_table"
export type SourceInputType = "hh_search_url" | "hh_vacancy_url" | "current_hh_search" | "current_hh_vacancy"
export type SourceResolutionBranch = "active_hh_tab" | "fallback_open_search_tabs" | "fallback_open_vacancy_tabs" | "no_source_available"
export type SourceValidationState = "valid" | "invalid" | "disabled" | "duplicate"

export type SourceColumnMapping = {
  url?: string
  type?: string
  label?: string
  enabled?: string
  notes?: string
  tags?: string
}

export type SourceInput = {
  sourceId: string
  type: SourceInputType
  url: string
  label: string
  enabled: boolean
  notes: string
  tags: string[]
  importRowNumber: number | null
  validationState: SourceValidationState
  sourceAttributionKey: string
  vacancyId?: string
  originalUrl: string
  sourceResolutionBranch?: SourceResolutionBranch
}

export type SourceImportRow = {
  rowNumber: number
  raw: Record<string, string>
  status: SourceValidationState
  originalUrl: string
  normalizedUrl: string
  type: SourceInputType | null
  label: string
  issue: string | null
}

export type SourceImportSummary = {
  totalRows: number
  validEnabled: number
  invalid: number
  disabled: number
  duplicate: number
  vacancy: number
  search: number
}

export type SourceImportDraft = {
  status: "empty" | "parsing" | "ready" | "needs_mapping" | "failed"
  fileName: string | null
  detectedColumns: string[]
  mapping: SourceColumnMapping
  tableRows: Array<Record<string, string>>
  rows: SourceImportRow[]
  sourceInputs: SourceInput[]
  validationSummary: SourceImportSummary
  launchKind: Exclude<SessionPlanLaunchKind, "current_context"> | null
  error: string | null
}

export type SessionPlanDraft = {
  planId: string
  name: string
  createdAt: string
  updatedAt: string
  launchKind: SessionPlanLaunchKind
  sources: SourceInput[]
  draftSettingsRef: string | null
  validationSummary: SourceImportSummary
  sourceStats: {
    sourcesTotal: number
    sourcesEnabled: number
    sourcesInvalid: number
    exactDuplicateSourceRows: number
  }
  uploadedFileName: string | null
  sourceResolutionBranch?: Exclude<SourceResolutionBranch, "no_source_available">
}
