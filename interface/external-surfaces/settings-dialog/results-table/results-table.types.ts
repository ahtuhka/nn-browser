export type ResultRow = Record<string, string>

export type ResultsWorkbookSource =
  | { kind: "url"; url: string; label?: string }
  | { kind: "blob"; blob: Blob; label?: string }
  | { kind: "loader"; loadWorkbook: () => Promise<Blob | null>; label?: string }
  | { kind: "workspace"; getLatestResultsWorkbook: () => Promise<Blob | null>; label?: string }

export type ResultsTableVariant = "section" | "standalone"
export type ResultsTableState = "error" | "loading" | "ready"

export type ResultsTableProps = {
  reloadToken?: string | number
  source: ResultsWorkbookSource
  title?: string
  variant?: ResultsTableVariant
}

export type ResultsTableViewProps = {
  errorMessage?: string
  onAddUnwantedEmployerRule?: (rule: string) => void
  onAddUnwantedKeywordRule?: (rule: string) => void
  headers: string[]
  rows: ResultRow[]
  sessionId?: string | null
  state: ResultsTableState
  title?: string
  variant?: ResultsTableVariant
}

export type CopyState = "idle" | "copied" | "failed"
