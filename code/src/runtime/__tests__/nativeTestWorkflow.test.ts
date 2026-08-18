import { describe, expect, it } from "vitest";
import type { HhPort } from "../ports/HhPort";
import type { AiProviderPort } from "../ports/AiProviderPort";
import type { RuntimeState } from "../state/RuntimeState";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { planNextEffect } from "../workflow/planner";
import { executeEffect } from "../workflow/executeEffect";
import { reduceRuntime } from "../workflow/reducer";
import { buildJournalProjection } from "../journal/buildJournalProjection";
import { hhOrdinaryResponsePath } from "../../testing/providerDomTestFixtures";
import { setCapabilityFlag } from "../capability/capabilityFlags";

describe("native hh test workflow", () => {
  it("does not report a test as absent before the response form has been opened", () => {
    const state = createInitialRuntimeState("session_native_deferred_journal", "2026-01-01T00:00:00.000Z");
    const deferred = runtimeEvent(state, 1, "NATIVE_TEST_READ", {
      vacancyId: "134220664",
      policyMode: "answer_supported_tests",
      observation: { support: "absent", responseFormSnapshotId: null, questions: [], responseSurfaceObservation: { phase: "unknown" } },
      nativeTest: { vacancyId: "134220664", status: "absent" },
    });

    const journal = buildJournalProjection({ ...state, events: [deferred] });

    expect(journal[0]?.message).toContain("наличие теста проверим перед отправкой");
    expect(journal[0]?.message).not.toContain("тест работодателя не найден");
  });

  it("manualizes an advertised native test without opening a potentially mutating response URL", async () => {
    let state = responseReadyState();
    const calls: string[] = [];
    const ports = nativeTestPorts(calls);

    let effect = planNextEffect(state);
    expect(effect?.type).toBe("HH_READ_NATIVE_TEST");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));

    expect(calls).toEqual([]);
    expect(state.currentNativeTest).toMatchObject({
      status: "manual_required",
      manualReasonCode: "native_test_response_navigation_not_authorized",
    });
    effect = planNextEffect(state);
    expect(effect?.type).toBe("COMMIT_NATIVE_TEST_MANUAL_RESPONSE");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));
    expect(state.responseLedger.records[0]).toMatchObject({
      vacancyId: "134220664",
      outcome: "manual_response",
      reasonCode: "native_test_response_navigation_not_authorized",
    });
  });

  it("continues to the guarded submit boundary when the response surface has no native test", async () => {
    let state = withoutAdvertisedNativeTest(responseReadyState());
    const calls: string[] = [];
    const ports = noNativeTestPorts(calls);

    let effect = planNextEffect(state);
    expect(effect?.type).toBe("HH_READ_NATIVE_TEST");
    const nativeTestEvent = await executeEffect(state, effect!, ports);
    state = reduceRuntime(state, nativeTestEvent);

    const nativeTestJournal = buildJournalProjection({ ...state, events: [...state.events, nativeTestEvent] }).find((record) => record.kind === "NATIVE_TEST_READ");
    expect(nativeTestJournal?.message).toContain("тест работодателя не найден");
    expect(nativeTestJournal?.message).not.toContain("тест работодателя найден");

    effect = planNextEffect(state);
    expect(effect?.type).toBe("CHECK_RESPONSE_SAFETY");
    const safetyEvent = await executeEffect(state, effect!, ports);
    expect(safetyEvent.payload.gate).toMatchObject({ allowed: true, gateScope: "response_flow_preflight" });
    state = reduceRuntime(state, safetyEvent);

    effect = planNextEffect(state);
    expect(effect?.type).toBe("HH_EXECUTE_RESPONSE_FLOW");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));

    expect(calls).toEqual(["hh.read_native_test", "hh.execute_response_flow"]);
    expect(state.currentNativeTest).toMatchObject({ status: "absent" });
    expect(state.responseLedger.records[0]).toMatchObject({
      vacancyId: "134220664",
      outcome: "sent_confirmed",
      reasonCode: "sent_clean",
    });
  });

  it("returns a test revealed only after authorized response navigation to the answering loop", async () => {
    let state = withoutAdvertisedNativeTest(responseReadyState());
    const calls: string[] = [];
    const ports = noNativeTestPorts(calls);
    ports.hh.executeResponseFlow = async (command) => {
      calls.push(command.commandId);
      const nativeTestObservation = {
        responseFormSnapshotId: "snapshot_late_native_form",
        formIdentity: "RESPONSE_MODAL_FORM_ID",
        testRequired: true,
        instructions: [],
        questions: [{
          questionKey: "Q1",
          questionText: "Есть ли опыт лидогенерации?",
          fieldId: "task_1",
          fieldType: "radio" as const,
          required: true,
          options: [
            { optionId: "yes", optionKey: "A", label: "Да", requiresLinkedText: false, linkedFieldId: null },
            { optionId: "no", optionKey: "B", label: "Нет", requiresLinkedText: false, linkedFieldId: null },
          ],
        }],
        hiddenMetadata: [{ name: "testRequired", value: "true" }],
        support: "supported" as const,
        submitAttempted: false as const,
        responseSurfaceObservation: responseSurfaceObservation("required_letter_pre_submit"),
        diagnostics: [],
        evidenceRefs: ["native_test:Q1:task_1"],
      };
      return {
        kind: "success" as const,
        observation: {
          attemptId: command.responseAttemptId ?? command.operationId,
          vacancyId: command.vacancyId,
          canonicalUrl: command.canonicalUrl,
          responseUrl: command.responseUrl,
          attemptNumber: command.attemptNumber,
          flowOutcome: "manual_response" as const,
          reasonCode: "native_test_discovered_after_authorization",
          responseSurfacePhase: "required_letter_pre_submit" as const,
          letterInserted: false,
          followupLetterAttached: false,
          nativeTestObservation,
          clickStatus: "not_attempted" as const,
          diagnostics: [],
          evidenceRefs: nativeTestObservation.evidenceRefs,
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" as const },
      };
    };

    let effect = planNextEffect(state);
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));
    effect = planNextEffect(state);
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));
    effect = planNextEffect(state);
    expect(effect?.type).toBe("HH_EXECUTE_RESPONSE_FLOW");

    const discovered = await executeEffect(state, effect!, ports);
    expect(discovered.type).toBe("NATIVE_TEST_READ");
    state = reduceRuntime(state, discovered);

    expect(state.currentNativeTest).toMatchObject({ status: "observed", observation: { support: "supported" } });
    expect(state.responseLedger.records).toHaveLength(0);
    expect(planNextEffect(state)?.type).toBe("DEEPSEEK_NATIVE_TEST_ANSWER");
  });

  it("manualizes supported native tests when native-test automation capability is disabled", async () => {
    let state = withoutAdvertisedNativeTest(responseReadyState({ nativeTestCapabilityEnabled: false }));
    const calls: string[] = [];
    const ports = nativeTestPorts(calls);

    let effect = planNextEffect(state);
    expect(effect?.type).toBe("HH_READ_NATIVE_TEST");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));

    expect(state.currentNativeTest).toMatchObject({ status: "manual_required", manualReasonCode: "native_test_disabled" });
    effect = planNextEffect(state);
    expect(effect?.type).toBe("COMMIT_NATIVE_TEST_MANUAL_RESPONSE");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));

    expect(calls).toEqual(["hh.read_native_test"]);
    expect(state.responseLedger.records[0]).toMatchObject({
      vacancyId: "134220664",
      outcome: "manual_response",
      reasonCode: "native_test_disabled",
    });
  });

  it("blocks native-test DeepSeek answering when AI processing capability is disabled", async () => {
    let state = withoutAdvertisedNativeTest(responseReadyState({ aiProcessingCapabilityEnabled: false }));
    const calls: string[] = [];
    const ports = nativeTestPorts(calls);

    let effect = planNextEffect(state);
    expect(effect?.type).toBe("HH_READ_NATIVE_TEST");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));

    effect = planNextEffect(state);
    expect(effect?.type).toBe("DEEPSEEK_NATIVE_TEST_ANSWER");
    const blocked = await executeEffect(state, effect!, ports);

    expect(blocked.type).toBe("RUNTIME_BLOCKED");
    expect(blocked.payload).toMatchObject({ reason: "cap_ai_processing_not_enabled" });
    expect(calls).toEqual(["hh.read_native_test"]);
  });

  it("does not send an explicitly unaided native HH assessment to DeepSeek", async () => {
    let state = withoutAdvertisedNativeTest(responseReadyState());
    const calls: string[] = [];
    const ports = nativeTestPorts(calls);
    const readNativeTest = ports.hh.readNativeTest!;
    ports.hh.readNativeTest = async (command) => {
      const result = await readNativeTest(command);
      if (result.kind !== "success") return result;
      return { ...result, observation: { ...result.observation, instructions: ["Complete this test independently; no AI."], questions: result.observation.questions } };
    };

    let effect = planNextEffect(state);
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));
    effect = planNextEffect(state);
    expect(effect?.type).toBe("DEEPSEEK_NATIVE_TEST_ANSWER");
    state = reduceRuntime(state, await executeEffect(state, effect!, ports));

    expect(calls).toEqual(["hh.read_native_test"]);
    expect(state.currentNativeTest).toMatchObject({ status: "manual_required", manualReasonCode: "native_test_ai_assistance_prohibited" });
  });
});

