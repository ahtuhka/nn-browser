import type { CockpitStartSnapshot } from "../model/cockpitUiState"

export const RUNTIME_COMMAND_ID_MAP = {
  startOrResume: "start_or_resume",
  pauseSession: "pause_session",
  restartSession: "restart_session",
  verifyBlockerResolution: "verify_blocker_resolution",
  openDeepSeekSurface: "open_deepseek_surface",
  openJournalSurface: "open_journal_surface",
  reconnectWorkspace: "reconnect_workspace",
  deleteLocalProductData: "delete_local_product_data",
  saveFilterSettings: "save_filter_settings",
  addUnwantedEmployerRule: "add_unwanted_employer_rule",
  addUnwantedKeywordRule: "add_unwanted_keyword_rule",
} as const

export const RUNTIME_COMMAND_IDS = Object.values(RUNTIME_COMMAND_ID_MAP)

export type RuntimeCommandId = (typeof RUNTIME_COMMAND_IDS)[number]

export type RuntimeCommandEnvelope = {
  commandId: RuntimeCommandId
  sessionId: string | null
  correlationId: string
  createdAt: string
  payload: Record<string, unknown>
}

export type RuntimeCommandContext = {
  sessionId: string | null
  correlationId: string
  now: string
}

export type RuntimeStartPayload = {
  mode?: CockpitStartSnapshot["runMode"]
  externalAiConsentAccepted?: boolean
  candidateProfileContextAccepted?: boolean
  finalSelectedSettingsPreviewAccepted?: boolean
  routeResponsePolicy?: "respond_good_only" | "respond_good_and_meh"
  sessionSnapshot?: Record<string, unknown>
  sourceBatch?: Record<string, unknown>
}
