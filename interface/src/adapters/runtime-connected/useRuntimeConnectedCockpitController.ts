import { useEffect, useMemo, useState } from "react"

import {
  createCockpitUiState,
  reduceCockpitUiState,
  selectDashboardSettings as selectDashboardSettingsFromState,
  selectHelloGate as selectHelloGateFromState,
  type CockpitUiCommand,
  type CockpitGlobalBlocker,
  type CockpitUiState,
} from "../../model/cockpitUiState"
import { createRuntimeBlockerProjection } from "@global-blocker/model"
import type { CockpitController, CockpitControllerStore } from "../../ports/cockpitController"
import { mapCockpitUiCommandToRuntimeCommandEnvelope, runtimeConnectedSessionIdForCommand } from "./mapCockpitUiCommandToRuntimeCommandEnvelope"
import { mapRuntimeTruthToCockpitRuntimeViewProjection } from "./mapRuntimeTruthToCockpitRuntimeViewProjection"
import { createChromeRuntimeCockpitPort } from "./chromeRuntimeCockpitPort"
import type { RuntimeConnectedCockpitPort } from "./runtimeConnectedCockpitPort"
import { readRuntimeDetailsWithOneRefresh } from "./runtimeDetailsRefresh"
import type { CockpitRuntimeViewProjection } from "../../model/cockpitRuntimeViewProjection"
import { buildRuntimeFinalReportState, buildRuntimeResultsTableProjection, selectRuntimeConnectedProjection } from "./runtimeTruthResults"
import { globalBlockerCodeForProjection } from "./runtimeReasonDisplay"
import { RUNTIME_COMMAND_ID_MAP } from "../../ports/runtimeCommandEnvelope"
import {
  clearFixturePreviewCockpitStorage,
  persistFixturePreviewSettings,
  persistFixturePreviewWorkspaceFolder,
  readStoredSettingsSnapshot,
  readStoredWorkspaceFolderSnapshot,
  subscribeStoredSettings,
} from "../fixture-preview/fixturePreviewUiStorage"

function toRuntimeConnectedStore(
  cockpitState: CockpitUiState,
  runtimeEventLedger: CockpitControllerStore["runtimeEventLedger"],
  runtimeProjection: CockpitRuntimeViewProjection | null,
): CockpitControllerStore {
  const projection = selectRuntimeConnectedProjection(runtimeProjection)
  const activeSessionId = runtimeProjection?.identity && runtimeSessionCanReceiveCommands(runtimeProjection)
    ? runtimeProjection.identity.sessionId
    : null
  return {
    ...cockpitState,
    activeSessionId,
    finalReportState: buildRuntimeFinalReportState(projection),
    responseDrafts: {},
    responseRecords: {},
    resultsTable: buildRuntimeResultsTableProjection(projection),
    runtimeEventLedger,
    vacancies: {},
  }
}

function runtimeSessionCanReceiveCommands(projection: CockpitRuntimeViewProjection): boolean {
  if (projection.identity?.isStale) return false
  return projection.controls.canPause || projection.controls.canResume || (projection.controls.canRestart && !projection.controls.canStartFresh)
}

