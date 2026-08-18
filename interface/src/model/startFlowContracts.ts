import type { RunMode } from "./cockpitRuntimeViewProjection"

export type StartFlowSlideId =
  | "ai_data_transfer_consent"
  | "deepseek_account_spaces"
  | "candidate_profile_completeness"
  | "source_selection"
  | "filters"
  | "schedule_settings"
  | "response_policy_and_schedule_settings"
  | "resume_policy"
  | "selected_settings_preview"

export type StartFlowContract = {
  runMode: RunMode
  userFacingLabel: string
  slideOrder: readonly StartFlowSlideId[]
}

export const START_FLOW_CONTRACTS: Record<RunMode, StartFlowContract> = {
  collect: {
    runMode: "collect",
    userFacingLabel: "Только сбор",
    slideOrder: ["source_selection", "filters", "selected_settings_preview"],
  },
  collect_plus_process: {
    runMode: "collect_plus_process",
    userFacingLabel: "Сбор + Анализ",
    slideOrder: [
      "ai_data_transfer_consent",
      "candidate_profile_completeness",
      "source_selection",
      "filters",
      "schedule_settings",
      "resume_policy",
      "selected_settings_preview",
    ],
  },
  collect_plus_process_plus_respond: {
    runMode: "collect_plus_process_plus_respond",
    userFacingLabel: "Сбор + Анализ + Отклик",
    slideOrder: [
      "ai_data_transfer_consent",
      "candidate_profile_completeness",
      "source_selection",
      "filters",
      "response_policy_and_schedule_settings",
      "resume_policy",
      "selected_settings_preview",
    ],
  },
}

export const DESKTOP_START_FLOW_CONTRACTS: Record<RunMode, StartFlowContract> = {
  collect: START_FLOW_CONTRACTS.collect,
  collect_plus_process: {
    ...START_FLOW_CONTRACTS.collect_plus_process,
    slideOrder: ["ai_data_transfer_consent", "deepseek_account_spaces", ...START_FLOW_CONTRACTS.collect_plus_process.slideOrder.slice(1)],
  },
  collect_plus_process_plus_respond: {
    ...START_FLOW_CONTRACTS.collect_plus_process_plus_respond,
    slideOrder: ["ai_data_transfer_consent", "deepseek_account_spaces", ...START_FLOW_CONTRACTS.collect_plus_process_plus_respond.slideOrder.slice(1)],
  },
}
