import { useEffect, useMemo, useState } from "react"

import {
  createCockpitUiState,
  reduceCockpitUiState,
  selectDashboardSettings as selectDashboardSettingsFromState,
  selectHelloGate as selectHelloGateFromState,
  selectCockpitRuntimeViewProjection as selectCockpitRuntimeViewProjectionFromState,
  type CockpitUiCommand,
  type CockpitUiState,
} from "../../model/cockpitUiState"
import type { RuntimeConnectionMode } from "../../model/cockpitRuntimeViewProjection"
import type { CockpitController, CockpitControllerStore } from "../../ports/cockpitController"
import { fixturePreviewFinalReportState } from "../../model/finalReportState"
import {
  clearFixturePreviewCockpitStorage,
  persistFixturePreviewSettings,
  persistFixturePreviewWorkspaceFolder,
  readStoredSettingsSnapshot,
  readStoredWorkspaceFolderSnapshot,
  subscribeStoredSettings,
} from "./fixturePreviewUiStorage"
import { RUNTIME_COMMAND_ID_MAP } from "../../ports/runtimeCommandEnvelope"

type UiVacancy = {
  employerName?: string
  id: string
  manualResponseReason?: string
  route: "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD" | null
  status: "manually_sendable" | "letter_ready" | "sent_confirmed" | "already_applied" | "discovered"
  title: string
}

export type FixturePreviewCockpitStore = CockpitControllerStore

function toUiStore(cockpitState: CockpitUiState): FixturePreviewCockpitStore {
  const activeSessionId = cockpitState.activeSessionSnapshot ? `ui-session-${cockpitState.startHistory.length || 1}` : null
  const hasSession = Boolean(cockpitState.activeSessionSnapshot)
  const vacancies: Record<string, UiVacancy> = hasSession
    ? {
        vacancy_1: { id: "vacancy_1", title: "Старший фронтенд / продуктовая автоматизация", employerName: "Продуктовая лаборатория", route: "ROUTE_GOOD", status: "sent_confirmed" },
        vacancy_2: { id: "vacancy_2", title: "Инженер ИИ-процессов", employerName: "Студия автоматизации", route: "ROUTE_MEH", status: "letter_ready" },
        vacancy_3: { id: "vacancy_3", title: "Разработчик браузерных расширений", employerName: "Удаленные инструменты", route: null, status: "manually_sendable", manualResponseReason: "Нужно проверить форму отклика вручную." },
      }
    : {}

  return {
    ...cockpitState,
    activeSessionId,
    finalReportState: hasSession ? fixturePreviewFinalReportState : fixturePreviewFinalReportState,
    responseDrafts: hasSession ? { vacancy_1: { text: "Короткое сопроводительное письмо готово." }, vacancy_2: { text: "Черновик письма готов." } } : {},
    responseRecords: hasSession ? { vacancy_1: { status: "sent_confirmed" }, vacancy_2: { status: "uncertain" } } : {},
    runtimeEventLedger: hasSession ? [{ kind: "session_started" }] : [],
    vacancies,
  }
}

export function useFixturePreviewCockpitController(connectionMode: RuntimeConnectionMode = "fixture_preview"): CockpitController {
  const [cockpitState, setCockpitState] = useState<CockpitUiState>(() => createCockpitUiState(connectionMode, { settings: readStoredSettingsSnapshot(), workspaceFolder: readStoredWorkspaceFolderSnapshot() }))
  const store = useMemo(() => toUiStore(cockpitState), [cockpitState])
  useEffect(() => subscribeStoredSettings((settings) => {
    setCockpitState((state) => {
      const nextSettings = settings ?? createCockpitUiState(connectionMode).settings
      return state.settings === nextSettings ? state : { ...state, settings: nextSettings }
    })
  }), [connectionMode])

  async function dispatchCockpitCommand(command: CockpitUiCommand) {
    persistUiCommand(command)
    const nextCockpitState = reduceCockpitUiState(cockpitState, command)
    persistReducedUiCommand(command, nextCockpitState)
    setCockpitState(nextCockpitState)
    return toUiStore(nextCockpitState)
  }

  return {
    cockpitState,
    dispatchCockpitCommand,
    processTick: async () => store,
    selectDashboardSettings: () => selectDashboardSettingsFromState(cockpitState),
    selectHelloGate: () => selectHelloGateFromState(cockpitState),
    selectCockpitRuntimeViewProjection: () => selectCockpitRuntimeViewProjectionFromState(cockpitState),
    loadRuntimeDetails: async () => selectCockpitRuntimeViewProjectionFromState(cockpitState),
    exportReportText: async () => null,
    store,
  }
}


function persistUiCommand(command: CockpitUiCommand) {
  if (command.type === RUNTIME_COMMAND_ID_MAP.deleteLocalProductData) {
    clearFixturePreviewCockpitStorage(command.scope)
    return
  }
  if (command.type === "settings.save") {
    persistFixturePreviewSettings(command.settings)
    return
  }
  if (command.type === "workspace.choose_folder" || command.type === "workspace.select_first_run_folder" || command.type === RUNTIME_COMMAND_ID_MAP.reconnectWorkspace) {
    persistFixturePreviewWorkspaceFolder(command.folder)
  }
}

function persistReducedUiCommand(command: CockpitUiCommand, state: CockpitUiState) {
  if (
    command.type === RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule
    || command.type === RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule
    || command.type === RUNTIME_COMMAND_ID_MAP.saveFilterSettings
    // Выбор режима работы и отказ от передачи данных в ИИ меняют сохранённые
    // настройки, поэтому их надо записать так же, как сохранение фильтров.
    || command.type === "draft_run_settings.set_run_mode"
    || command.type === "ai_data_transfer_consent.decline"
    || (command.type === RUNTIME_COMMAND_ID_MAP.startOrResume && Boolean(command.snapshot))
  ) {
    persistFixturePreviewSettings(state.settings)
  }
}