function withoutAdvertisedNativeTest(state: RuntimeState): RuntimeState {
  return {
    ...state,
    currentVacancyObservation: state.currentVacancyObservation
      ? { ...state.currentVacancyObservation, hasNativeTest: false }
      : undefined,
  };
}

function coverLetterFillObservation(command: Parameters<NonNullable<HhPort["executeResponseFlow"]>>[0]) {
  const text = "I have outreach automation and lead generation experience.";
  return {
    exactMatch: true,
    actualText: text,
    target: "pre_submit" as const,
    status: "verified" as const,
    generatedFinalLetterId: `final_letter_${command.sessionId}_${command.vacancyId}`,
    submitAttempted: false as const,
    diagnostics: [],
    evidenceRefs: [`letter:${command.vacancyId}:exact_match`],
  };
}

function resumeSelectionObservation(command: Parameters<NonNullable<HhPort["executeResponseFlow"]>>[0]) {
  const resumeId = command.selectedResumeId ?? "resume-sales";
  return {
    status: "verified" as const,
    intendedResumeId: resumeId,
    actualResumeId: resumeId,
    selectionBasis: "intended" as const,
    exactSelectionVerified: true,
    visibleOptions: [{ resumeId, title: "Sales resume", selected: true, disabled: false, evidenceRefs: [`resume:${resumeId}`] }],
    submitAttempted: false as const,
    diagnostics: [],
    evidenceRefs: [`resume:${resumeId}:verified`],
  };
}