export function useRuntimeConnectedCockpitController(port?: RuntimeConnectedCockpitPort): CockpitController {
  const runtimePort = useMemo(() => port ?? createChromeRuntimeCockpitPort(), [port])
  const [cockpitState, setCockpitState] = useState<CockpitUiState>(() => createCockpitUiState("runtime_connected", { settings: readStoredSettingsSnapshot(), workspaceFolder: readStoredWorkspaceFolderSnapshot() }))
  const [runtimeProjection, setRuntimeProjection] = useState<CockpitRuntimeViewProjection | null>(null)
  const [runtimeEventLedger, setRuntimeEventLedger] = useState<CockpitControllerStore["runtimeEventLedger"]>([])
  const store = useMemo(() => toRuntimeConnectedStore(cockpitState, runtimeEventLedger, runtimeProjection), [cockpitState, runtimeEventLedger, runtimeProjection])
  useEffect(() => subscribeStoredSettings((settings) => {
    setCockpitState((state) => {
      const nextSettings = settings ?? createCockpitUiState("runtime_connected").settings
      return state.settings === nextSettings ? state : { ...state, settings: nextSettings }
    })
  }), [])
  useEffect(() => {
    let alive = true
    const acceptProjection = (truth: Awaited<ReturnType<typeof runtimePort.projections.read>>) => {
      if (!alive) return
      const mapped = mapRuntimeTruthToCockpitRuntimeViewProjection(truth)
      setRuntimeProjection(mapped)
      setCockpitState((state) => syncRuntimeGlobalBlocker(state, mapped))
    }
    runtimePort.projections.read().then(acceptProjection).catch(() => undefined)
    const unsubscribe = runtimePort.projections.subscribe((event) => {
      if (event.kind === "snapshot") {
        acceptProjection(event.projection)
        return
      }
      if (event.consecutiveFailures < 3) return
      setRuntimeProjection((projection) => projection ? markRuntimeConnectionStale(projection, event.observedAt) : projection)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [runtimePort])

  async function dispatchCockpitCommand(command: CockpitUiCommand) {
    const envelope = mapCockpitUiCommandToRuntimeCommandEnvelope(command, {
      sessionId: runtimeConnectedSessionIdForCommand(command, store.activeSessionId, runtimeProjection?.identity?.sessionId ?? null),
      correlationId: `ui-${Date.now()}`,
      now: new Date().toISOString(),
    })
    let nextRuntimeProjection = runtimeProjection
    let commandFeedback: CockpitControllerStore["runtimeEventLedger"][number] | null = null
    if (envelope) {
      if (runtimeProjection?.identity?.isStale) throw new Error("runtime_connection_stale")
      nextRuntimeProjection = mapRuntimeTruthToCockpitRuntimeViewProjection(await runtimePort.commands.send(envelope))
      commandFeedback = feedbackFromRuntimeProjection(command, runtimeProjection, nextRuntimeProjection)
      setRuntimeProjection(nextRuntimeProjection)
    }
    const nextCockpitState = shouldApplyLocalUiState(command, commandFeedback) ? reduceCockpitUiState(cockpitState, command) : cockpitState
    const syncedCockpitState = syncRuntimeGlobalBlocker(nextCockpitState, nextRuntimeProjection)
    const nextRuntimeEventLedger = commandFeedback ? [...runtimeEventLedger, commandFeedback] : runtimeEventLedger
    persistRuntimeLocalUiCommand(command, syncedCockpitState)
    setCockpitState(syncedCockpitState)
    setRuntimeEventLedger(nextRuntimeEventLedger)
    return toRuntimeConnectedStore(syncedCockpitState, nextRuntimeEventLedger, nextRuntimeProjection)
  }

  async function loadRuntimeDetails(kind: Parameters<CockpitController["loadRuntimeDetails"]>[0]) {
    const current = runtimeProjection
    const snapshotId = current?.identity?.snapshotId
    if (!current || !snapshotId) return selectRuntimeConnectedProjection(current)
    const loaded = await readRuntimeDetailsWithOneRefresh(runtimePort, kind, snapshotId)
    const base = loaded.refreshedTruth ? mapRuntimeTruthToCockpitRuntimeViewProjection(loaded.refreshedTruth) : current
    const details = loaded.details
    if (details.snapshotId !== base.identity?.snapshotId) return selectRuntimeConnectedProjection(runtimeProjection)
    const next: CockpitRuntimeViewProjection = {
      ...base,
      ...(details.journalEvents ? { journalEvents: details.journalEvents } : {}),
      ...(details.resultRows ? {
        resultRows: details.resultRows,
        manualResponseRows: details.resultRows.filter((row) => row.response_status === "manual_response"),
      } : {}),
      ...(details.supportDiagnostics ? { supportDiagnostics: details.supportDiagnostics } : {}),
    }
    const baseSnapshotId = base.identity?.snapshotId
    setRuntimeProjection((latest) => latest?.identity?.snapshotId === snapshotId || latest?.identity?.snapshotId === baseSnapshotId ? next : latest)
    return next
  }

  return {
    cockpitState,
    dispatchCockpitCommand,
    processTick: async () => store,
    selectDashboardSettings: () => selectDashboardSettingsFromState(cockpitState),
    selectHelloGate: () => selectHelloGateFromState(cockpitState),
    selectCockpitRuntimeViewProjection: () => selectRuntimeConnectedProjection(runtimeProjection),
    loadRuntimeDetails,
    exportReportText: async (kind) => runtimePort.exports.reportText(kind).catch(() => null),
    store,
  }
}

function markRuntimeConnectionStale(projection: CockpitRuntimeViewProjection, observedAt: string): CockpitRuntimeViewProjection {
  if (projection.identity?.isStale && projection.controls.disabledReason === "runtime_connection_stale") return projection
  return {
    ...projection,
    controls: {
      canStartFresh: false,
      canResume: false,
      canPause: false,
      canRestart: false,
      disabledReason: "runtime_connection_stale",
      pendingCommand: null,
    },
    companion: {
      ...projection.companion,
      title: "Связь с NN потеряна",
      text: "Показаны последние подтверждённые данные. Команды и экспорт отключены до восстановления связи.",
      time: `Нет свежих данных с ${new Date(observedAt).toLocaleTimeString("ru-RU")}`,
    },
    exportReadiness: {
      ready: false,
      reason: "Нельзя экспортировать устаревший snapshot: восстановите связь с NN.",
    },
    identity: projection.identity ? { ...projection.identity, isStale: true } : projection.identity,
    nextAction: "Восстановите связь с NN; свежий snapshot снимет ограничение автоматически.",
    stageLabel: "Связь потеряна",
  }
}

function persistRuntimeLocalUiCommand(command: CockpitUiCommand, state: CockpitUiState) {
  if (command.type === RUNTIME_COMMAND_ID_MAP.deleteLocalProductData) {
    clearFixturePreviewCockpitStorage(command.scope)
    return
  }
  if (command.type === "workspace.choose_folder" || command.type === "workspace.select_first_run_folder" || command.type === RUNTIME_COMMAND_ID_MAP.reconnectWorkspace) {
    persistFixturePreviewWorkspaceFolder(command.folder)
    return
  }
  if (
    command.type === "settings.save"
    || command.type === RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule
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

function syncRuntimeGlobalBlocker(state: CockpitUiState, projection: CockpitRuntimeViewProjection | null): CockpitUiState {
  const code = projection ? globalBlockerCodeForProjection(projection) : null
  if (!code) return state.globalBlocker ? { ...state, globalBlocker: null } : state
  const existing = state.globalBlocker
  const sameBlocker = existing?.projection.code === code
  const nextBlocker: CockpitGlobalBlocker = {
    projection: createRuntimeBlockerProjection(code, {
      occurredAtIso: sameBlocker ? existing.projection.occurredAtIso : new Date().toISOString(),
    }),
    surfaceOpen: sameBlocker ? existing.surfaceOpen : true,
    verificationAttempts: sameBlocker ? existing.verificationAttempts : 0,
    verifierState: sameBlocker ? existing.verifierState : { status: "idle" },
  }
  return { ...state, globalBlocker: nextBlocker }
}

function feedbackFromRuntimeProjection(
  command: CockpitUiCommand,
  previousProjection: CockpitRuntimeViewProjection | null,
  nextProjection: CockpitRuntimeViewProjection,
): CockpitControllerStore["runtimeEventLedger"][number] {
  const eventSeqAdvanced = commandAcceptedByProjectionAdvance(previousProjection, nextProjection)
  if (command.type === RUNTIME_COMMAND_ID_MAP.startOrResume) {
    if (nextProjection.sessionState === "start_blocked") {
      return {
        kind: "runtime_blocked",
        payload: { reason: nextProjection.nextAction || nextProjection.companion.text, sessionState: nextProjection.sessionState },
      }
    }
    if (nextProjection.sessionState === "failed_with_unresolved_action") {
      return {
        kind: "runtime_blocked_after_start",
        payload: { reason: nextProjection.nextAction || nextProjection.companion.text, sessionState: nextProjection.sessionState },
      }
    }
    if (!eventSeqAdvanced) {
      return {
        kind: "runtime_command_rejected",
        payload: { reason: nextProjection.controls.disabledReason ?? "Команда сейчас недоступна.", sessionState: nextProjection.sessionState },
      }
    }
    return {
      kind: command.snapshot ? "session_started" : "session_resumed",
      payload: { eventSeqAdvanced, sessionId: nextProjection.identity?.sessionId ?? null, sessionState: nextProjection.sessionState },
    }
  }
  if (command.type === RUNTIME_COMMAND_ID_MAP.pauseSession) {
    return nextProjection.sessionState === "paused_by_user"
      ? { kind: "session_paused", payload: { sessionState: nextProjection.sessionState } }
      : { kind: "runtime_command_rejected", payload: { reason: nextProjection.controls.disabledReason ?? "Пауза сейчас недоступна.", sessionState: nextProjection.sessionState } }
  }
  if (command.type === RUNTIME_COMMAND_ID_MAP.restartSession) {
    return nextProjection.sessionState === "restarted_by_user"
      ? { kind: "session_restarted", payload: { sessionState: nextProjection.sessionState } }
      : { kind: "runtime_command_rejected", payload: { reason: nextProjection.controls.disabledReason ?? "Сброс сейчас недоступен.", sessionState: nextProjection.sessionState } }
  }
  if (command.type === RUNTIME_COMMAND_ID_MAP.verifyBlockerResolution) return { kind: "blocker_resolution_verified", payload: { eventSeqAdvanced, sessionState: nextProjection.sessionState } }
  return { kind: command.type, payload: { eventSeqAdvanced, sessionState: nextProjection.sessionState } }
}

function commandAcceptedByProjectionAdvance(
  previousProjection: CockpitRuntimeViewProjection | null,
  nextProjection: CockpitRuntimeViewProjection,
): boolean {
  const nextIdentity = nextProjection.identity
  if (!nextIdentity) return false
  const previousIdentity = previousProjection?.identity
  if (!previousIdentity) return nextIdentity.lastEventSeq > 0
  if (previousIdentity.sessionId !== nextIdentity.sessionId) return nextIdentity.lastEventSeq > 0
  return nextIdentity.lastEventSeq > previousIdentity.lastEventSeq
}

function shouldApplyLocalUiState(
  command: CockpitUiCommand,
  feedback: CockpitControllerStore["runtimeEventLedger"][number] | null,
): boolean {
  if (!feedback) return true
  if (command.type === RUNTIME_COMMAND_ID_MAP.startOrResume) return feedback.kind === "session_started" || feedback.kind === "session_resumed"
  if (command.type === RUNTIME_COMMAND_ID_MAP.pauseSession) return feedback.kind === "session_paused"
  if (command.type === RUNTIME_COMMAND_ID_MAP.restartSession) return feedback.kind === "session_restarted"
  return true
}
