import type { RuntimeCommandEnvelope, StartOrResumePayload } from "../contracts/RuntimeCommandEnvelope";
import type { RouteOutcomeLabel } from "../../domain/ai/RouteOutcome";
import type { RuntimeState } from "../state/RuntimeState";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { reduceRuntime } from "../workflow/reducer";
import type { RunMode } from "../../domain/product/runModes";
import type { CandidateProfile } from "../../domain/profile/CandidateProfile";
import type { PriorVacancyWork, SessionSnapshot } from "../../domain/session/SessionSnapshot";
import type { SourceBatch } from "../../domain/source/SourceBatch";
import { DEFAULT_DEEPSEEK_SETTINGS, type DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";
import { sessionUnfinished } from "../session/sessionUnfinished";
import { findOpenParkingResumeRecord } from "../parking/ParkingResumeLedger";
import { narrowCapabilityFlagsToReleaseAuthority } from "../capability/capabilityFlags";
import {
  sanitizeStage1Diagnostics,
  sanitizeStage1FactsBlock,
  sanitizeStage1FitDetailBlock,
  sanitizeStage1PayBlock,
  sanitizeStage1Route,
} from "../../domain/ai/stage1StructuredData";
import {
  sanitizeFitContractStage1Detail,
  validSessionFitContract,
  type SessionFitContract,
} from "../../domain/fit-contract/FitContract";

export function startOrResume(state: RuntimeState, command: RuntimeCommandEnvelope<StartOrResumePayload>): RuntimeState {
  const payload = normalizeStartPayload(command.payload, state.sessionId, command.issuedAt, state.events.length + 1);
  if (!payload.mode && !payload.snapshot) {
    // Та же мера, что и у кнопки: недоделанную работу продолжают.
    if (canResumeSession(state.sessionState) || sessionUnfinished(state)) {
      return resumeSession(state, command);
    }
    return state;
  }
  if (!canStartFresh(state.sessionState)) return state;
  const blocker = validateStartPayload(payload);
  if (blocker) return startBlocked(state, command, blocker, payload);
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.sessionStarted}_1`,
    eventSeq: state.events.length + 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionStarted,
    occurredAt: command.issuedAt,
    payload,
  };
  const next = reduceRuntime({ ...state, events: [...state.events, event] }, event);
  return { ...next, controlEpoch: state.controlEpoch + 1 };
}

function resumeSession(state: RuntimeState, command: RuntimeCommandEnvelope<StartOrResumePayload>): RuntimeState {
  const releaseCapabilityFlags = (state as Partial<RuntimeState>).releaseCapabilityFlags;
  const narrowedState = {
    ...state,
    capabilityFlags: narrowCapabilityFlagsToReleaseAuthority(
      state.capabilityFlags,
      Array.isArray(releaseCapabilityFlags) ? releaseCapabilityFlags : [],
      command.issuedAt,
    ),
  };
  const openParkingRecord = findOpenParkingResumeRecord(state.parkingResumeLedger);
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.sessionResumed}_${state.events.length + 1}`,
    eventSeq: state.events.length + 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.sessionResumed,
    occurredAt: command.issuedAt,
    payload: {
      reason: "user_resume",
      ...(openParkingRecord ? { parkingResumeRecordId: openParkingRecord.parkingResumeRecordId } : {}),
    },
  };
  const next = reduceRuntime({ ...narrowedState, events: [...state.events, event] }, event);
  return { ...next, controlEpoch: state.controlEpoch + 1 };
}

function canResumeSession(state: RuntimeState["sessionState"]): boolean {
  return state === "failed_with_unresolved_action"
    || state === "paused_by_user"
    || state === "scheduled_wait"
    || state === "limit_wait"
    || state === "network_wait"
    || state === "provider_unavailable_wait"
    || state === "provider_blocked"
    || state === "hh_blocked"
    || state === "workspace_blocked"
    || state === "permission_blocked"
    || state === "parked_by_blocker";
}

// Список тот же, что и у кнопки в панели: иначе кнопка горит, а команда молча
// возвращает состояние без изменений и старт «не отправляется».
function canStartFresh(state: RuntimeState["sessionState"]): boolean {
  return state === "planned"
    || state === "start_blocked"
    || state === "done"
    || state === "done_with_unresolved_items"
    || state === "restarted_by_user";
}

