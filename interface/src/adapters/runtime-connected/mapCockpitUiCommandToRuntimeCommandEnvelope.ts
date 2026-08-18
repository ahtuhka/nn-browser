import type { CockpitStartSnapshot, CockpitUiCommand } from "../../model/cockpitUiState"
import { RUNTIME_COMMAND_ID_MAP, RUNTIME_COMMAND_IDS, type RuntimeCommandContext, type RuntimeCommandEnvelope, type RuntimeCommandId } from "../../ports/runtimeCommandEnvelope"
import { candidateProfileRevision } from "../../../external-surfaces/start-modal-shared/candidateProfileRevision"
import { mapSourceInputsForRuntime } from "./mapSourceImportDraftToSourceBatch"
import { MAX_RUNTIME_COMMAND_ENVELOPE_BYTES } from "../../../../code/src/desktop/runtimeRequestLimits"

const runtimeCommandIds = new Set<string>(RUNTIME_COMMAND_IDS)

export function mapCockpitUiCommandToRuntimeCommandEnvelope(
  command: CockpitUiCommand,
  context: RuntimeCommandContext,
): RuntimeCommandEnvelope | null {
  if (!runtimeCommandIds.has(command.type)) return null
  const sessionId = commandSessionId(command, context)
  // Пока ни одной сессии не было, сбрасывать в runtime нечего: адресовать команду
  // некуда, поэтому остаётся только локальная часть сброса.
  if (command.type === RUNTIME_COMMAND_ID_MAP.deleteLocalProductData && !sessionId) return null
  const envelope = {
    commandId: command.type as RuntimeCommandId,
    sessionId,
    correlationId: context.correlationId,
    createdAt: context.now,
    payload: commandToPayload(command, { ...context, sessionId }),
  }
  if (new TextEncoder().encode(JSON.stringify(envelope)).byteLength > MAX_RUNTIME_COMMAND_ENVELOPE_BYTES) {
    throw new Error("Список источников слишком большой для безопасного запуска. Разделите файл на несколько запусков.")
  }
  return envelope
}

export function runtimeConnectedSessionIdForCommand(
  command: CockpitUiCommand,
  activeSessionId: string | null,
  lastRuntimeSessionId: string | null,
): string | null {
  if (command.type === RUNTIME_COMMAND_ID_MAP.startOrResume && command.snapshot && !activeSessionId) return null
  return activeSessionId ?? lastRuntimeSessionId
}

function commandSessionId(command: CockpitUiCommand, context: RuntimeCommandContext): string | null {
  if (command.type === RUNTIME_COMMAND_ID_MAP.startOrResume && command.snapshot && !context.sessionId) {
    return `ui_session_${Date.parse(context.now) || Date.now()}`
  }
  return context.sessionId
}

function commandToPayload(command: CockpitUiCommand, context: RuntimeCommandContext): Record<string, unknown> {
  switch (command.type) {
    case RUNTIME_COMMAND_ID_MAP.startOrResume: return command.snapshot ? startSnapshotToCorePayload(command.snapshot, context) : {}
    case RUNTIME_COMMAND_ID_MAP.reconnectWorkspace: return { folder: command.folder }
    case RUNTIME_COMMAND_ID_MAP.deleteLocalProductData: return { scope: command.scope }
    case RUNTIME_COMMAND_ID_MAP.saveFilterSettings: return { settings: command.settings }
    case RUNTIME_COMMAND_ID_MAP.addUnwantedEmployerRule: return { employerRule: command.employerRule }
    case RUNTIME_COMMAND_ID_MAP.addUnwantedKeywordRule: return { keywordRule: command.keywordRule }
    default: return {}
  }
}

