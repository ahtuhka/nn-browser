import { describe, expect, it, vi } from "vitest";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { decideSubmitAuthorization } from "../response-safety/decideSubmitAuthorization";
import { isCapabilityEnabled, setCapabilityFlag } from "../capability/capabilityFlags";
import type { VirtualMutationPlan } from "../response-safety/VirtualMutationPlan";
import { executeEffect } from "../workflow/executeEffect";
import { reduceRuntime } from "../workflow/reducer";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import type { SessionSnapshot } from "../../domain/session/SessionSnapshot";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { startOrResume } from "../commands/startOrResume";
import { buildResponsePreflightGateRecord } from "../response-safety/buildResponsePreflightGateRecord";
import { buildHhPacingEvidence, buildHhResponseSubmissionHistory } from "../hh-response-pacing";
import { testFitContract } from "./fitContractTestFixture";

function fullResponseReleaseReadyState(sessionId: string, createdAt: string) {
  const initial = createInitialRuntimeState(sessionId, createdAt);
  const aiReadyFlags = setCapabilityFlag(initial.releaseCapabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", createdAt, ["acceptance:ai_processing"]);
  return {
    ...initial,
    releaseCapabilityFlags: setCapabilityFlag(aiReadyFlags, "cap.response_submit.enabled", true, "ready_for_full_response", createdAt, ["acceptance:response_submit"]),
  };
}

describe("Response Safety", () => {
  it("denies submit without mode, capability and virtual mutation plan", () => {
    const state = createInitialRuntimeState("session_safety_1", "2026-01-01T00:00:00.000Z");
    const gate = decideSubmitAuthorization(state, "2026-01-01T00:00:00.000Z");
    expect(gate.allowed).toBe(false);
    expect(gate.finalReasonCode).toBe("mode_not_collect_plus_process_plus_respond");
  });

  it("requires HH gate evidence and pacing after capability and plan are present", () => {
    const state = {
      ...createInitialRuntimeState("session_safety_2", "2026-01-01T00:00:00.000Z"),
      mode: "collect_plus_process_plus_respond" as const,
      externalAiConsentAccepted: true,
      stage1: { route: "ROUTE_GOOD" as const },
      coverLetterText: "Hello",
      currentVacancy: {
        vacancyId: "hh:1",
        sourceId: "src:1",
        url: "https://hh.ru/vacancy/1",
        title: "Role",
        descriptionText: "Description",
        observedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    const enabledState = {
      ...state,
      capabilityFlags: setCapabilityFlag(state.capabilityFlags, "cap.response_submit.enabled", true, "ready_for_full_response", "2026-01-01T00:00:00.000Z", ["evidence:submit"]),
    };
    const gateWithoutPlan = decideSubmitAuthorization(enabledState, "2026-01-01T00:00:00.000Z");
    expect(gateWithoutPlan.allowed).toBe(false);
    expect(gateWithoutPlan.finalReasonCode).toBe("virtual_mutation_plan_missing");

    const plan: VirtualMutationPlan = {
      virtualMutationPlanId: "plan_1",
      sessionId: enabledState.sessionId,
      vacancyId: "hh:1",
      intendedMutation: "hh.submit_response_attempt",
      supportingEvidenceRefs: ["evidence:fresh-preflight"],
      requiredCapabilities: ["cap.response_submit.enabled"],
      postClickEvidenceExpectations: ["hh-confirmation-observed"],
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const gateWithPlan = decideSubmitAuthorization(enabledState, "2026-01-01T00:00:00.000Z", plan);
    expect(gateWithPlan.allowed).toBe(false);
    expect(gateWithPlan.finalReasonCode).toBe("response_pacing_evidence_missing");
  });

  it("makes accepted full-response starts submit-capable for the immediate response preflight", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const sessionId = "session_safety_full_start";
    const started = startOrResume(fullResponseReleaseReadyState(sessionId, createdAt), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_full_response_start",
      sessionId,
      issuedAt: createdAt,
      payload: {
        mode: "collect_plus_process_plus_respond",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: fullResponseSnapshot(sessionId, createdAt),
      },
    });
    const state = {
      ...started,
      sessionState: "processing" as const,
      stage1: { route: "ROUTE_GOOD" as const },
      coverLetterText: "Hello",
      currentVacancy: {
        vacancyId: "hh:full-start",
        sourceId: "src:full-start",
        url: "https://hh.ru/vacancy/full-start",
        title: "Role",
        descriptionText: "Description",
        observedAt: createdAt,
      },
    };
    const plan: VirtualMutationPlan = {
      virtualMutationPlanId: "plan_full_start",
      sessionId,
      vacancyId: "hh:full-start",
      intendedMutation: "hh.submit_response_attempt",
      supportingEvidenceRefs: ["evidence:fresh-preflight"],
      requiredCapabilities: ["cap.response_submit.enabled"],
      postClickEvidenceExpectations: ["hh-confirmation-observed"],
      createdAt,
    };
    const pacingEvidence = buildHhPacingEvidence({
      history: buildHhResponseSubmissionHistory(state),
      sessionId,
      checkedAt: createdAt,
    });

    const gate = buildResponsePreflightGateRecord({ state, checkedAt: createdAt, plan, pacingEvidence });

    expect(gate.reasonCodes).not.toContain("cap_response_submit_not_enabled");
    expect(gate.capabilityFlagState).toBe("enabled");
    expect(gate.evidenceRefs).toContain("cap.response_submit.enabled");
  });

  it("does not restore response submit from start facts when the persisted capability flag is stale", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const sessionId = "session_safety_stale_response_flag";
    const started = startOrResume(fullResponseReleaseReadyState(sessionId, createdAt), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_full_response_stale_response_flag",
      sessionId,
      issuedAt: createdAt,
      payload: {
        mode: "collect_plus_process_plus_respond",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: fullResponseSnapshot(sessionId, createdAt),
      },
    });
    const state = {
      ...started,
      sessionState: "processing" as const,
      capabilityFlags: setCapabilityFlag(started.capabilityFlags, "cap.response_submit.enabled", false, "not_ready", createdAt),
      stage1: { route: "ROUTE_GOOD" as const },
      coverLetterText: "Hello",
      currentVacancy: {
        vacancyId: "hh:stale-flag",
        sourceId: "src:stale-flag",
        url: "https://hh.ru/vacancy/stale-flag",
        title: "Role",
        descriptionText: "Description",
        observedAt: createdAt,
      },
    };
    const plan: VirtualMutationPlan = {
      virtualMutationPlanId: "plan_stale_flag",
      sessionId,
      vacancyId: "hh:stale-flag",
      intendedMutation: "hh.submit_response_attempt",
      supportingEvidenceRefs: ["evidence:fresh-preflight"],
      requiredCapabilities: ["cap.response_submit.enabled"],
      postClickEvidenceExpectations: ["hh-confirmation-observed"],
      createdAt,
    };
    const pacingEvidence = buildHhPacingEvidence({
      history: buildHhResponseSubmissionHistory(state),
      sessionId,
      checkedAt: createdAt,
    });

    const gate = buildResponsePreflightGateRecord({ state, checkedAt: createdAt, plan, pacingEvidence });

    expect(gate.reasonCodes).toContain("cap_response_submit_not_enabled");
    expect(gate.capabilityFlagState).toBe("disabled");
    expect(gate.evidenceRefs).not.toEqual(expect.arrayContaining([
      "runtime_start_full_response_mode_selected",
      "runtime_start_ai_consent_accepted",
      "runtime_start_candidate_profile_context_accepted",
      "runtime_start_final_preview_accepted",
    ]));
  });

  it("does not restore response submit from the accepted start event when the session snapshot is missing", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const sessionId = "session_safety_start_event_response_facts";
    const started = startOrResume(fullResponseReleaseReadyState(sessionId, createdAt), {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_full_response_start_event_facts",
      sessionId,
      issuedAt: createdAt,
      payload: {
        mode: "collect_plus_process_plus_respond",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
      },
    });
    const state = {
      ...started,
      sessionState: "processing" as const,
      sessionSnapshot: undefined,
      capabilityFlags: setCapabilityFlag(started.capabilityFlags, "cap.response_submit.enabled", false, "not_ready", createdAt),
      stage1: { route: "ROUTE_GOOD" as const },
      coverLetterText: "Hello",
      currentVacancy: {
        vacancyId: "hh:start-event-facts",
        sourceId: "src:start-event-facts",
        url: "https://hh.ru/vacancy/start-event-facts",
        title: "Role",
        descriptionText: "Description",
        observedAt: createdAt,
      },
    };
    const plan: VirtualMutationPlan = {
      virtualMutationPlanId: "plan_start_event_facts",
      sessionId,
      vacancyId: "hh:start-event-facts",
      intendedMutation: "hh.submit_response_attempt",
      supportingEvidenceRefs: ["evidence:fresh-preflight"],
      requiredCapabilities: ["cap.response_submit.enabled"],
      postClickEvidenceExpectations: ["hh-confirmation-observed"],
      createdAt,
    };
    const pacingEvidence = buildHhPacingEvidence({
      history: buildHhResponseSubmissionHistory(state),
      sessionId,
      checkedAt: createdAt,
    });

    const gate = buildResponsePreflightGateRecord({ state, checkedAt: createdAt, plan, pacingEvidence });

    expect(gate.reasonCodes).toContain("cap_response_submit_not_enabled");
    expect(gate.capabilityFlagState).toBe("disabled");
    expect(gate.evidenceRefs).not.toEqual(expect.arrayContaining([
      "runtime_start_full_response_mode_selected",
      "runtime_start_ai_consent_accepted",
      "runtime_start_candidate_profile_context_accepted",
      "runtime_start_final_preview_accepted",
    ]));
  });

  it("keeps snapshot start facts as prerequisites but not as response submit capability", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const sessionId = "session_safety_snapshot_facts";
    const base = createInitialRuntimeState(sessionId, createdAt);
    const state = {
      ...base,
      mode: "collect_plus_process_plus_respond" as const,
      sessionState: "processing" as const,
      externalAiConsentAccepted: false,
      candidateProfileContextAccepted: false,
      sessionSnapshot: fullResponseSnapshot(sessionId, createdAt),
      capabilityFlags: setCapabilityFlag(base.capabilityFlags, "cap.response_submit.enabled", false, "not_ready", createdAt),
      stage1: { route: "ROUTE_MEH" as const },
      routeResponsePolicy: "respond_good_and_meh" as const,
      coverLetterText: "Hello",
      currentVacancy: {
        vacancyId: "hh:snapshot-facts",
        sourceId: "src:snapshot-facts",
        url: "https://hh.ru/vacancy/snapshot-facts",
        title: "Role",
        descriptionText: "Description",
        observedAt: createdAt,
      },
    };
    const plan: VirtualMutationPlan = {
      virtualMutationPlanId: "plan_snapshot_facts",
      sessionId,
      vacancyId: "hh:snapshot-facts",
      intendedMutation: "hh.submit_response_attempt",
      supportingEvidenceRefs: ["evidence:fresh-preflight"],
      requiredCapabilities: ["cap.response_submit.enabled"],
      postClickEvidenceExpectations: ["hh-confirmation-observed"],
      createdAt,
    };
    const pacingEvidence = buildHhPacingEvidence({
      history: buildHhResponseSubmissionHistory(state),
      sessionId,
      checkedAt: createdAt,
    });

    const gate = buildResponsePreflightGateRecord({ state, checkedAt: createdAt, plan, pacingEvidence });

    expect(gate.passed).toBe(false);
    expect(gate.reasonCodes).toContain("cap_response_submit_not_enabled");
    expect(gate.reasonCodes).not.toContain("external_ai_consent_missing");
    expect(gate.reasonCodes).not.toContain("final_selected_settings_preview_missing");
    expect(gate.capabilityFlagState).toBe("disabled");
    expect(gate.consent).toBe("accepted");

    const authorization = decideSubmitAuthorization(state, createdAt, plan, pacingEvidence, { responsePreflightGateRecord: gate }, "response_flow_preflight");
    expect(authorization.allowed).toBe(false);
    expect(authorization.finalReasonCode).toBe("cap_response_submit_not_enabled");
  });

  it("does not derive missing response-submit authority from user-approved start facts", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const sessionId = "session_safety_migrated_flags";
    const initial = createInitialRuntimeState(sessionId, createdAt);
    const stalePersistedState = {
      ...initial,
      releaseCapabilityFlags: setCapabilityFlag(
        initial.releaseCapabilityFlags.filter((flag) => flag.name !== "cap.response_submit.enabled"),
        "cap.ai_processing.enabled",
        true,
        "ready_for_ai_processing",
        createdAt,
        ["acceptance:ai_processing"],
      ),
      capabilityFlags: initial.capabilityFlags.filter((flag) => flag.name !== "cap.response_submit.enabled"),
    };

    const started = startOrResume(stalePersistedState, {
      commandId: "start_or_resume",
      commandInstanceId: "cmd_full_response_migrated_flags",
      sessionId,
      issuedAt: createdAt,
      payload: {
        mode: "collect_plus_process_plus_respond",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: fullResponseSnapshot(sessionId, createdAt),
      },
    });

    expect(started.sessionState).toBe("collecting");
    expect(isCapabilityEnabled(started.capabilityFlags, "cap.response_submit.enabled")).toBe(false);
    expect(started.events.at(-1)?.type).toBe(RUNTIME_EVENT_TYPES.sessionStarted);
  });

  it("parks the session when the response schedule is closed", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const state = scheduleClosedResponseState("session_safety_schedule", createdAt);

    const event = await executeEffect(state, { type: "CHECK_RESPONSE_SAFETY" }, { hh: {} as never, ai: {} as never });
    expect(event.type).toBe(RUNTIME_EVENT_TYPES.sessionParked);
    expect(event.payload.record).toMatchObject({
      kind: "scheduled_wait",
      parkedSessionState: "scheduled_wait",
      wakeReasonId: WAKE_REASON_ID_MAP.scheduleWindowOpen,
    });
    expect(event.payload.gate).toMatchObject({ finalReasonCode: "schedule_wait", allowed: false });
    expect(event.payload.responseOutcomeLedgerRecord).toMatchObject({ terminalOutcome: "blocked_by_safety" });

    const reduced = reduceRuntime(state, event);
    expect(reduced.sessionState).toBe("scheduled_wait");
    expect(reduced.parkingResumeLedger.records).toHaveLength(1);
    expect(reduced.responseSafetyLedger.responseGateRecords).toHaveLength(1);
    expect(reduced.responseSafetyLedger.responseOutcomeLedgerRecords).toHaveLength(1);
  });

  it("parks before reading native tests when the response schedule is closed", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const state = scheduleClosedResponseState("session_safety_native_schedule", createdAt);
    const readNativeTest = vi.fn();

    const event = await executeEffect(state, { type: "HH_READ_NATIVE_TEST" }, { hh: { readNativeTest } as never, ai: {} as never });

    expect(readNativeTest).not.toHaveBeenCalled();
    expect(event.type).toBe(RUNTIME_EVENT_TYPES.sessionParked);
    expect(event.payload.record).toMatchObject({
      kind: "scheduled_wait",
      parkedSessionState: "scheduled_wait",
      wakeReasonId: WAKE_REASON_ID_MAP.scheduleWindowOpen,
    });
    expect(event.payload.gate).toMatchObject({ finalReasonCode: "schedule_wait", allowed: false });
  });

  it("parks before filling native-test answers when the response schedule is closed", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const state = {
      ...scheduleClosedResponseState("session_safety_native_fill_schedule", createdAt),
      currentNativeTest: {
        vacancyId: "hh:scheduled",
        responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=scheduled",
        status: "answer_accepted" as const,
        attemptCount: 1,
        answerPlan: {
          acceptedAnswerSetId: "answer_set_scheduled",
          answers: [],
          answeredQuestionKeys: [],
          optionalSkippedQuestionKeys: [],
        },
      },
    };
    const fillNativeTestAnswers = vi.fn();

    const event = await executeEffect(state, { type: "HH_FILL_NATIVE_TEST_ANSWERS" }, { hh: { fillNativeTestAnswers } as never, ai: {} as never });

    expect(fillNativeTestAnswers).not.toHaveBeenCalled();
    expect(event.type).toBe(RUNTIME_EVENT_TYPES.sessionParked);
    expect(event.payload.record).toMatchObject({
      kind: "scheduled_wait",
      parkedSessionState: "scheduled_wait",
      wakeReasonId: WAKE_REASON_ID_MAP.scheduleWindowOpen,
    });
    expect(event.payload.gate).toMatchObject({ finalReasonCode: "schedule_wait", allowed: false });
  });
});