function startBlocked(
  state: RuntimeState,
  command: RuntimeCommandEnvelope<StartOrResumePayload>,
  reason: string,
  normalizedPayload: StartOrResumePayload,
): RuntimeState {
  const event = {
    eventId: `${RUNTIME_EVENT_TYPES.runtimeBlocked}_${state.events.length + 1}`,
    eventSeq: state.events.length + 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type: RUNTIME_EVENT_TYPES.runtimeBlocked,
    occurredAt: command.issuedAt,
    payload: { reason, commandId: command.commandId, normalizedPayload },
  };
  return {
    ...state,
    events: [...state.events, event],
    sessionState: "start_blocked",
  };
}

function normalizeStartPayload(payload: StartOrResumePayload, sessionId: string, issuedAt: string, eventSeq: number): StartOrResumePayload {
  const snapshotPayload = isRecord(payload.snapshot) ? payload.snapshot : undefined;
  if (!snapshotPayload) {
    return payload.sessionSnapshot
      ? { ...payload, sessionSnapshot: structuredClone(payload.sessionSnapshot) }
      : payload;
  }

  const mode = runMode(snapshotPayload.runMode) ?? payload.mode;
  const sessionPlan = isRecord(snapshotPayload.sessionPlan) ? snapshotPayload.sessionPlan : undefined;
  const sessionSnapshot = mode ? normalizeSessionSnapshot(payload, snapshotPayload, sessionId, issuedAt, eventSeq, mode, sessionPlan) : payload.sessionSnapshot;
  const sourceBatch = payload.sourceBatch ?? sourceBatchFromSessionPlan(sessionPlan);

  return {
    ...payload,
    mode,
    externalAiConsentAccepted: snapshotPayload.aiDataTransferConsentAccepted === true,
    candidateProfileContextAccepted: candidateProfileComplete(sessionSnapshot?.candidateProfile),
    routeResponsePolicy: routePolicy(snapshotPayload) ?? payload.routeResponsePolicy,
    sessionSnapshot,
    sourceBatch,
  };
}

function normalizeSessionSnapshot(
  payload: StartOrResumePayload,
  snapshot: Record<string, unknown>,
  sessionId: string,
  issuedAt: string,
  eventSeq: number,
  mode: RunMode,
  sessionPlan: Record<string, unknown> | undefined,
): SessionSnapshot | undefined {
  if (payload.sessionSnapshot) return structuredClone(payload.sessionSnapshot);
  if (!sessionPlan) return undefined;
  const candidateProfile = candidateProfileFromSnapshot(snapshot, sessionId, issuedAt);
  return {
    sessionSnapshotId: `runtime_snapshot_${sessionId}_${eventSeq}`,
    sessionId,
    mode,
    sessionPlan: sessionPlan as SessionSnapshot["sessionPlan"],
    candidateProfile,
    fitContract: sessionFitContract(snapshot.fitContract),
    confirmedCandidateFacts: confirmedCandidateFacts(snapshot.confirmedCandidateFacts),
    savedFilterSettings: isRecord(snapshot.savedFilterSettings)
      ? { ...snapshot.savedFilterSettings, updatedAt: stringValue(snapshot.savedFilterSettings.updatedAt, issuedAt) } as SessionSnapshot["savedFilterSettings"]
      : undefined,
    duplicateResponsePolicy: duplicatePolicy(snapshot),
    routeResponsePolicy: routePolicy(snapshot),
    dailyResponseLimit: numberValue(snapshot.dailyResponseLimit),
    schedulePolicy: isRecord(snapshot.schedulePolicy)
      ? { schedulePolicyId: `schedule_${sessionId}`, ...snapshot.schedulePolicy } as SessionSnapshot["schedulePolicy"]
      : undefined,
    nativeTestAutomationPolicy: isRecord(snapshot.nativeTestAutomationPolicy)
      ? { nativeTestAutomationPolicyId: `native_test_${sessionId}`, ...snapshot.nativeTestAutomationPolicy } as SessionSnapshot["nativeTestAutomationPolicy"]
      : undefined,
    deepSeekSettings: deepSeekSettings(snapshot),
    deepSeekSettingsBySpaceId: deepSeekSettingsBySpaceId(snapshot),
    deepSeekSpaceIds: stringArray(snapshot.deepSeekSpaceIds),
    turboModeEnabled: mode !== "collect" && snapshot.turboModeEnabled === true,
    hhSpaceId: stringValue(snapshot.hhSpaceId).trim() || undefined,
    hhSubjectKey: stringValue(snapshot.hhSubjectKey).trim() || undefined,
    previouslyProcessedVacancyIds: stringArray(snapshot.previouslyProcessedVacancyIds),
    priorVacancyWork: priorVacancyWork(snapshot.priorVacancyWork),
    uiPreferences: uiPreferences(snapshot, sessionId),
    resumePolicySnapshot: isRecord(snapshot.resumePolicySnapshot)
      ? { resumePolicySnapshotId: `resume_policy_${sessionId}`, capturedAt: issuedAt, ...snapshot.resumePolicySnapshot } as SessionSnapshot["resumePolicySnapshot"]
      : null,
    createdAt: issuedAt,
    sourceOfTruthEventSeq: eventSeq,
    aiDataTransferConsentAccepted: snapshot.aiDataTransferConsentAccepted === true,
    finalSelectedSettingsPreviewAccepted: snapshot.finalSelectedSettingsPreviewAccepted === true,
  };
}