function responseReadyState(options: { nativeTestCapabilityEnabled?: boolean; aiProcessingCapabilityEnabled?: boolean } = {}): RuntimeState {
  const state = createInitialRuntimeState("session_native_workflow", "2026-01-01T00:00:00.000Z");
  const vacancy = {
    vacancyId: "134220664",
    sourceId: "source_native",
    sourceAttributionKey: "source_native",
    url: "https://hh.ru/vacancy/134220664",
    title: "Sales Manager",
    company: "HH Fixture",
  };
  const next: RuntimeState = {
    ...state,
    mode: "collect_plus_process_plus_respond",
    sessionState: "processing",
    externalAiConsentAccepted: true,
    candidateProfileContextAccepted: true,
    sourceBatch: { sourceBatchId: "source_batch_native", sources: [], createdAt: "2026-01-01T00:00:00.000Z" },
    hhSourceCollection: { status: "completed", sourceCursor: 0, sources: [], startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:00:00.000Z" },
    queueFreeze: {
      queueFreezeId: "queue_freeze_native",
      frozenAt: "2026-01-01T00:00:00.000Z",
      sourceBatchId: "source_batch_native",
      frozen: true,
      queue: [vacancy],
      excludedCandidates: [],
      sourceStats: [],
      sourceAttributionRefsByVacancyId: [],
      duplicateGroups: [],
    },
    events: [
      runtimeEvent(state, 1, "HH_SOURCE_COLLECTION_COMPLETED"),
      runtimeEvent(state, 2, "QUEUE_FREEZE_STARTED"),
      runtimeEvent(state, 3, "QUEUE_FREEZE_COMPLETED"),
      runtimeEvent(state, 4, "VACANCY_UNIT_STARTED", { vacancyId: vacancy.vacancyId }),
      runtimeEvent(state, 5, "VACANCY_OBSERVATION_READY", { vacancy: { vacancyId: vacancy.vacancyId } }),
      runtimeEvent(state, 6, "AI_STAGE1_ACCEPTED", { vacancyId: vacancy.vacancyId }),
      runtimeEvent(state, 7, "AI_STAGE2_ACCEPTED", { vacancyId: vacancy.vacancyId }),
      runtimeEvent(state, 8, "AI_STAGE3_ACCEPTED", { vacancyId: vacancy.vacancyId }),
      runtimeEvent(state, 9, "PLANNED_HH_RESPONSE_ACTION_CREATED", { action: { vacancyId: vacancy.vacancyId } }),
    ],
    sessionSnapshot: {
      sessionSnapshotId: "snapshot_native_workflow",
      sessionId: state.sessionId,
      mode: "collect_plus_process_plus_respond",
      sessionPlan: {
        planId: "plan_native_workflow",
        name: "Native test workflow",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        launchKind: "current_context",
        sources: [],
        validationSummary: {},
        sourceStats: {},
      },
      candidateProfile: {
        candidateProfileId: "candidate_native",
        searchStrategy: "Sales roles with outbound and lead generation.",
        marketOffer: "I have outreach automation and lead generation experience.",
        desiredPrice: "remote, market salary",
        stopFactors: "No office-only low-fit roles.",
        contacts: "",
        coverLetterStylePreferences: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      nativeTestAutomationPolicy: { nativeTestAutomationPolicyId: "native_policy_enabled", mode: "answer_supported_tests" },
      aiDataTransferConsentAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      sourceOfTruthEventSeq: 1,
    },
    queue: [vacancy],
    queueCursor: 0,
    activeVacancyUnit: { vacancyId: vacancy.vacancyId, queueCursor: 0, startedAt: "2026-01-01T00:00:00.000Z" },
    currentVacancy: {
      ...vacancy,
      descriptionText: "Generate leads, manage outreach, work in English.",
      observedAt: "2026-01-01T00:00:00.000Z",
    },
    currentVacancyObservation: {
      observationName: "ordinary_response_path_present",
      responseAvailable: true,
      ordinaryResponsePath: hhOrdinaryResponsePath("134220664"),
      hasNativeTest: true,
      pageSurface: "ordinary_vacancy",
      responseState: "ordinary_response_path_present",
      queueAdmission: "ai_route_eligible",
      terminalReason: null,
      diagnostics: [],
      vacancy: {
        ...vacancy,
        descriptionText: "Generate leads, manage outreach, work in English.",
        observedAt: "2026-01-01T00:00:00.000Z",
      },
    },
    stage1: { route: "ROUTE_GOOD", fitCapsule: { role: "Sales role.", match: "Candidate matches sales work.", mismatch: "No major mismatch is visible." } },
    stage2PlanningText: "Use the fixed resume and answer directly.",
    stage2SelectedResumeId: "resume-sales",
    coverLetterText: "I have outreach automation and lead generation experience.",
    plannedActions: [{
      actionId: "planned_native_response",
      type: "planned_hh_response_action",
      vacancyId: vacancy.vacancyId,
      coverLetterText: "I have outreach automation and lead generation experience.",
      createdAt: "2026-01-01T00:00:00.000Z",
      submitAllowed: false,
      selectedResumeId: "resume-sales",
    }],
    responseAttemptState: "needs_preflight",
  };
  const aiFlags = options.aiProcessingCapabilityEnabled === false
    ? next.capabilityFlags
    : setCapabilityFlag(next.capabilityFlags, "cap.ai_processing.enabled", true, "ready_for_ai_processing", "2026-01-01T00:00:00.000Z", ["test:ai_processing_enabled"]);
  const responseSubmitFlags = setCapabilityFlag(aiFlags, "cap.response_submit.enabled", true, "ready_for_full_response", "2026-01-01T00:00:00.000Z", ["test:response_submit_enabled"]);
  return {
    ...next,
    capabilityFlags: options.nativeTestCapabilityEnabled === false
      ? responseSubmitFlags
      : setCapabilityFlag(responseSubmitFlags, "cap.native_test_answering.enabled", true, "ready_for_full_response", "2026-01-01T00:00:00.000Z", ["test:native_test_enabled"]),
  };
}

function runtimeEvent(state: RuntimeState, eventSeq: number, type: string, payload: Record<string, unknown> = {}) {
  return {
    eventId: `${type}_${eventSeq}`,
    eventSeq,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    type,
    occurredAt: "2026-01-01T00:00:00.000Z",
    payload,
  };
}

function nativeTestPorts(calls: string[]): { hh: HhPort; ai: AiProviderPort } {
  const hh: HhPort = {
    async inspectCurrentContext() { throw new Error("not used"); },
    async collectSearchPage() { throw new Error("not used"); },
    async collectSearchPagination() { throw new Error("not used"); },
    async scrapeVacancy() { throw new Error("not used"); },
    async readNativeTest(command) {
      calls.push(command.commandId);
      return {
        kind: "success",
        observation: {
          responseFormSnapshotId: "snapshot_native_form",
          formIdentity: "RESPONSE_MODAL_FORM_ID",
          testRequired: true,
          instructions: [],
          questions: [{
            questionKey: "Q1",
            questionText: "Есть ли опыт лидогенерации?",
            fieldId: "task_1",
            fieldType: "radio",
            required: true,
            options: [
              { optionId: "yes", optionKey: "A", label: "Да", requiresLinkedText: false, linkedFieldId: null },
              { optionId: "no", optionKey: "B", label: "Нет", requiresLinkedText: false, linkedFieldId: null },
            ],
          }],
          hiddenMetadata: [{ name: "testRequired", value: "true" }],
          support: "supported",
          submitAttempted: false,
          responseSurfaceObservation: responseSurfaceObservation("required_letter_pre_submit"),
          diagnostics: [],
          evidenceRefs: ["native_test:Q1:task_1"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
    async fillNativeTestAnswers(command) {
      calls.push(command.commandId);
      expect(command.answers).toEqual([{ fieldId: "task_1", answerType: "single_choice", optionId: "yes" }]);
      return {
        kind: "success",
        observation: {
          status: "verified",
          responseFormSnapshotId: "snapshot_native_form",
          acceptedAnswerSetId: command.acceptedAnswerSetId,
          attemptedFields: ["task_1"],
          verifiedFields: ["task_1"],
          linkedFreeTextVerified: null,
          submitAttempted: false,
          diagnostics: [],
          evidenceRefs: ["native_test:filled:task_1"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
    async executeResponseFlow(command) {
      calls.push(command.commandId);
      expect(command.nativeTestGatePassed).toBe(true);
      expect(command.nativeTestResponseFormSnapshotId).toBe("snapshot_native_form");
      return {
        kind: "success",
        observation: {
          attemptId: command.responseAttemptId ?? command.operationId,
          vacancyId: command.vacancyId,
          canonicalUrl: command.canonicalUrl,
          responseUrl: command.responseUrl,
          attemptNumber: command.attemptNumber,
          flowOutcome: "sent_confirmed",
          reasonCode: "sent_clean",
          responseSurfacePhase: "pre_submit_modal",
          letterInserted: true,
          followupLetterAttached: false,
          resumeSelectionObservation: resumeSelectionObservation(command),
          coverLetterFillObservation: coverLetterFillObservation(command),
          clickStatus: "acknowledged",
          diagnostics: [],
          evidenceRefs: ["response_flow:sent"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
  };
  const ai: AiProviderPort = {
    async prepareFreshChat() { throw new Error("not used"); },
    async runStage(command) {
      calls.push("deepseek.native_test_answer");
      return {
        kind: "success",
        observation: {
          aiTaskId: command.aiTaskId,
          operationId: command.operationId,
          stage: command.stage,
          attemptNumber: command.attemptNumber,
          text: "NATIVE_TEST_ANSWER_START\nANSWER_START\nQUESTION: Q1\nANSWER_TYPE: single_choice\nCHOICE: A\nANSWER_END\nNATIVE_TEST_ANSWER_END",
          answerHash: "answer_native_hash",
          bindingEvidence: { promptHash: command.promptHash, assistantAnswerIndex: 1, stable: true },
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
  };
  return { hh, ai };
}

function noNativeTestPorts(calls: string[]): { hh: HhPort; ai: AiProviderPort } {
  const hh: HhPort = {
    async inspectCurrentContext() { throw new Error("not used"); },
    async collectSearchPage() { throw new Error("not used"); },
    async collectSearchPagination() { throw new Error("not used"); },
    async scrapeVacancy() { throw new Error("not used"); },
    async readNativeTest(command) {
      calls.push(command.commandId);
      return {
        kind: "success",
        observation: {
          responseFormSnapshotId: null,
          formIdentity: null,
          testRequired: false,
          instructions: [],
          questions: [],
          hiddenMetadata: [],
          support: "absent",
          submitAttempted: false,
          responseSurfaceObservation: responseSurfaceObservation("standard_relocation_warning"),
          diagnostics: [],
          evidenceRefs: ["relocation_warning:native_test_absent"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
    async executeResponseFlow(command) {
      calls.push(command.commandId);
      expect(command.nativeTestGatePassed).toBe(false);
      return {
        kind: "success",
        observation: {
          attemptId: command.responseAttemptId ?? command.operationId,
          vacancyId: command.vacancyId,
          canonicalUrl: command.canonicalUrl,
          responseUrl: command.responseUrl,
          attemptNumber: command.attemptNumber,
          flowOutcome: "sent_confirmed",
          reasonCode: "sent_clean",
          responseSurfacePhase: "pre_submit_modal",
          letterInserted: true,
          followupLetterAttached: false,
          resumeSelectionObservation: resumeSelectionObservation(command),
          coverLetterFillObservation: coverLetterFillObservation(command),
          clickStatus: "acknowledged",
          diagnostics: [],
          evidenceRefs: ["response_flow:sent"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
  };
  const ai: AiProviderPort = {
    async prepareFreshChat() { throw new Error("not used"); },
    async runStage() { throw new Error("not used"); },
  };
  return { hh, ai };
}

function responseSurfaceObservation(phase: "required_letter_pre_submit" | "standard_relocation_warning") {
  const preSubmit = phase === "required_letter_pre_submit";
  return {
    phase,
    vacancyId: "134220664",
    observedAt: "2026-01-01T00:00:00.000Z",
    scopeKind: preSubmit ? "pre_submit_form" as const : "warning" as const,
    responseFormSnapshotRef: preSubmit ? "snapshot_native_form" : null,
    coverLetterField: { present: preSubmit, selector: preSubmit ? "textarea" : null, enabled: preSubmit, scoped: preSubmit, isFinalSubmitTarget: false },
    addCoverLetterControl: { present: false, selector: null, enabled: false, scoped: false, isFinalSubmitTarget: false },
    finalSubmitControl: { present: preSubmit, selector: preSubmit ? "button.submit" : null, enabled: preSubmit, scoped: preSubmit, isFinalSubmitTarget: preSubmit },
    followupSubmitControl: { present: false, selector: null, enabled: false, scoped: false, isFinalSubmitTarget: false },
    resumeSelectorOpen: false,
    usableResumeOptionCount: preSubmit ? 1 : 0,
    resumeOptions: [],
    nativeTestPresent: preSubmit,
    directConfirmationPresent: false,
    explicitErrorPresent: false,
    standardWarningPresent: !preSubmit,
    readOnly: true as const,
    diagnostics: [],
    evidenceRefs: preSubmit ? ["response:required", "response:preSubmit"] : ["response:warning"],
  };
}
