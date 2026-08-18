import { describe, expect, it } from "vitest";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { setCapabilityFlag } from "../capability/capabilityFlags";
import { buildResponseSafetyEvidenceChain } from "../response-safety/responseSafetyEvidenceChain";
import { decideSubmitEvidencePolicy } from "../response-safety/SubmitEvidencePolicy";
import type { VirtualMutationPlan } from "../response-safety/VirtualMutationPlan";
import type { SubmitEvidenceRecord } from "../response-safety/SubmitEvidenceRecord";
import type { ResponseSafetyGateEvidence } from "../response-safety/submitGateChecklist";
import type { HhPacingEvidence } from "../hh-response-pacing";
import { executeEffect } from "../workflow/executeEffect";
import { hhOrdinaryResponsePath } from "../../testing/providerDomTestFixtures";
import { reduceRuntime } from "../workflow/reducer";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";

function responseReadyState() {
  const state = {
    ...createInitialRuntimeState("session_response_evidence", "2026-01-01T00:00:00.000Z"),
    mode: "collect_plus_process_plus_respond" as const,
    externalAiConsentAccepted: true,
    stage1: { route: "ROUTE_GOOD" as const },
    coverLetterText: "Accepted final cover letter",
    currentVacancy: {
      vacancyId: "hh:response-evidence",
      sourceId: "source:1",
      url: "https://hh.ru/vacancy/response-evidence",
      title: "Role",
      descriptionText: "Description",
      observedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  return {
    ...state,
    capabilityFlags: setCapabilityFlag(
      state.capabilityFlags,
      "cap.response_submit.enabled",
      true,
      "ready_for_full_response",
      "2026-01-01T00:00:00.000Z",
      ["evidence:response-safety"],
    ),
  };
}

function virtualMutationPlan(): VirtualMutationPlan {
  return {
    virtualMutationPlanId: "virtual_mutation_plan_response_evidence",
    sessionId: "session_response_evidence",
    vacancyId: "hh:response-evidence",
    intendedMutation: "hh.submit_response_attempt",
    supportingEvidenceRefs: ["evidence:fresh-preflight", "evidence:scoped-submit-control"],
    requiredCapabilities: ["cap.response_submit.enabled"],
    postClickEvidenceExpectations: ["direct_confirmation", "post_click_applied_state"],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const checkedAt = "2026-01-01T00:00:00.000Z";
const pacingEvidence: HhPacingEvidence = {
  checkedAt, decision: "allow", reasonCode: "allowed", nextEligibleAt: null,
  session: { allowed: true, limit: 50, used: 0, remaining: 50 },
  rolling24h: { allowed: true, limit: 50, used: 0, remaining: 50, windowStartedAt: "2025-12-31T00:00:00.000Z", nextEligibleAt: null },
  schedule: { allowed: true, localTime: "00:00", nextEligibleAt: null },
  delay: { allowed: true, delaySeconds: 90, lastAttemptAt: null, nextEligibleAt: null },
  evidenceRefs: [],
};

function evidence(): ResponseSafetyGateEvidence {
  const common = { sessionId: "session_response_evidence", vacancyId: "hh:response-evidence", checkedAt };
  return {
    responsePreflightGateRecord: {
      ...common, responsePreflightGateRecordId: "preflight", mode: "collect_plus_process_plus_respond", consent: "accepted",
      capabilityFlag: "cap.response_submit.enabled", capabilityFlagState: "enabled", currentVacancyId: common.vacancyId,
      routeState: "ROUTE_GOOD", finalCoverLetterPresence: "present", scheduleLimitState: "allowed_now", workspacePermissionState: "ready",
      passed: true, reasonCodes: [], evidenceRefs: ["fresh_vacancy"],
    },
    responseSurfaceGateRecord: {
      ...common, responseSurfaceGateRecordId: "surface", observedSurfaceType: "required_letter_pre_submit", formRoot: "response_form",
      responsePathEvidenceRefs: ["ordinary_response_path"], responseSurfacePhase: "pre_submit_modal", classification: "required_cover_letter",
      passed: true, reasonCodes: [],
    },
    resumeResolutionGateRecord: {
      ...common, resumeResolutionGateRecordId: "resume", intendedResume: "resume-1", visibleOptions: [{ responseResumeOptionId: "resume-1", selected: true, disabledOrUnusableEvidenceRefs: [] }],
      actualResume: "resume-1", substitutionAllowed: false, substitutionUsed: false, strictPolicyBlock: false, passed: true, reasonCodes: [], evidenceRefs: ["resume-1"],
    },
    coverLetterGateRecord: {
      ...common, coverLetterGateRecordId: "letter", generatedFinalLetterId: "letter-1", insertionTarget: "pre_submit",
      exactInsertedValue: "Accepted final cover letter", verificationResult: "exact_match", passed: true, reasonCodes: [], evidenceRefs: ["letter-1"],
    },
    nativeTestGateRecord: {
      ...common, nativeTestGateRecordId: "native", scopedFormSnapshotId: "form-1", symbolTableCompleteness: "not_applicable",
      parserOutcome: "not_applicable", attemptedFields: [], verifiedFields: [], linkedFreeTextHandling: "not_applicable", passed: true, reasonCodes: [], evidenceRefs: ["form-1"],
    },
    submitControlGateRecord: {
      ...common, submitControlGateRecordId: "submit", scopedControlId: "vacancy-response-submit-popup", controlEvidenceRefs: ["submit"],
      visible: true, enabled: true, finalTarget: true, currentVacancyBinding: true, standardWarningHandling: "absent", passed: true, reasonCodes: [],
    },
  };
}

describe("Response Safety evidence chain", () => {
  it("emits planned_only before accepted submit evidence", () => {
    const chain = buildResponseSafetyEvidenceChain({
      state: responseReadyState(),
      checkedAt,
      plan: virtualMutationPlan(),
      pacingEvidence,
      evidence: evidence(),
    });
    expect(chain.responseGateRecord.responsePreflightGateRecord?.mode).toBe("collect_plus_process_plus_respond");
    expect(chain.responseGateRecord.allowed).toBe(true);
    expect(chain.responseGateRecord.responseOutcomeLedgerRecord?.terminalOutcome).toBe("planned_only");
  });

  it("rejects post-click applied state outside 60-second evidence window", () => {
    const submitEvidenceRecord: SubmitEvidenceRecord = {
      submitEvidenceRecordId: "submit_evidence_window_failure",
      attemptId: "attempt_window_failure",
      vacancyId: "hh:response-evidence",
      canonicalUrl: "https://hh.ru/vacancy/response-evidence",
      attemptNumber: 1,
      clickConfidence: "known",
      evidenceKind: "post_click_applied_state",
      selectorEvidenceRefs: ["evidence:selector"],
      textEvidenceRefs: ["evidence:text"],
      scopedExcludedControlDiagnostics: [],
      clickTimestamp: "2026-01-01T00:00:00.000Z",
      evidenceTimestamp: "2026-01-01T00:01:01.000Z",
      conservativeLimitAccounting: true,
    };
    expect(decideSubmitEvidencePolicy(submitEvidenceRecord).reasonCode).toBe("post_click_applied_state_evidence_window_expired");
    const chain = buildResponseSafetyEvidenceChain({
      state: responseReadyState(),
      checkedAt: "2026-01-01T00:01:01.000Z",
      plan: virtualMutationPlan(),
      pacingEvidence: { ...pacingEvidence, checkedAt: "2026-01-01T00:01:01.000Z" },
      evidence: evidence(),
      submitEvidenceRecord,
    });
    expect(chain.responseGateRecord.allowed).toBe(false);
    expect(chain.responseOutcomeLedgerRecord.conservativeLimitAccounting).toBe(true);
  });

  it("downgrades raw sent ledger commits without a passed submit-evidence gate", () => {
    const chain = buildResponseSafetyEvidenceChain({
      state: responseReadyState(),
      checkedAt,
      plan: virtualMutationPlan(),
      pacingEvidence,
      evidence: evidence(),
    });
    const state = {
      ...responseReadyState(),
      responseAttemptState: "ready_for_submit" as const,
      responseSafetyLedger: {
        ...responseReadyState().responseSafetyLedger,
        responseGateRecords: [chain.responseGateRecord],
      },
    };
    const event = runtimeEvent(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
      record: sentRecord(chain.responseGateRecord.responseGateRecordId),
    });

    const reduced = reduceRuntime(state, event);

    expect(reduced.responseLedger.records[0]).toMatchObject({
      outcome: "ambiguous_after_click",
      reasonCode: "submit_evidence_gate_missing_for_sent",
      countsTowardRolling24h: false,
      conservativeAmbiguityCount: true,
      anomalyClass: "submit_uncertainty",
    });
  });

  it("keeps sent ledger commits only when a submit-evidence gate has passed", () => {
    const submitEvidenceRecord: SubmitEvidenceRecord = {
      submitEvidenceRecordId: "submit_evidence_direct_confirmation",
      attemptId: "attempt_direct_confirmation",
      vacancyId: "hh:response-evidence",
      canonicalUrl: "https://hh.ru/vacancy/response-evidence",
      attemptNumber: 1,
      clickConfidence: "known",
      evidenceKind: "direct_confirmation",
      selectorEvidenceRefs: ["submit:confirmation"],
      textEvidenceRefs: ["text:confirmation"],
      scopedExcludedControlDiagnostics: [],
      clickTimestamp: checkedAt,
      evidenceTimestamp: checkedAt,
      conservativeLimitAccounting: false,
    };
    const chain = buildResponseSafetyEvidenceChain({
      state: responseReadyState(),
      checkedAt,
      plan: virtualMutationPlan(),
      pacingEvidence,
      evidence: evidence(),
      submitEvidenceRecord,
    });
    const state = {
      ...responseReadyState(),
      responseAttemptState: "ready_for_submit" as const,
      responseSafetyLedger: {
        ...responseReadyState().responseSafetyLedger,
        responseGateRecords: [chain.responseGateRecord],
      },
    };
    const event = runtimeEvent(state, RUNTIME_EVENT_TYPES.responseLedgerCommitted, {
      record: sentRecord(chain.responseGateRecord.responseGateRecordId, submitEvidenceRecord.submitEvidenceRecordId),
    });

    const reduced = reduceRuntime(state, event);

    expect(reduced.responseLedger.records[0]).toMatchObject({
      outcome: "sent_confirmed",
      reasonCode: "sent_clean",
      countsTowardRolling24h: true,
      conservativeAmbiguityCount: false,
      submitEvidenceRecordId: submitEvidenceRecord.submitEvidenceRecordId,
    });
  });

  it("uses preserved hh vacancy observation in runtime response preflight without gating on localized text", async () => {
    const state = {
      ...responseReadyState(),
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_response_evidence",
        sessionId: "session_response_evidence",
        mode: "collect_plus_process_plus_respond" as const,
        sessionPlan: {
          planId: "plan_response_evidence",
          name: "Response evidence",
          launchKind: "current_context" as const,
          sources: [],
          createdAt: checkedAt,
          updatedAt: checkedAt,
          validationSummary: {},
          sourceStats: {},
        },
        candidateProfile: undefined,
        duplicateResponsePolicy: "one_representative_per_duplicate_group" as const,
        routeResponsePolicy: "respond_good_only" as const,
        resumePolicySnapshot: null,
        createdAt: checkedAt,
        sourceOfTruthEventSeq: 1,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      plannedActions: [{
        actionId: "planned_response_evidence",
        type: "planned_hh_response_action" as const,
        vacancyId: "hh:response-evidence",
        coverLetterText: "Accepted final cover letter",
        submitAllowed: false as const,
        createdAt: checkedAt,
      }],
      responseAttemptState: "needs_preflight" as const,
      currentVacancyObservation: {
        observationName: "ordinary_response_path_present" as const,
        vacancy: responseReadyState().currentVacancy,
        responseAvailable: true,
        ordinaryResponsePath: { ...hhOrdinaryResponsePath("hh:response-evidence"), textMatches: false },
        hasNativeTest: false,
        pageSurface: "ordinary_vacancy" as const,
        responseState: "ordinary_response_path_present" as const,
        queueAdmission: "ai_route_eligible" as const,
        terminalReason: null,
        diagnostics: [],
      },
    };

    const event = await executeEffect(state, { type: "CHECK_RESPONSE_SAFETY" }, { hh: {} as never, ai: {} as never });
    const gate = event.payload.gate as ReturnType<typeof buildResponseSafetyEvidenceChain>["responseGateRecord"];
    const preflight = gate.responsePreflightGateRecord;

    expect(preflight?.reasonCodes).not.toContain("fresh_hh_vacancy_observation_missing");
    expect(preflight?.reasonCodes).not.toContain("response_path_missing");
    expect(preflight?.reasonCodes).not.toContain("ordinary_response_path_not_verified");
    expect(preflight?.evidenceRefs).toContain("hh_vacancy:hh:response-evidence:2026-01-01T00:00:00.000Z");
  });

  it("preserves response surface and native-test evidence from the hh read before preflight", async () => {
    const state = {
      ...responseReadyState(),
      sessionSnapshot: {
        sessionSnapshotId: "snapshot_response_evidence",
        sessionId: "session_response_evidence",
        mode: "collect_plus_process_plus_respond" as const,
        sessionPlan: {
          planId: "plan_response_evidence",
          name: "Response evidence",
          launchKind: "current_context" as const,
          sources: [],
          createdAt: checkedAt,
          updatedAt: checkedAt,
          validationSummary: {},
          sourceStats: {},
        },
        candidateProfile: undefined,
        duplicateResponsePolicy: "one_representative_per_duplicate_group" as const,
        routeResponsePolicy: "respond_good_only" as const,
        resumePolicySnapshot: null,
        createdAt: checkedAt,
        sourceOfTruthEventSeq: 1,
        aiDataTransferConsentAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
      plannedActions: [{
        actionId: "planned_response_evidence",
        type: "planned_hh_response_action" as const,
        vacancyId: "hh:response-evidence",
        coverLetterText: "Accepted final cover letter",
        submitAllowed: false as const,
        createdAt: checkedAt,
      }],
      responseAttemptState: "needs_preflight" as const,
      currentNativeTest: {
        vacancyId: "hh:response-evidence",
        responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=hh:response-evidence",
        status: "absent" as const,
        attemptCount: 0,
        observation: {
          responseFormSnapshotId: "form_snapshot_response_evidence",
          formIdentity: "RESPONSE_MODAL_FORM_ID",
          testRequired: false,
          instructions: [],
          questions: [],
          hiddenMetadata: [],
          support: "absent" as const,
          submitAttempted: false as const,
          responseSurfaceObservation: {
            phase: "required_letter_pre_submit" as const,
            vacancyId: "hh:response-evidence",
            observedAt: checkedAt,
            scopeKind: "pre_submit_form" as const,
            responseFormSnapshotRef: "form_snapshot_response_evidence",
            coverLetterField: { present: true, selector: "textarea", enabled: true, scoped: true, isFinalSubmitTarget: false },
            addCoverLetterControl: { present: false, selector: null, enabled: false, scoped: false, isFinalSubmitTarget: false },
            finalSubmitControl: { present: true, selector: "button.submit", enabled: true, scoped: true, isFinalSubmitTarget: true },
            followupSubmitControl: { present: false, selector: null, enabled: false, scoped: false, isFinalSubmitTarget: false },
            resumeSelectorOpen: false,
            usableResumeOptionCount: 1,
            resumeOptions: [],
            nativeTestPresent: false,
            directConfirmationPresent: false,
            explicitErrorPresent: false,
            standardWarningPresent: false,
            readOnly: true as const,
            diagnostics: [],
            evidenceRefs: ["response:required", "response:preSubmit"],
          },
          diagnostics: [],
          evidenceRefs: ["response_form:RESPONSE_MODAL_FORM_ID", "response:required", "response:preSubmit"],
        },
      },
    };

    const event = await executeEffect(state, { type: "CHECK_RESPONSE_SAFETY" }, { hh: {} as never, ai: {} as never });
    const gate = event.payload.gate as ReturnType<typeof buildResponseSafetyEvidenceChain>["responseGateRecord"];

    expect(gate.responseSurfaceGateRecord).toMatchObject({
      responseSurfacePhase: "pre_submit_modal",
      classification: "required_cover_letter",
      passed: true,
    });
    expect(gate.nativeTestGateRecord).toMatchObject({
      symbolTableCompleteness: "not_applicable",
      parserOutcome: "not_applicable",
      passed: true,
    });
    expect(gate.submitControlGateRecord).toMatchObject({
      visible: true,
      enabled: true,
      finalTarget: true,
      currentVacancyBinding: true,
      passed: true,
    });
  });
});

function sentRecord(responseGateRecordId: string, submitEvidenceRecordId?: string) {
  return {
    responseLedgerRecordId: `response_ledger_sent_${submitEvidenceRecordId ?? "unsafe"}`,
    sessionId: "session_response_evidence",
    vacancyId: "hh:response-evidence",
    outcome: "sent_confirmed" as const,
    submittedAt: checkedAt,
    recordedAt: checkedAt,
    countsTowardRolling24h: true,
    conservativeAmbiguityCount: false,
    evidenceRefs: ["adapter:sent_confirmed"],
    reasonCode: "sent_clean",
    responseGateRecordId,
    submitEvidenceRecordId,
  };
}

function runtimeEvent(state: ReturnType<typeof responseReadyState>, type: string, payload: Record<string, unknown>): RuntimeEventRecord {
  return {
    eventId: `${type}_test`,
    eventSeq: 1,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type,
    occurredAt: checkedAt,
    payload,
  };
}