function validateStartPayload(payload: StartOrResumePayload): string | null {
  if (!runMode(payload.mode)) return "run_mode_missing_or_invalid";
  if (payload.sessionSnapshot && payload.sessionSnapshot.mode !== payload.mode) return "session_snapshot_mode_mismatch";
  if (!finalPreviewAccepted(payload)) return "final_selected_settings_preview_missing";
  if (payload.mode === "collect") return null;
  if (payload.externalAiConsentAccepted !== true || (payload.sessionSnapshot && payload.sessionSnapshot.aiDataTransferConsentAccepted !== true)) return "external_ai_consent_missing";
  if (payload.candidateProfileContextAccepted !== true) return "candidate_profile_missing";
  if (payload.sessionSnapshot?.candidateProfile && !candidateProfileComplete(payload.sessionSnapshot.candidateProfile)) return "candidate_profile_missing";
  if (!payload.sessionSnapshot?.fitContract) return "fit_contract_missing";
  if (!validSessionFitContract(payload.sessionSnapshot.fitContract)) return "fit_contract_invalid";
  return null;
}

function finalPreviewAccepted(payload: StartOrResumePayload): boolean {
  if (!payload.sessionSnapshot) return payload.finalSelectedSettingsPreviewAccepted === true;
  return payload.sessionSnapshot.finalSelectedSettingsPreviewAccepted === true
    && (payload.finalSelectedSettingsPreviewAccepted === undefined || payload.finalSelectedSettingsPreviewAccepted === true);
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values = [...new Set(value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()))];
  return values.length ? values : undefined;
}

function sourceBatchFromSessionPlan(sessionPlan: Record<string, unknown> | undefined): SourceBatch | undefined {
  if (!sessionPlan || !Array.isArray(sessionPlan.sources)) return undefined;
  const sources = sessionPlan.sources
    .filter(isRecord)
    .filter((source) => source.enabled === true && source.validationState === "valid")
    .map((source) => {
      const type = stringValue(source.type);
      const url = stringValue(source.url);
      const vacancyId = stringValue(source.vacancyId) || vacancyIdFromUrl(url);
      return vacancyId && (type === "hh_vacancy_url" || type === "current_hh_vacancy") ? { ...source, vacancyId } : source;
    }) as SourceBatch["sources"];
  if (!sources.length) return undefined;
  return {
    sourceBatchId: stringValue(sessionPlan.planId, "ui_source_batch"),
    sources,
    createdAt: stringValue(sessionPlan.createdAt, new Date().toISOString()),
  };
}

function candidateProfileFromSnapshot(snapshot: Record<string, unknown>, sessionId: string, issuedAt: string): CandidateProfile | undefined {
  if (!isRecord(snapshot.candidateProfile)) return undefined;
  const profile = snapshot.candidateProfile;
  return {
    candidateProfileId: stringValue(profile.candidateProfileId, `candidate_profile_${sessionId}`),
    searchStrategy: stringValue(profile.searchStrategy),
    marketOffer: stringValue(profile.marketOffer),
    desiredPrice: stringValue(profile.desiredPrice),
    stopFactors: stringValue(profile.stopFactors),
    contacts: stringValue(profile.contacts),
    coverLetterStylePreferences: profile.coverLetterStylePreferences === null ? null : stringValue(profile.coverLetterStylePreferences, "").trim() || null,
    updatedAt: stringValue(profile.updatedAt, issuedAt),
  };
}