function startSnapshotToCorePayload(snapshot: CockpitStartSnapshot, context: RuntimeCommandContext): Record<string, unknown> {
  const sessionId = context.sessionId ?? "interface_session"
  const runtimeSources = snapshot.sessionPlan ? mapSourceInputsForRuntime(snapshot.sessionPlan.sources) : []
  const sourceBatch = snapshot.sessionPlan && runtimeSources.length > 0
    ? {
        sourceBatchId: snapshot.sessionPlan.planId,
        sources: runtimeSources,
        createdAt: snapshot.sessionPlan.createdAt,
      }
    : undefined
  const sessionSnapshot = {
    sessionSnapshotId: `ui_snapshot_${sessionId}_${Date.parse(context.now) || Date.now()}`,
    sessionId,
    mode: snapshot.runMode,
    sessionPlan: snapshot.sessionPlan ? { ...snapshot.sessionPlan, sources: [] } : snapshot.sessionPlan,
    candidateProfile: "candidateProfile" in snapshot
      ? {
          ...snapshot.candidateProfile,
          candidateProfileId: candidateProfileRevision(snapshot.candidateProfile),
          updatedAt: context.now,
        }
      : undefined,
    fitContract: "fitContract" in snapshot && snapshot.fitContract ? structuredClone(snapshot.fitContract) : undefined,
    savedFilterSettings: {
      ...snapshot.savedFilterSettings,
      updatedAt: context.now,
    },
    duplicateResponsePolicy: "duplicateResponsePolicy" in snapshot
      ? snapshot.duplicateResponsePolicy
      : "duplicateProcessingPolicy" in snapshot && snapshot.duplicateProcessingPolicy === "process_all_duplicate_locations"
        ? "respond_to_all_duplicate_locations"
        : "one_representative_per_duplicate_group",
    routeResponsePolicy: routePolicy(snapshot),
    dailyResponseLimit: "dailyResponseLimit" in snapshot ? snapshot.dailyResponseLimit : undefined,
    schedulePolicy: "schedulePolicy" in snapshot
      ? {
          schedulePolicyId: `schedule_${sessionId}`,
          ...snapshot.schedulePolicy,
        }
      : undefined,
    responsePacingPolicy: responsePacingPolicy(snapshot, sessionId),
    nativeTestAutomationPolicy: "nativeTestAutomationPolicy" in snapshot
      ? {
          nativeTestAutomationPolicyId: `native_test_${sessionId}`,
          ...snapshot.nativeTestAutomationPolicy,
        }
      : undefined,
    deepSeekSettingsBySpaceId: deepSeekSettingsBySpaceId(snapshot),
    deepSeekSpaceIds: "deepSeekSpaceIds" in snapshot ? snapshot.deepSeekSpaceIds : undefined,
    turboModeEnabled: "turboModeEnabled" in snapshot && snapshot.turboModeEnabled === true,
    uiPreferences: uiPreferences(snapshot, sessionId),
    resumePolicySnapshot: "resumePolicySnapshot" in snapshot && snapshot.resumePolicySnapshot
      ? {
          resumePolicySnapshotId: `resume_policy_${sessionId}`,
          capturedAt: context.now,
          ...snapshot.resumePolicySnapshot,
        }
      : null,
    createdAt: context.now,
    sourceOfTruthEventSeq: 0,
    aiDataTransferConsentAccepted: "aiDataTransferConsentAccepted" in snapshot ? snapshot.aiDataTransferConsentAccepted : false,
    finalSelectedSettingsPreviewAccepted: snapshot.finalSelectedSettingsPreviewAccepted,
  }

  return {
    mode: snapshot.runMode,
    externalAiConsentAccepted: "aiDataTransferConsentAccepted" in snapshot ? snapshot.aiDataTransferConsentAccepted : false,
    candidateProfileContextAccepted: "candidateProfile" in snapshot ? candidateProfileComplete(snapshot.candidateProfile) : false,
    finalSelectedSettingsPreviewAccepted: snapshot.finalSelectedSettingsPreviewAccepted,
    routeResponsePolicy: routePolicy(snapshot),
    sessionSnapshot,
    sourceBatch,
  }
}

function deepSeekSettingsBySpaceId(snapshot: CockpitStartSnapshot): Record<string, { deepThinkEnabled: boolean; searchEnabled: boolean; responseMode: "instant" | "expert" }> | undefined {
  const raw = "deepSeekSettingsBySpaceId" in snapshot && snapshot.deepSeekSettingsBySpaceId && typeof snapshot.deepSeekSettingsBySpaceId === "object"
    ? snapshot.deepSeekSettingsBySpaceId as Record<string, unknown>
    : null
  if (!raw) return undefined
  const entries = Object.entries(raw).flatMap(([spaceId, candidate]) => {
    if (!candidate || typeof candidate !== "object") return []
    const value = candidate as { deepThinkEnabled?: unknown; searchEnabled?: unknown; responseMode?: unknown }
    const responseMode = value.responseMode === "instant" || value.responseMode === "expert" ? value.responseMode : "expert"
    return [[spaceId, {
      deepThinkEnabled: typeof value.deepThinkEnabled === "boolean" ? value.deepThinkEnabled : true,
      searchEnabled: responseMode === "instant" && value.searchEnabled === true,
      responseMode,
    }]] as const
  })
  return entries.length ? Object.fromEntries(entries) : undefined
}

function responsePacingPolicy(snapshot: CockpitStartSnapshot, sessionId: string) {
  const value = "responsePacingPolicy" in snapshot && snapshot.responsePacingPolicy && typeof snapshot.responsePacingPolicy === "object"
    ? snapshot.responsePacingPolicy as { delayRangeSeconds?: { min?: unknown; max?: unknown } }
    : undefined
  const min = value?.delayRangeSeconds?.min
  const max = value?.delayRangeSeconds?.max
  if (typeof min !== "number" || !Number.isFinite(min) || typeof max !== "number" || !Number.isFinite(max)) return undefined
  return { responsePacingPolicyId: `response_pacing_${sessionId}`, delayRangeSeconds: { min, max } }
}

function uiPreferences(snapshot: CockpitStartSnapshot, sessionId: string): {
  denseResultsTable: boolean
  soundEnabled: boolean
  uiPreferencesId: string
} | undefined {
  const value = "uiPreferences" in snapshot && snapshot.uiPreferences && typeof snapshot.uiPreferences === "object"
    ? snapshot.uiPreferences as {
        denseResultsTable?: unknown
        soundEnabled?: unknown
        uiPreferencesId?: unknown
      }
    : null
  if (!value) return undefined
  return {
    denseResultsTable: value.denseResultsTable === true,
    soundEnabled: value.soundEnabled === true,
    uiPreferencesId: typeof value.uiPreferencesId === "string" && value.uiPreferencesId.trim() ? value.uiPreferencesId : `ui_preferences_${sessionId}`,
  }
}

function routePolicy(snapshot: CockpitStartSnapshot): "respond_good_only" | "respond_good_and_meh" {
  if ("routeResponsePolicy" in snapshot) return snapshot.routeResponsePolicy
  if ("routeProcessingPolicy" in snapshot) return snapshot.routeProcessingPolicy === "process_good_only" ? "respond_good_only" : "respond_good_and_meh"
  return "respond_good_only"
}

function candidateProfileComplete(profile: {
  searchStrategy: string
  marketOffer: string
  desiredPrice: string
  stopFactors: string
  contacts: string
}): boolean {
  return [profile.searchStrategy, profile.marketOffer, profile.desiredPrice, profile.stopFactors, profile.contacts].every((value) => value.trim().length > 0)
}
