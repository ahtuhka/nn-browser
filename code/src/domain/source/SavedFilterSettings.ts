export type EmployerFilterMode = "all" | "simple" | "advanced";

export type UnwantedEmployerRules = {
  mode: EmployerFilterMode;
  employerIdRules: string[];
  employerNameTokenRules: string[];
  booleanQuery: string;
};

export type SavedFilterSettings = {
  unwantedEmployerRules: UnwantedEmployerRules;
  unwantedKeywordRules: string[];
  updatedAt: string;
};