function candidateProfileComplete(profile: CandidateProfile | undefined): boolean {
  return Boolean(profile && [profile.searchStrategy, profile.marketOffer, profile.desiredPrice, profile.stopFactors, profile.contacts].every((value) => typeof value === "string" && value.trim().length > 0));
}

function sessionFitContract(value: unknown): SessionFitContract | undefined {
  if (!isRecord(value) || !Array.isArray(value.checks) || !isRecord(value.params)) return undefined;
  const checks = value.checks.filter(isRecord).map((check) => ({
    slug: stringValue(check.slug) as SessionFitContract["checks"][number]["slug"],
    kind: stringValue(check.kind) as SessionFitContract["checks"][number]["kind"],
    label: stringValue(check.label),
    criterion: stringValue(check.criterion),
  }));
  const contract = {
    contractRev: numberValue(value.contractRev) ?? 0,
    candidateProfileId: stringValue(value.candidateProfileId),
    profileSha256: stringValue(value.profileSha256) as SessionFitContract["profileSha256"],
    checks,
    params: Object.fromEntries(Object.entries(value.params).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
  return validSessionFitContract(contract) ? contract : undefined;
}

function confirmedCandidateFacts(value: unknown): SessionSnapshot["confirmedCandidateFacts"] {
  if (!Array.isArray(value)) return undefined;
  const facts = value.filter(isRecord).flatMap((fact) => {
    const factId = stringValue(fact.factId).trim();
    const question = stringValue(fact.question).trim();
    const answer = stringValue(fact.answer).trim();
    const confirmedAt = stringValue(isRecord(fact.provenance) ? fact.provenance.confirmedAt : undefined);
    const updatedAt = stringValue(fact.updatedAt);
    if (fact.schemaVersion !== 2 || fact.scope !== "candidate_owner" || !isRecord(fact.provenance) || fact.provenance.authoredBy !== "candidate" || fact.provenance.stability !== "stable" || !Number.isFinite(Date.parse(confirmedAt))) return [];
    if (!factId || factId.length > 512 || !question || question.length > 500 || !answer || answer.length > 4_000 || !Number.isFinite(Date.parse(updatedAt))) return [];
    return [{ schemaVersion: 2 as const, factId, scope: "candidate_owner" as const, question, answer, provenance: { authoredBy: "candidate" as const, stability: "stable" as const, confirmedAt: new Date(Date.parse(confirmedAt)).toISOString() }, updatedAt: new Date(Date.parse(updatedAt)).toISOString() }];
  });
  return [...new Map(facts.map((fact) => [fact.factId, fact])).values()].slice(0, 100);
}

function priorVacancyWork(value: unknown): PriorVacancyWork[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter(isRecord).flatMap((item): PriorVacancyWork[] => {
    const vacancyId = stringValue(item.vacancyId).trim();
    const vacancyFingerprint = stringValue(item.vacancyFingerprint).trim();
    const disposition = item.disposition;
    const recordedAt = stringValue(item.recordedAt);
    const sourceEvaluationId = stringValue(item.sourceEvaluationId).trim();
    if (!vacancyId || vacancyId.length > 128 || !sourceEvaluationId || sourceEvaluationId.length > 1_024 || !Number.isFinite(Date.parse(recordedAt))) return [];
    if (disposition !== "completed" && disposition !== "reusable" && disposition !== "retryable" && disposition !== "mutation_uncertain" && disposition !== "manual_action") return [];
    const artifacts = priorVacancyArtifacts(item.artifacts);
    return [{
      schemaVersion: 1,
      vacancyId,
      ...(vacancyFingerprint && vacancyFingerprint.length <= 4_096 ? { vacancyFingerprint } : {}),
      disposition,
      recordedAt: new Date(Date.parse(recordedAt)).toISOString(),
      sourceEvaluationId,
      ...(stringValue(item.terminalKind).trim() ? { terminalKind: stringValue(item.terminalKind).trim().slice(0, 160) } : {}),
      ...(stringValue(item.reasonCode).trim() ? { reasonCode: stringValue(item.reasonCode).trim().slice(0, 160) } : {}),
      ...(stringValue(item.candidateProfileId).trim() ? { candidateProfileId: stringValue(item.candidateProfileId).trim().slice(0, 512) } : {}),
      ...(Number.isSafeInteger(item.contractRev) && Number(item.contractRev) > 0 ? { contractRev: Number(item.contractRev) } : {}),
      ...(artifacts ? { artifacts } : {}),
    }];
  });
  const deduped = [...new Map(items.map((item) => [item.vacancyId, item])).values()];
  return deduped.length ? deduped : undefined;
}

function priorVacancyArtifacts(value: unknown): PriorVacancyWork["artifacts"] | undefined {
  if (!isRecord(value)) return undefined;
  const route = value.route === "ROUTE_GOOD" || value.route === "ROUTE_MEH" || value.route === "ROUTE_BAD" ? value.route : undefined;
  const routeLabel = fitCapsuleRouteLabel(isRecord(value.fitCapsule) ? value.fitCapsule.routeLabel : undefined);
  const fitCapsule = isRecord(value.fitCapsule) ? {
    ...(routeLabel ? { routeLabel } : {}),
    ...(stringValue(value.fitCapsule.role).trim() ? { role: stringValue(value.fitCapsule.role).trim().slice(0, 10_000) } : {}),
    ...(stringValue(value.fitCapsule.match).trim() ? { match: stringValue(value.fitCapsule.match).trim().slice(0, 10_000) } : {}),
    ...(stringValue(value.fitCapsule.mismatch).trim() ? { mismatch: stringValue(value.fitCapsule.mismatch).trim().slice(0, 10_000) } : {}),
    ...(stringValue(value.fitCapsule.salary).trim() ? { salary: stringValue(value.fitCapsule.salary).trim().slice(0, 1_000) } : {}),
    ...(stringValue(value.fitCapsule.directCompanyRepresentativeContacts).trim() ? { directCompanyRepresentativeContacts: stringValue(value.fitCapsule.directCompanyRepresentativeContacts).trim().slice(0, 10_000) } : {}),
    ...(stringValue(value.fitCapsule.diagnostic).trim() ? { diagnostic: stringValue(value.fitCapsule.diagnostic).trim().slice(0, 10_000) } : {}),
  } : undefined;
  const pay = sanitizeStage1PayBlock(value.pay);
  const facts = sanitizeStage1FactsBlock(value.facts);
  const fitDetail = sanitizeStage1FitDetailBlock(value.fitDetail);
  const fitContractDetail = sanitizeFitContractStage1Detail(value.fitContractDetail);
  const derivedRoute = sanitizeStage1Route(value.derivedRoute);
  const diagnostics = sanitizeStage1Diagnostics(value.diagnostics);
  const vacancyTextHash = /^[a-f0-9]{64}$/u.test(stringValue(value.vacancyTextHash).trim()) ? stringValue(value.vacancyTextHash).trim() : undefined;
  const artifacts: NonNullable<PriorVacancyWork["artifacts"]> = {
    ...(route ? { route } : {}),
    ...(fitCapsule && Object.keys(fitCapsule).length ? { fitCapsule } : {}),
    ...(pay ? { pay } : {}),
    ...(facts ? { facts } : {}),
    ...(fitDetail ? { fitDetail } : {}),
    ...(fitContractDetail ? { fitContractDetail } : {}),
    ...(derivedRoute ? { derivedRoute } : {}),
    ...(diagnostics?.length ? { diagnostics } : {}),
    ...(vacancyTextHash ? { vacancyTextHash } : {}),
    ...(stringValue(value.stage2PlanningText).trim() ? { stage2PlanningText: stringValue(value.stage2PlanningText).trim().slice(0, 50_000) } : {}),
    ...(stringValue(value.coverLetterText).trim() ? { coverLetterText: stringValue(value.coverLetterText).trim().slice(0, 50_000) } : {}),
    ...(stringValue(value.selectedResumeId).trim() ? { selectedResumeId: stringValue(value.selectedResumeId).trim().slice(0, 512) } : {}),
  };
  return Object.keys(artifacts).length ? artifacts : undefined;
}

function fitCapsuleRouteLabel(value: unknown): RouteOutcomeLabel | undefined {
  return value === "вакансия хорошая" || value === "вакансия средненькая" || value === "вакансия плохая" ? value : undefined;
}

function routePolicy(snapshot: Record<string, unknown>): StartOrResumePayload["routeResponsePolicy"] {
  if (snapshot.routeResponsePolicy === "respond_good_only" || snapshot.routeResponsePolicy === "respond_good_and_meh") return snapshot.routeResponsePolicy;
  if (snapshot.routeProcessingPolicy === "process_good_only") return "respond_good_only";
  if (snapshot.routeProcessingPolicy === "process_good_and_meh") return "respond_good_and_meh";
  return undefined;
}

function duplicatePolicy(snapshot: Record<string, unknown>): SessionSnapshot["duplicateResponsePolicy"] {
  if (snapshot.duplicateResponsePolicy === "respond_to_all_duplicate_locations" || snapshot.duplicateResponsePolicy === "one_representative_per_duplicate_group") return snapshot.duplicateResponsePolicy;
  if (snapshot.duplicateProcessingPolicy === "process_all_duplicate_locations") return "respond_to_all_duplicate_locations";
  return "one_representative_per_duplicate_group";
}

function deepSeekSettings(snapshot: Record<string, unknown>): SessionSnapshot["deepSeekSettings"] {
  if (!isRecord(snapshot.deepSeekSettings)) return DEFAULT_DEEPSEEK_SETTINGS;
  const settings = snapshot.deepSeekSettings;
  return {
    deepThinkEnabled: typeof settings.deepThinkEnabled === "boolean" ? settings.deepThinkEnabled : DEFAULT_DEEPSEEK_SETTINGS.deepThinkEnabled,
    searchEnabled: typeof settings.searchEnabled === "boolean" ? settings.searchEnabled : DEFAULT_DEEPSEEK_SETTINGS.searchEnabled,
    responseMode: settings.responseMode === "instant" || settings.responseMode === "expert" ? settings.responseMode : DEFAULT_DEEPSEEK_SETTINGS.responseMode,
  };
}

function deepSeekSettingsBySpaceId(snapshot: Record<string, unknown>): SessionSnapshot["deepSeekSettingsBySpaceId"] {
  if (!isRecord(snapshot.deepSeekSettingsBySpaceId)) return undefined;
  const entries = Object.entries(snapshot.deepSeekSettingsBySpaceId).flatMap(([spaceId, value]) => {
    if (!spaceId || !isRecord(value)) return [];
    const settings: DeepSeekSettings = {
      deepThinkEnabled: typeof value.deepThinkEnabled === "boolean" ? value.deepThinkEnabled : DEFAULT_DEEPSEEK_SETTINGS.deepThinkEnabled,
      searchEnabled: typeof value.searchEnabled === "boolean" ? value.searchEnabled : DEFAULT_DEEPSEEK_SETTINGS.searchEnabled,
      responseMode: value.responseMode === "instant" || value.responseMode === "expert" ? value.responseMode : DEFAULT_DEEPSEEK_SETTINGS.responseMode,
    };
    if (settings.responseMode === "expert") settings.searchEnabled = false;
    return [[spaceId, settings] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function uiPreferences(snapshot: Record<string, unknown>, sessionId: string): SessionSnapshot["uiPreferences"] | undefined {
  if (!isRecord(snapshot.uiPreferences)) return undefined;
  const preferences = snapshot.uiPreferences;
  return {
    uiPreferencesId: stringValue(preferences.uiPreferencesId, `ui_preferences_${sessionId}`),
    soundEnabled: preferences.soundEnabled === true,
    denseResultsTable: preferences.denseResultsTable === true,
  };
}

function runMode(value: unknown): RunMode | undefined {
  return value === "collect" || value === "collect_plus_process" || value === "collect_plus_process_plus_respond" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function vacancyIdFromUrl(value: string): string {
  try {
    return new URL(value).pathname.match(/^\/vacancy\/(\d+)/)?.[1] ?? "";
  } catch {
    return value.match(/(?:^|\/)vacancy\/(\d+)(?:\D|$)/)?.[1] ?? "";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
