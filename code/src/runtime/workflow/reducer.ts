import type { RuntimeState } from "../state/RuntimeState";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { transitionSessionState } from "./SessionStateMachine";
import { transitionVacancyUnitState } from "./VacancyUnitStateMachine";
import { transitionResponseAttemptState } from "./ResponseAttemptStateMachine";
import { appendResponseLedgerRecord } from "../ledgers/ResponseLedger";
import { enqueueManualAttention } from "../manual-attention/ManualAttentionQueue";
import { appendParkingResumeRecord, markParkingResumed } from "../parking/ParkingResumeLedger";
import type { ProviderHealthObservationRecord } from "../../domain/blockers/ProviderHealthObservationRecord";
import { appendResponseGateRecord, appendResponseOutcomeLedgerRecord, appendSubmitEvidenceRecord } from "../response-safety/ResponseSafetyLedger";
import type { CoverLetterGateRecord } from "../response-safety/CoverLetterGateRecord";
import type { ResumeResolutionGateRecord } from "../response-safety/ResumeResolutionGateRecord";
import { buildSubmitEvidenceGateRecord } from "../response-safety/SubmitEvidencePolicy";
import type { HhVacancyObservationDecision } from "../hh-vacancy-processing/acceptHhVacancyObservation";
import { markHhVacancyTerminal, type HhVacancyTerminalKind, type HhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import { hhRuntimeEventChronologyViolation } from "./assertHhRuntimeEventChronology";
import { buildFitCapsulesList } from "../market-intelligence/buildFitCapsulesList";
import { capabilityFlagsForStartedSession } from "../capability/capabilityFlags";
import type { AiAttemptRecord } from "../ai-queue";
import { createBridgeJobLedger } from "../bridge/BridgeJobLedger";
import { assignDeepSeekSpace, createDeepSeekSpacePool, quarantineDeepSeekSpace, reconcileDeepSeekSpaceStatuses } from "../deepseek-space-pool/DeepSeekSpacePool";

export function reduceRuntime(state: RuntimeState, event: RuntimeEventRecord): RuntimeState {
  const chronologyViolation = hhRuntimeEventChronologyViolation(state, event);
  if (chronologyViolation) return { ...state, hhConveyorViolation: chronologyViolation, sessionState: transitionSessionState(state.sessionState, "failed_with_unresolved_action") };
  state = appendAiAttemptRecordsFromEvent(state, event);
  switch (event.type) {
    case RUNTIME_EVENT_TYPES.sessionStarted:
      {
        const mode = event.payload.mode as RuntimeState["mode"];
        const sessionSnapshot = event.payload.sessionSnapshot as RuntimeState["sessionSnapshot"] ?? state.sessionSnapshot;
        const externalAiConsentAccepted = Boolean(event.payload.externalAiConsentAccepted);
        const candidateProfileContextAccepted = Boolean(event.payload.candidateProfileContextAccepted);
        const finalSelectedSettingsPreviewAccepted = Boolean(event.payload.finalSelectedSettingsPreviewAccepted) || Boolean(sessionSnapshot?.finalSelectedSettingsPreviewAccepted);
        const releaseCapabilityFlags = (state as Partial<RuntimeState>).releaseCapabilityFlags;
        const capabilityFlags = capabilityFlagsForStartedSession({
          flags: Array.isArray(releaseCapabilityFlags) ? releaseCapabilityFlags : [],
          mode,
          externalAiConsentAccepted,
          candidateProfileContextAccepted,
          finalSelectedSettingsPreviewAccepted,
          nativeTestAutomationPolicyMode: sessionSnapshot?.nativeTestAutomationPolicy?.mode,
          updatedAt: event.occurredAt,
        });
        return {
          ...state,
          mode,
          externalAiConsentAccepted,
          candidateProfileContextAccepted,
          routeResponsePolicy: event.payload.routeResponsePolicy === "respond_good_and_meh" ? "respond_good_and_meh" : "respond_good_only",
          sessionSnapshot,
          deepSeekSpacePool: reconcileDeepSeekSpaceStatuses(
            createDeepSeekSpacePool(sessionSnapshot?.deepSeekSpaceIds ?? state.deepSeekSpacePool.spaceIds),
            isDeepSeekSpaceStatusMap(event.payload.deepSeekSpaceStatuses) ? event.payload.deepSeekSpaceStatuses : {},
          ),
          sourceBatch: event.payload.sourceBatch as RuntimeState["sourceBatch"] ?? state.sourceBatch,
          capabilityFlags,
          sessionState: transitionSessionState(state.sessionState, "start_requested"),
        };
      };
    case RUNTIME_EVENT_TYPES.hhCurrentBrowserContextResolved:
      return {
        ...state,
        sourceBatch: event.payload.sourceBatch as RuntimeState["sourceBatch"],
      };
    case RUNTIME_EVENT_TYPES.hhSourceCollectionStarted:
      return {
        ...state,
        hhSourceCollection: event.payload.collection as RuntimeState["hhSourceCollection"],
        hhQueueCandidates: [],
      };
    case RUNTIME_EVENT_TYPES.hhSourceCollectionAdvanced:
      return reduceHhSourceCollectionAdvanced(state, event);
    case RUNTIME_EVENT_TYPES.hhSourceCollectionCompleted:
    case RUNTIME_EVENT_TYPES.hhQueueFreezeStarted:
      return state;
    case RUNTIME_EVENT_TYPES.hhQueueCollected:
      return {
        ...state,
        hhQueueCandidates: event.payload.candidates as RuntimeState["hhQueueCandidates"],
      };
    case RUNTIME_EVENT_TYPES.hhQueueFreezeCompleted:
      return {
        ...state,
        queueFreeze: event.payload.snapshot as RuntimeState["queueFreeze"],
        queue: (event.payload.snapshot as NonNullable<RuntimeState["queueFreeze"]>).queue,
        queueCursor: 0,
        hhQueueCandidates: undefined,
        hhVacancyTerminals: [],
        activeVacancyUnit: undefined,
        vacancyUnitState: transitionVacancyUnitState(state.vacancyUnitState, "candidate_discovered"),
      };
    case RUNTIME_EVENT_TYPES.hhVacancyUnitStarted:
      {
        const shared = event.payload.sharedDuplicateArtifact as {
          stage1?: RuntimeState["stage1"];
          stage2PlanningText?: string;
          selectedResumeId?: string;
          coverLetterText?: string;
        } | undefined;
        const prior = event.payload.priorWorkArtifact as typeof shared;
        const reusable = shared ?? prior;
        const vacancyId = event.payload.vacancyId as string;
        const routeNeedsLetter = reusable?.stage1?.route === "ROUTE_GOOD" || (reusable?.stage1?.route === "ROUTE_MEH" && state.routeResponsePolicy === "respond_good_and_meh");
        const needsDeepSeek = !reusable?.stage1 || (routeNeedsLetter && !reusable.coverLetterText);
        const assignment = needsDeepSeek ? assignDeepSeekSpace(state.deepSeekSpacePool, vacancyId, event.payload.queueCursor as number) : { pool: state.deepSeekSpacePool };
        return {
        ...state,
        queueCursor: event.payload.queueCursor as number,
        activeVacancyUnit: { vacancyId, queueCursor: event.payload.queueCursor as number, startedAt: event.occurredAt },
        deepSeekSpacePool: assignment.pool,
        vacancyUnitState: transitionVacancyUnitState(undefined, shared ? "duplicate_shared_letter_linked" : "candidate_discovered"),
        stage1: reusable?.stage1,
        stage2PlanningText: reusable?.stage2PlanningText,
        stage2SelectedResumeId: reusable?.selectedResumeId,
        coverLetterText: reusable?.coverLetterText,
        };
      };
    case RUNTIME_EVENT_TYPES.vacancyObservationReady: {
      const decision = event.payload.decision as HhVacancyObservationDecision;
      const terminal = event.payload.terminalRecord as HhVacancyTerminalRecord | undefined;
      const isSharedDuplicateMember = state.queue[state.activeVacancyUnit?.queueCursor ?? -1]?.duplicatePolicyRole === "shared_letter_member";
      return {
        ...state,
        sessionState: state.mode === "collect" ? state.sessionState : transitionSessionState(state.sessionState, "processing_started"),
        currentVacancy: event.payload.vacancy as RuntimeState["currentVacancy"],
        currentVacancyObservation: event.payload.vacancyObservation as RuntimeState["currentVacancyObservation"],
        currentCompanyContext: event.payload.companyContext as RuntimeState["currentCompanyContext"],
        stage0PromptInjectionSanitization: undefined,
        vacancyUnitState: decision.kind === "ai_ready"
          ? transitionVacancyUnitState(state.vacancyUnitState, isSharedDuplicateMember ? "duplicate_shared_letter_linked" : "queued_for_ai")
          : transitionVacancyUnitState(state.vacancyUnitState, terminalTransition(decision.terminalKind)),
        hhVacancyTerminals: terminal ? markHhVacancyTerminal(state.hhVacancyTerminals, terminal) : state.hhVacancyTerminals,
      };
    }
    case RUNTIME_EVENT_TYPES.deepSeekSpaceQuarantined: {
      const deepSeekSpaceId = event.payload.deepSeekSpaceId as string;
      const reason = event.payload.reason as string;
      const status = event.payload.status === "login_required" ? "login_required" : event.payload.status === "unavailable" ? "unavailable" : event.payload.status === "cooldown" ? "cooldown" : "quarantined";
      const quarantined = quarantineDeepSeekSpace(state.deepSeekSpacePool, deepSeekSpaceId, reason, event.occurredAt, status, typeof event.payload.retryAt === "string" ? event.payload.retryAt : undefined);
      const vacancyId = state.activeVacancyUnit?.vacancyId ?? state.currentVacancy?.vacancyId;
      const reassigned = vacancyId ? assignDeepSeekSpace(quarantined, vacancyId, state.queueCursor) : { pool: quarantined };
      return {
        ...resetCurrentVacancyAiWork(state),
        deepSeekSpacePool: reassigned.pool,
        providerHealthObservations: appendProviderHealthObservation(state.providerHealthObservations, event.payload.providerHealthObservation),
      };
    }
    case RUNTIME_EVENT_TYPES.hhVacancyScraped:
      return {
        ...state,
        sessionState: state.mode === "collect" ? state.sessionState : transitionSessionState(state.sessionState, "processing_started"),
        currentVacancy: event.payload.vacancy as RuntimeState["currentVacancy"],
        currentVacancyObservation: event.payload.vacancyObservation as RuntimeState["currentVacancyObservation"],
        stage0PromptInjectionSanitization: undefined,
        vacancyUnitState: state.mode === "collect" ? transitionVacancyUnitState(state.vacancyUnitState, "terminal_before_ai") : transitionVacancyUnitState(state.vacancyUnitState, "queued_for_ai"),
      };
    case RUNTIME_EVENT_TYPES.aiStage0Accepted:
      return {
        ...state,
        stage0PromptInjectionSanitization: {
          vacancyId: event.payload.vacancyId as string,
          injectionFound: event.payload.injectionFound as boolean,
          sanitizedVacancyText: event.payload.sanitizedVacancyText as string,
          removedInstructions: event.payload.removedInstructions as string,
          signalIds: event.payload.signalIds as string[],
          signalPhrases: event.payload.signalPhrases as string[],
          answerHash: event.payload.answerHash as string | undefined,
          acceptedAt: event.occurredAt,
        },
      };
    case RUNTIME_EVENT_TYPES.aiStage1Accepted: {
      const stage1 = event.payload.stage1 as RuntimeState["stage1"];
      const transition = stage1?.route === "ROUTE_GOOD" ? "route_good" : stage1?.route === "ROUTE_MEH" ? "route_meh" : "route_bad";
      return { ...state, stage1, vacancyUnitState: transitionVacancyUnitState(state.vacancyUnitState, transition) };
    }
    case RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded: {
      const record = event.payload.record as HhVacancyTerminalRecord;
      return {
        ...state,
        hhVacancyTerminals: markHhVacancyTerminal(state.hhVacancyTerminals, record),
        providerHealthObservations: appendProviderHealthObservation(state.providerHealthObservations, event.payload.providerHealthObservation),
        vacancyUnitState: transitionVacancyUnitState(state.vacancyUnitState, terminalTransition(record.terminalKind)),
      };
    }
    case RUNTIME_EVENT_TYPES.hhNextVacancySelected:
      return {
        ...state,
        queueCursor: event.payload.queueCursor as number,
        activeVacancyUnit: undefined,
        currentVacancy: undefined,
        currentVacancyObservation: undefined,
        currentCompanyContext: undefined,
        vacancyUnitState: transitionVacancyUnitState(undefined, "candidate_discovered"),
        stage0PromptInjectionSanitization: undefined,
        stage1: undefined,
        stage2PlanningText: undefined,
        stage2SelectedResumeId: undefined,
        coverLetterText: undefined,
        plannedActions: [],
        responseAttemptState: undefined,
        currentNativeTest: undefined,
      };
    case RUNTIME_EVENT_TYPES.aiStage2Accepted:
      return {
        ...state,
        stage2PlanningText: event.payload.planningText as string,
        stage2SelectedResumeId: event.payload.selectedResumeId as string | undefined,
        vacancyUnitState: transitionVacancyUnitState(state.vacancyUnitState, "ai_started"),
      };
    case RUNTIME_EVENT_TYPES.aiStage3Accepted:
      return {
        ...state,
        coverLetterText: event.payload.coverLetterText as string,
        vacancyUnitState: transitionVacancyUnitState(state.vacancyUnitState, "letter_accepted"),
      };
    case RUNTIME_EVENT_TYPES.nativeTestRead:
      {
        const nativeTest = event.payload.nativeTest as RuntimeState["currentNativeTest"];
        return {
          ...state,
          currentNativeTest: nativeTest,
          responseAttemptState: nativeTest?.status === "absent"
            ? transitionResponseAttemptState(state.responseAttemptState, "preflight_needed")
            : nativeTest?.status === "observed"
              ? transitionResponseAttemptState(state.responseAttemptState, "answer_native_test")
              : transitionResponseAttemptState(state.responseAttemptState, "manual_response"),
        };
      }
    case RUNTIME_EVENT_TYPES.nativeTestAnswerAccepted: {
      const nativeTest = event.payload.nativeTest as RuntimeState["currentNativeTest"];
      return {
        ...state,
        currentNativeTest: nativeTest,
        responseAttemptState: nativeTest?.status === "answer_accepted"
          ? transitionResponseAttemptState(state.responseAttemptState, "fill_native_test")
          : transitionResponseAttemptState(state.responseAttemptState, "manual_response"),
      };
    }
    case RUNTIME_EVENT_TYPES.nativeTestAnswerRejected:
      return {
        ...state,
        currentNativeTest: event.payload.nativeTest as RuntimeState["currentNativeTest"],
        responseAttemptState: transitionResponseAttemptState(state.responseAttemptState, "answer_native_test"),
      };
    case RUNTIME_EVENT_TYPES.nativeTestFillCompleted: {
      const nativeTest = event.payload.nativeTest as RuntimeState["currentNativeTest"];
      return {
        ...state,
        currentNativeTest: nativeTest,
        responseAttemptState: nativeTest?.status === "filled"
          ? transitionResponseAttemptState(state.responseAttemptState, "preflight_needed")
          : nativeTest?.status === "observed"
            ? transitionResponseAttemptState(state.responseAttemptState, "answer_native_test")
            : transitionResponseAttemptState(state.responseAttemptState, "manual_response"),
      };
    }
    case RUNTIME_EVENT_TYPES.plannedHhResponseActionCreated:
      return {
        ...state,
        plannedActions: [...state.plannedActions, event.payload.action as RuntimeState["plannedActions"][number]],
        responseAttemptState: transitionResponseAttemptState(state.responseAttemptState, "preflight_needed"),
      };
    case RUNTIME_EVENT_TYPES.responseSafetyChecked:
      return {
        ...state,
        responseAttemptState:
          event.payload.allowed === true
            ? transitionResponseAttemptState(state.responseAttemptState, "ready_for_submit")
            : transitionResponseAttemptState(state.responseAttemptState, "preflight_blocked"),
        responseSafetyLedger: {
          ...appendResponseGateRecord(state.responseSafetyLedger, event.payload.gate as Parameters<typeof appendResponseGateRecord>[1]),
          responseOutcomeLedgerRecords: event.payload.responseOutcomeLedgerRecord
            ? appendResponseOutcomeLedgerRecord(state.responseSafetyLedger, event.payload.responseOutcomeLedgerRecord as Parameters<typeof appendResponseOutcomeLedgerRecord>[1]).responseOutcomeLedgerRecords
            : state.responseSafetyLedger.responseOutcomeLedgerRecords,
        },
      };
    case RUNTIME_EVENT_TYPES.responseLedgerCommitted: {
      const responseRecord = event.payload.record as Parameters<typeof appendResponseLedgerRecord>[1];
      const submitEvidenceRecord = event.payload.submitEvidenceRecord as Parameters<typeof appendSubmitEvidenceRecord>[1] | undefined;
      const resumeResolutionGateRecord = event.payload.resumeResolutionGateRecord as ResumeResolutionGateRecord | undefined;
      const coverLetterGateRecord = event.payload.coverLetterGateRecord as CoverLetterGateRecord | undefined;
      const submitEvidenceGateRecord = submitEvidenceRecord
        ? buildSubmitEvidenceGateRecord({
          sessionId: state.sessionId,
          checkedAt: responseRecord.recordedAt,
          record: submitEvidenceRecord,
          expectedVacancyId: responseRecord.vacancyId,
        })
        : undefined;
      let responseSafetyLedger = submitEvidenceRecord
        ? appendSubmitEvidenceRecord(state.responseSafetyLedger, submitEvidenceRecord)
        : state.responseSafetyLedger;
      if (resumeResolutionGateRecord || coverLetterGateRecord || submitEvidenceGateRecord) {
        responseSafetyLedger = {
          ...responseSafetyLedger,
          responseGateRecords: responseSafetyLedger.responseGateRecords.map((record) =>
            record.responseGateRecordId === responseRecord.responseGateRecordId || (!responseRecord.responseGateRecordId && record.vacancyId === responseRecord.vacancyId)
              ? {
                ...record,
                resumeResolutionGateRecord: resumeResolutionGateRecord ?? record.resumeResolutionGateRecord,
                coverLetterGateRecord: coverLetterGateRecord ?? record.coverLetterGateRecord,
                submitEvidenceGateRecord: submitEvidenceGateRecord ?? record.submitEvidenceGateRecord,
              }
              : record,
          ),
        };
      }
      const safeResponseRecord = sentRecordHasPassedSubmitEvidenceGate(responseSafetyLedger, responseRecord)
        ? responseRecord
        : downgradeUnsafeSentRecord(responseRecord);
      return {
        ...state,
        responseAttemptState: responseAttemptStateAfterLedgerOutcome(state.responseAttemptState, safeResponseRecord.outcome),
        responseLedger: appendResponseLedgerRecord(state.responseLedger, safeResponseRecord),
        responseSafetyLedger,
      };
    }
    case RUNTIME_EVENT_TYPES.postSessionAnalysisStarted:
      return {
        ...state,
        marketIntelligenceState: {
          ...state.marketIntelligenceState,
          status: "queued",
          fitCapsulesList: event.payload.fitCapsulesList as RuntimeState["marketIntelligenceState"]["fitCapsulesList"],
          sameChatUnit: event.payload.marketSameChatUnit as RuntimeState["marketIntelligenceState"]["sameChatUnit"],
          terminalProcessingRequested: true,
        },
        marketReportState: { status: "queued" },
        companionState: {
          ...state.companionState,
          finalSessionReport: {
            ...state.companionState.finalSessionReport,
            status: "queued",
            updatedAt: event.occurredAt,
          },
        },
        companionReportState: {
          ...state.companionReportState,
          finalSessionReportStatus: "queued",
        },
      };
    case RUNTIME_EVENT_TYPES.marketIntelligenceReportAccepted: {
      const report = event.payload.report as RuntimeState["marketIntelligenceState"]["report"];
      state = quarantineFailedPostSessionSpace(state, event);
      return {
        ...state,
        marketIntelligenceState: {
          ...state.marketIntelligenceState,
          status: report?.status === "ready" ? "ready" : "failed",
          sameChatUnit: event.payload.unit as RuntimeState["marketIntelligenceState"]["sameChatUnit"],
          report,
          terminalProcessingRequested: true,
          failureReason: report?.status === "failed" ? report.failureReason : undefined,
        },
        marketReportState: {
          status: report?.status === "ready" ? "ready" : "failed",
          artifactRef: report?.artifactRef,
          failureReason: report?.failureReason,
        },
      };
    }
    case RUNTIME_EVENT_TYPES.companionFinalSessionReportAccepted: {
      const report = event.payload.report as RuntimeState["companionState"]["finalSessionReport"];
      state = quarantineFailedPostSessionSpace(state, event);
      return {
        ...state,
        companionState: {
          ...state.companionState,
          finalSessionReport: report,
        },
        companionReportState: {
          ...state.companionReportState,
          finalSessionReportStatus: report.status === "ready" ? "ready" : "failed",
          lastSuccessfulCompanionText: report.status === "ready" ? report.sessionHealthShortPreview : state.companionReportState.lastSuccessfulCompanionText,
        },
      };
    }
    case RUNTIME_EVENT_TYPES.manualAttentionQueued:
      return {
        ...state,
        manualAttentionQueue: enqueueManualAttention(state.manualAttentionQueue, event.payload.entry as Parameters<typeof enqueueManualAttention>[1]),
      };
    case RUNTIME_EVENT_TYPES.sessionParked:
      state = event.payload.resetCurrentVacancyAiWork === true ? resetCurrentVacancyAiWork(state) : state;
      if (typeof event.payload.deepSeekSpaceId === "string") {
        const status = event.payload.deepSeekSpaceStatus === "login_required" ? "login_required" : event.payload.deepSeekSpaceStatus === "unavailable" ? "unavailable" : event.payload.deepSeekSpaceStatus === "cooldown" ? "cooldown" : "quarantined";
        state = {
          ...state,
          deepSeekSpacePool: quarantineDeepSeekSpace(state.deepSeekSpacePool, event.payload.deepSeekSpaceId, String(event.payload.deepSeekSpaceReason ?? "provider_unavailable"), event.occurredAt, status, typeof event.payload.deepSeekSpaceRetryAt === "string" ? event.payload.deepSeekSpaceRetryAt : undefined),
        };
      }
      return {
        ...state,
        sessionState: sessionStateForParking(event.payload.record) ?? transitionSessionState(state.sessionState, "blocker_parked"),
        providerHealthObservations: appendProviderHealthObservation(state.providerHealthObservations, event.payload.providerHealthObservation),
        responseSafetyLedger: event.payload.gate
          ? {
              ...appendResponseGateRecord(state.responseSafetyLedger, event.payload.gate as Parameters<typeof appendResponseGateRecord>[1]),
              responseOutcomeLedgerRecords: event.payload.responseOutcomeLedgerRecord
                ? appendResponseOutcomeLedgerRecord(state.responseSafetyLedger, event.payload.responseOutcomeLedgerRecord as Parameters<typeof appendResponseOutcomeLedgerRecord>[1]).responseOutcomeLedgerRecords
                : state.responseSafetyLedger.responseOutcomeLedgerRecords,
            }
          : state.responseSafetyLedger,
        parkingResumeLedger: event.payload.record
          ? appendParkingResumeRecord(state.parkingResumeLedger, event.payload.record as Parameters<typeof appendParkingResumeRecord>[1])
          : state.parkingResumeLedger,
      };
    case RUNTIME_EVENT_TYPES.sessionResumed:
      return {
        ...state,
        /*
          Возвращаться в сбор незачем, если очередь уже заморожена: работа
          продолжается с того места, где остановилась. Раньше снятая с паузы
          сессия объявляла себя сбором вакансий — на деле она сразу же шла
          обрабатывать очередь, но в панели это выглядело как начало заново.
        */
        sessionState: state.queueFreeze && state.queue.length > 0
          ? transitionSessionState(state.sessionState, "processing_started")
          : transitionSessionState(state.sessionState, "resume_requested"),
        parkingResumeLedger: typeof event.payload.parkingResumeRecordId === "string"
          ? markParkingResumed(state.parkingResumeLedger, event.payload.parkingResumeRecordId, event.occurredAt)
          : state.parkingResumeLedger,
      };
    case RUNTIME_EVENT_TYPES.sessionPaused:
      return { ...state, sessionState: transitionSessionState(state.sessionState, "pause_requested") };
    case RUNTIME_EVENT_TYPES.sessionRestarted:
      return {
        ...state,
        sessionState: transitionSessionState(state.sessionState, "restart_requested"),
        queueCursor: 0,
        currentVacancy: undefined,
        currentVacancyObservation: undefined,
        currentCompanyContext: undefined,
        stage0PromptInjectionSanitization: undefined,
        stage1: undefined,
        stage2PlanningText: undefined,
        stage2SelectedResumeId: undefined,
        coverLetterText: undefined,
        plannedActions: [],
        currentNativeTest: undefined,
        hhQueueCandidates: undefined,
        hhSourceCollection: undefined,
        queueFreeze: undefined,
        queue: [],
        durableUnits: [],
        bridgeJobLedger: createBridgeJobLedger(),
        hhVacancyTerminals: [],
        activeVacancyUnit: undefined,
        turboRuntime: undefined,
        hhConveyorViolation: undefined,
      };
    case RUNTIME_EVENT_TYPES.sessionDone:
    case RUNTIME_EVENT_TYPES.sessionCompleted:
      return {
        ...state,
        sessionState: transitionSessionState(state.sessionState, "completed_clean"),
        marketIntelligenceState: {
          ...state.marketIntelligenceState,
          fitCapsulesList: buildFitCapsulesList(state, event.occurredAt),
        },
      };
    case RUNTIME_EVENT_TYPES.runtimeBlocked:
      return { ...state, sessionState: transitionSessionState(state.sessionState, "failed_with_unresolved_action") };
    default:
      return state;
  }
}

function isDeepSeekSpaceStatusMap(value: unknown): value is Readonly<Record<string, import("../deepseek-space-pool/DeepSeekSpacePool").DeepSeekSpaceRuntimeStatus>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const state = (item as { state?: unknown }).state;
    return state === "ready" || state === "login_required" || state === "cooldown" || state === "unavailable" || state === "quarantined";
  });
}