function scheduleClosedResponseState(sessionId: string, createdAt: string) {
  const base = createInitialRuntimeState(sessionId, createdAt);
  return {
    ...base,
    mode: "collect_plus_process_plus_respond" as const,
    sessionState: "processing" as const,
    externalAiConsentAccepted: true,
    sessionSnapshot: scheduleClosedSnapshot(base.sessionId, createdAt),
    stage1: { route: "ROUTE_GOOD" as const },
    coverLetterText: "Hello",
    currentVacancy: {
      vacancyId: "hh:scheduled",
      sourceId: "src:scheduled",
      url: "https://hh.ru/vacancy/scheduled",
      title: "Role",
      descriptionText: "Description",
      observedAt: createdAt,
    },
    plannedActions: [{
      actionId: "planned_hh_response_schedule",
      type: "planned_hh_response_action" as const,
      vacancyId: "hh:scheduled",
      coverLetterText: "Hello",
      createdAt,
      submitAllowed: false as const,
    }],
    responseAttemptState: "needs_preflight" as const,
    capabilityFlags: setCapabilityFlag(base.capabilityFlags, "cap.response_submit.enabled", true, "ready_for_full_response", createdAt, ["evidence:submit"]),
  };
}

function scheduleClosedSnapshot(sessionId: string, createdAt: string): SessionSnapshot {
  const start = timePlusHours(new Date(), 1);
  const end = timePlusHours(new Date(), 2);
  return {
    sessionSnapshotId: "snapshot_schedule_closed",
    sessionId,
    mode: "collect_plus_process_plus_respond",
    sessionPlan: {
      planId: "plan_schedule_closed",
      name: "Schedule closed",
      createdAt,
      updatedAt: createdAt,
      launchKind: "planned_sources",
      sources: [],
      validationSummary: {},
      sourceStats: {},
    },
    schedulePolicy: {
      schedulePolicyId: "schedule_closed",
      windowStartLocalTime: start,
      windowEndLocalTime: end,
      timezone: "UTC",
    },
    createdAt,
    sourceOfTruthEventSeq: 1,
    aiDataTransferConsentAccepted: true,
    finalSelectedSettingsPreviewAccepted: true,
  };
}

function fullResponseSnapshot(sessionId: string, createdAt: string): SessionSnapshot {
  return {
    sessionSnapshotId: "snapshot_full_response",
    sessionId,
    mode: "collect_plus_process_plus_respond",
    sessionPlan: {
      planId: "plan_full_response",
      name: "Full response",
      createdAt,
      updatedAt: createdAt,
      launchKind: "planned_sources",
      sources: [],
      validationSummary: {},
      sourceStats: {},
    },
    candidateProfile: {
      candidateProfileId: "candidate_full_response",
      searchStrategy: "Strategy",
      marketOffer: "Offer",
      desiredPrice: "Price",
      stopFactors: "Stops",
      contacts: "Contacts",
      coverLetterStylePreferences: null,
      updatedAt: createdAt,
    },
    fitContract: testFitContract(),
    createdAt,
    sourceOfTruthEventSeq: 1,
    aiDataTransferConsentAccepted: true,
    finalSelectedSettingsPreviewAccepted: true,
  };
}

function timePlusHours(now: Date, hours: number): string {
  const next = new Date(now.getTime() + hours * 60 * 60_000);
  return `${String(next.getUTCHours()).padStart(2, "0")}:${String(next.getUTCMinutes()).padStart(2, "0")}`;
}
