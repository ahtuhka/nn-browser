export type EmployerFilterMode = "all" | "simple" | "advanced"

export type EmployerFilterRules = {
  mode: EmployerFilterMode
  employerIdRules: string[]
  employerNameTokenRules: string[]
  booleanQuery: string
}

export type SavedFilterSettingsSnapshot = {
  unwantedEmployerRules: EmployerFilterRules
  unwantedKeywordRules: string[]
}