function appendAiAttemptRecordsFromEvent(state: RuntimeState, event: RuntimeEventRecord): RuntimeState {
  const records = event.payload.aiAttemptRecords;
  if (!Array.isArray(records) || records.length === 0) return state;
  return { ...state, aiAttemptRecords: [...state.aiAttemptRecords, ...(records as AiAttemptRecord[])] };
}

function resetCurrentVacancyAiWork(state: RuntimeState): RuntimeState {
  const vacancyId = state.activeVacancyUnit?.vacancyId ?? state.currentVacancy?.vacancyId;
  return {
    ...state,
    currentVacancy: undefined,
    currentVacancyObservation: undefined,
    currentCompanyContext: undefined,
    stage0PromptInjectionSanitization: undefined,
    stage1: undefined,
    stage2PlanningText: undefined,
    stage2SelectedResumeId: undefined,
    coverLetterText: undefined,
    plannedActions: vacancyId ? state.plannedActions.filter((action) => action.vacancyId !== vacancyId) : state.plannedActions,
    responseAttemptState: undefined,
    currentNativeTest: undefined,
    vacancyUnitState: transitionVacancyUnitState(undefined, "candidate_discovered"),
  };
}

function reduceHhSourceCollectionAdvanced(state: RuntimeState, event: RuntimeEventRecord): RuntimeState {
  if (event.payload.collection) {
    return {
      ...state,
      hhSourceCollection: event.payload.collection as RuntimeState["hhSourceCollection"],
      hhQueueCandidates: event.payload.candidates as RuntimeState["hhQueueCandidates"],
    };
  }
  const collection = state.hhSourceCollection;
  const sourceState = objectPayload(event.payload.sourceState);
  if (!collection || !sourceState) return state;
  const sourceCursor = numberPayload(event.payload.sourceCursor, collection.sourceCursor);
  const currentSource = collection.sources[sourceCursor];
  if (!currentSource) return state;
  const newCandidates = Array.isArray(event.payload.newCandidates)
    ? event.payload.newCandidates as NonNullable<RuntimeState["hhQueueCandidates"]>
    : [];
  const updatedSource = {
    ...currentSource,
    status: stringPayload(sourceState.status, currentSource.status) as typeof currentSource.status,
    pageCount: numberPayload(sourceState.pageCount, currentSource.pageCount),
    visitedNormalizedPageUrls: stringArrayPayload(sourceState.visitedNormalizedPageUrls, currentSource.visitedNormalizedPageUrls),
    nextPageUrl: nullableStringPayload(sourceState.nextPageUrl, currentSource.nextPageUrl),
    diagnostics: stringArrayPayload(sourceState.diagnostics, currentSource.diagnostics),
    terminalOutcome: nullableStringPayload(sourceState.terminalOutcome, currentSource.terminalOutcome) as typeof currentSource.terminalOutcome,
    candidates: [...currentSource.candidates, ...newCandidates],
  };
  const sources = collection.sources.map((source, index) => index === sourceCursor ? updatedSource : source);
  const nextCollection = {
    ...collection,
    status: stringPayload(event.payload.collectionStatus, collection.status) as typeof collection.status,
    sourceCursor: numberPayload(event.payload.nextSourceCursor, collection.sourceCursor),
    sources,
    completedAt: nullableStringPayload(event.payload.collectionCompletedAt, collection.completedAt),
    blockedReason: nullableStringPayload(event.payload.collectionBlockedReason, collection.blockedReason),
  };
  return {
    ...state,
    hhSourceCollection: nextCollection,
    hhQueueCandidates: [...(state.hhQueueCandidates ?? []), ...newCandidates],
  };
}

