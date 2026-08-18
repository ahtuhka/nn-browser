export type UiSpecTraceabilityRow = {
  spec: string
  requirement: string
  implementation: string
  verification: string
}

export const uiSpecTraceabilityMatrix: UiSpecTraceabilityRow[] = [
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §Bottom Dock",
    requirement: "Профиль / Фильтры / Режим работы / Результаты / Настройки",
    implementation: "SETTINGS_TAB_LABELS, settingsTabs, dockToSettingsTab",
    verification: "tools/check-spec-vocabulary.mjs checks required dock labels",
  },
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §Command Bar Contracts",
    requirement: "RuntimeCommandEnvelope command: start_or_resume / pause_session / restart_session",
    implementation: "CockpitUiCommand, uiControlRegistry, CommandBar",
    verification: "TypeScript command union and registry required values",
  },
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §Modes",
    requirement: "collect / collect_plus_process / collect_plus_process_plus_respond with Russian labels",
    implementation: "RunMode, RUN_MODE_LABELS, START_FLOW_CONTRACTS",
    verification: "tools/check-spec-vocabulary.mjs required texts and enum values",
  },
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §Counter Panel",
    requirement: "Сбор / Аналитика / Отклики plus duplicate policy, route policy, dailyResponseLimit 1..200",
    implementation: "CounterPanel, COUNTER_COLUMN_LABELS, uiControlRegistry",
    verification: "TypeScript controlled props and dailyResponseLimit clamp 1..200",
  },
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §Start Flow Contracts",
    requirement: "collect: 3 slides; desktop process/respond: 8 slides including DeepSeek Account Spaces; extension process/respond: the legacy 7-slide path",
    implementation: "START_FLOW_CONTRACTS, DESKTOP_START_FLOW_CONTRACTS and Start modal reducers",
    verification: "tools/check-spec-vocabulary.mjs validates StartFlow contract slide count",
  },
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §General Settings Contracts",
    requirement: "UiPreferences.themeMode, soundsEnabled and adBlockEnabled",
    implementation: "SettingsDialogState.general, uiControlRegistry, GeneralSettingsTab",
    verification: "assistant animation follows the operating-system reduced-motion preference; ad blocking states its network dependency in the control copy",
  },
  {
    spec: "07_UI_DESIGN_COPY_SYSTEM §Results, Journal, And Report Contracts",
    requirement: "Results table, Нужно внимание subset, Journal, Final Report sections",
    implementation: "ResultsTableView, JournalSurfaceDialog, FinalReport",
    verification: "required visible text and final-report section checks",
  },
  {
    spec: "12_SESSION_RESULTS_DATA_CONTRACT §User-Facing Results XLSX Columns",
    requirement: "export only APPROVED_RESULTS_EXPORT_HEADERS",
    implementation: "resultsExportSchema, exportCockpitRows, ResultsTable schema",
    verification: "results export schema required values",
  },
]