function objectPayload(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function numberPayload(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringPayload<T extends string>(value: unknown, fallback: T): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStringPayload(value: unknown, fallback: string | undefined): string | undefined;
function nullableStringPayload(value: unknown, fallback: string | null): string | null;
function nullableStringPayload(value: unknown, fallback: string | null | undefined): string | null | undefined {
  if (typeof value === "string") return value;
  if (value === null) return null;
  return fallback;
}

function stringArrayPayload(value: unknown, fallback: readonly string[]): readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : fallback;
}

function appendProviderHealthObservation(records: ProviderHealthObservationRecord[], value: unknown): ProviderHealthObservationRecord[] {
  if (!value) return records;
  const record = value as ProviderHealthObservationRecord;
  return records.some((current) => current.providerHealthObservationRecordId === record.providerHealthObservationRecordId) ? records : [...records, record];
}

function quarantineFailedPostSessionSpace(state: RuntimeState, event: RuntimeEventRecord): RuntimeState {
  const attempts = Array.isArray(event.payload.aiAttemptRecords) ? event.payload.aiAttemptRecords as AiAttemptRecord[] : [];
  const failed = [...attempts].reverse().find((attempt) => attempt.deepSeekSpaceId && attempt.providerHealthStatus);
  if (!failed?.deepSeekSpaceId) return state;
  const reason = failed.validatorOutcome?.reason ?? failed.providerHealthStatus ?? "provider_unavailable";
  const status = reason === "login_gate" ? "login_required" : failed.providerHealthStatus === "provider_unavailable" ? "unavailable" : "quarantined";
  return {
    ...state,
    deepSeekSpacePool: quarantineDeepSeekSpace(state.deepSeekSpacePool, failed.deepSeekSpaceId, reason, event.occurredAt, status),
  };
}

function sentRecordHasPassedSubmitEvidenceGate(
  responseSafetyLedger: RuntimeState["responseSafetyLedger"],
  record: Parameters<typeof appendResponseLedgerRecord>[1],
): boolean {
  if (record.outcome !== "sent_confirmed" && record.outcome !== "sent_confirmed_without_letter") return true;
  return responseSafetyLedger.responseGateRecords.some((gate) =>
    gate.responseGateRecordId === record.responseGateRecordId
      && gate.vacancyId === record.vacancyId
      && gate.submitEvidenceGateRecord?.passed === true,
  );
}

function downgradeUnsafeSentRecord(record: Parameters<typeof appendResponseLedgerRecord>[1]): Parameters<typeof appendResponseLedgerRecord>[1] {
  return {
    ...record,
    outcome: "ambiguous_after_click",
    submittedAt: undefined,
    countsTowardRolling24h: false,
    conservativeAmbiguityCount: true,
    reasonCode: "submit_evidence_gate_missing_for_sent",
    evidenceRefs: [...new Set([...record.evidenceRefs, "submit_evidence_gate:missing"])],
    anomalyClass: "submit_uncertainty",
  };
}

function sessionStateForParking(record: unknown): RuntimeState["sessionState"] | null {
  const kind = (record as { kind?: string } | undefined)?.kind;
  if (kind === "scheduled_wait") return transitionSessionState("processing", "schedule_wait_needed");
  if (kind === "limit_wait") return transitionSessionState("processing", "limit_wait_needed");
  if (kind === "adapter_retry_delay") return "processing";
  if (kind === "network_wait") return transitionSessionState("processing", "network_wait_needed");
  if (kind === "provider_unavailable_wait") return transitionSessionState("processing", "provider_unavailable");
  if (kind === "provider_blocked") return transitionSessionState("processing", "provider_blocker");
  if (kind === "hh_blocked") return transitionSessionState("processing", "hh_blocker");
  return null;
}

function terminalTransition(kind: HhVacancyTerminalKind): Parameters<typeof transitionVacancyUnitState>[1] {
  if (kind === "letter_ready") return "letter_accepted";
  if (kind === "route_bad") return "route_bad";
  if (kind === "route_meh_excluded") return "route_meh_excluded";
  if (kind === "sent_confirmed") return "sent_confirmed";
  if (kind === "sent_confirmed_without_letter") return "sent_confirmed_without_letter";
  if (kind === "already_applied") return "already_applied";
  if (kind === "manually_sendable") return "manual_response";
  if (kind === "impossible_to_send") return "impossible_to_send";
  if (kind === "local_error_before_submit") return "local_error_before_submit";
  if (kind === "local_error_after_submit") return "local_error_after_submit";
  return "terminal_before_ai";
}

function responseAttemptStateAfterLedgerOutcome(
  current: RuntimeState["responseAttemptState"],
  outcome: Parameters<typeof appendResponseLedgerRecord>[1]["outcome"],
): RuntimeState["responseAttemptState"] {
  switch (outcome) {
    case "sent_confirmed": return transitionResponseAttemptState(current, "sent_confirmed");
    case "sent_confirmed_without_letter": return transitionResponseAttemptState(current, "sent_confirmed_without_letter");
    case "manual_response":
    case "manually_sendable": return transitionResponseAttemptState(current, "manual_response");
    case "impossible_to_send": return transitionResponseAttemptState(current, "impossible");
    case "ambiguous_after_click":
    case "local_error_after_submit": return transitionResponseAttemptState(current, "local_error_after_submit");
    case "planned_only": return current;
    default: return transitionResponseAttemptState(current, "local_error_before_submit");
  }
}
