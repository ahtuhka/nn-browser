import { describe, expect, it } from "vitest";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { ResponseGateRecord } from "../response-safety/ResponseGateRecord";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";
import { buildResultsProjection, hasResultsProjectionRows } from "../results/buildResultsProjection";
import { buildRuntimeTruthExportReadiness } from "../truth/buildRuntimeTruthReadinessSections";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { buildFinalReportExportState } from "../reports/buildFinalReportExportState";
import type { HhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import { freezeHhVacancyQueue, type RuntimeHhQueueCandidate } from "../hh-queue/freezeHhVacancyQueue";
import {
  buildImpossibleToSendResponseLedgerRecord,
  buildManualResponseLedgerRecord,
  buildSentConfirmedResponseLedgerRecord,
} from "../ledgers/ResponseLedger";

const createdAt = "2026-01-01T00:00:00.000Z";

describe("Results projection rich vacancy facts", () => {
  it("detects result availability without constructing the complete row projection", () => {
    const base = createInitialRuntimeState("session_results_presence", createdAt);
    const vacancy: VacancyRef = {
      vacancyId: "presence",
      sourceId: "source_results",
      sourceAttributionKey: "source_results:presence",
      url: "https://hh.ru/vacancy/presence",
    };
    const orphanTerminal = terminalForOutcome(base.sessionId, vacancy.vacancyId, "already_applied", "already_applied");
    const states: RuntimeState[] = [
      base,
      { ...base, hhVacancyTerminals: [orphanTerminal] },
      { ...base, queue: [vacancy], hhVacancyTerminals: [orphanTerminal] },
    ];

    expect(states.map((state) => hasResultsProjectionRows(state))).toEqual(
      states.map((state) => buildResultsProjection(state).length > 0),
    );
  });

  it("keeps queue employer identity and lets the terminal snapshot override stale queue facts", () => {
    const base = createInitialRuntimeState("session_results_employer_identity", createdAt);
    const queuedOnly: VacancyRef = {
      vacancyId: "queue-only",
      sourceId: "source_results",
      sourceAttributionKey: "source_results:queue-only",
      url: "https://hh.ru/vacancy/queue-only",
      title: "Queue only",
      company: "Queue Company",
      employerId: "queue-employer",
      employerUrl: "https://hh.ru/employer/queue-employer",
    };
    const terminalVacancy: VacancyRef = {
      vacancyId: "terminal",
      sourceId: "source_results",
      sourceAttributionKey: "source_results:terminal",
      url: "https://hh.ru/vacancy/terminal",
      title: "Stale queue title",
      company: "Stale Queue Company",
      employerId: "stale-employer",
      employerUrl: "https://hh.ru/employer/stale-employer",
    };
    const rows = buildResultsProjection({
      ...base,
      queue: [queuedOnly, terminalVacancy],
      manualAttentionQueue: {
        entries: [{
          manualAttentionEntryId: "manual_attention_queue-only",
          sessionId: base.sessionId,
          vacancyId: queuedOnly.vacancyId,
          kind: "manual_response",
          reasonCode: "response_surface_unknown",
          evidenceRefs: ["queue-only"],
          createdAt,
        }],
      },
      hhVacancyTerminals: [{
        terminalRecordId: "terminal_employer_identity",
        sessionId: base.sessionId,
        vacancyId: terminalVacancy.vacancyId,
        terminalKind: "already_applied",
        reasonCode: "already_applied",
        recordedAt: createdAt,
        evidenceRefs: ["terminal"],
        vacancySnapshot: {
          vacancyId: terminalVacancy.vacancyId,
          sourceId: terminalVacancy.sourceId,
          url: terminalVacancy.url,
          title: "Fresh terminal title",
          company: "Fresh Terminal Company",
          employerId: "fresh-employer",
          employerUrl: "https://hh.ru/employer/fresh-employer",
          descriptionText: "Fresh terminal description",
          observedAt: createdAt,
        },
      }],
    });

    expect(rows.find((row) => row.vacancy_id === "queue-only")).toMatchObject({
      employer_id: "queue-employer",
      employer_url: "https://hh.ru/employer/queue-employer",
    });
    expect(rows.find((row) => row.vacancy_id === "terminal")).toMatchObject({
      employer_name: "Fresh Terminal Company",
      employer_id: "fresh-employer",
      employer_url: "https://hh.ru/employer/fresh-employer",
    });
  });

  it("does not project untouched future queue rows as terminal not-sent results", () => {
    const base = createInitialRuntimeState("session_results_future_queue", createdAt);
    const vacancy: VacancyRef = {
      vacancyId: "future-only",
      sourceId: "source_results",
      sourceAttributionKey: "source_results:future-only",
      url: "https://hh.ru/vacancy/future-only",
      title: "Future Queue Role",
      company: "Acme",
    };

    const state = { ...base, queue: [vacancy] };

    expect(buildResultsProjection(state)).toEqual([]);
    expect(buildRuntimeTruthExportReadiness(state).resultsExportReadiness).toBe("not_ready");
  });

  it("projects terminal-only already-applied truth without inventing an NN send", () => {
    const base = createInitialRuntimeState("session_results_already_terminal", createdAt);
    const vacancy: VacancyRef = {
      vacancyId: "already-terminal",
      sourceId: "source_results",
      sourceAttributionKey: "source_results:already-terminal",
      url: "https://hh.ru/vacancy/already-terminal",
      title: "Existing application",
      company: "Acme",
    };
    const state: RuntimeState = {
      ...base,
      queue: [vacancy],
      hhVacancyTerminals: [{
        terminalRecordId: "terminal_already_terminal",
        sessionId: base.sessionId,
        vacancyId: vacancy.vacancyId,
        terminalKind: "already_applied",
        reasonCode: "already_applied_preclick",
        recordedAt: createdAt,
        evidenceRefs: ["hh:already_applied"],
      }],
    };

    expect(buildResultsProjection(state)).toEqual([
      expect.objectContaining({
        vacancy_id: vacancy.vacancyId,
        response_status: "already_applied",
        response_outcome: "already_applied",
        display_reason_code: "already_applied",
        response_timestamp: undefined,
      }),
    ]);
  });

  it("does not mark final report export ready just because the session is done", () => {
    const state = { ...createInitialRuntimeState("session_final_report_absent", createdAt), sessionState: "done" as const };

    const readiness = buildRuntimeTruthExportReadiness(state);
    const truth = buildRuntimeTruthProjection(state, createdAt);
    const reportExport = buildFinalReportExportState(truth);

    expect(readiness.finalReportExportReadiness).toBe("not_ready");
    expect(truth.reportCompanion.reportExportReadiness).toBe("not_ready");
    expect(reportExport.fullSessionHealthAnalysisAvailable).toBe(false);
    expect(reportExport.reportExportReadiness).toBe("not_ready");
  });

  it("marks final report export ready only for an accepted companion final report", () => {
    const base = createInitialRuntimeState("session_final_report_ready", createdAt);
    const state = {
      ...base,
      sessionState: "done" as const,
      companionState: {
        ...base.companionState,
        finalSessionReport: {
          companionFinalSessionReportId: "companion_final_ready",
          sessionId: "session_final_report_ready",
          status: "ready" as const,
          sessionHealthDetailed: "Accepted final session health report.",
          sessionHealthShortPreview: "Accepted report.",
          createdAt,
          updatedAt: createdAt,
        },
      },
    };

    const readiness = buildRuntimeTruthExportReadiness(state);
    const truth = buildRuntimeTruthProjection(state, createdAt);
    const reportExport = buildFinalReportExportState(truth);

    expect(readiness.finalReportExportReadiness).toBe("ready");
    expect(truth.reportCompanion.reportExportReadiness).toBe("ready");
    expect(reportExport.fullSessionHealthAnalysisAvailable).toBe(true);
    expect(reportExport.reportExportReadiness).toBe("ready");
  });

  it("keeps completed vacancy snapshot and resume resolution after current vacancy advances", () => {
    const state = completedVacancyState();

    const rows = buildResultsProjection(state);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      vacancy_id: "100",
      vacancy_url: "https://hh.ru/vacancy/100",
      vacancy_title: "Head of Sales",
      employer_name: "Acme",
      location: "Moscow",
      salary: "200 000-250 000 ₽",
      work_format: "remote",
      schedule: "5/2",
      working_hours: "10:00-19:00",
      employment: "full",
      hiring_or_contract_formats: "employment contract",
      experience: "3-6 years",
      vacancy_description: "Lead sales automation and outbound process.",
      employer_rating: "4.8",
      employer_reviews_count: "125",
      selected_resume_intended: "resume-sales",
      selected_resume_actual: "resume-sales",
      resume_resolution: "matched",
      cover_letter_presence: "present",
      cover_letter_text: "Prepared letter",
      response_status: "not_sent",
    });
  });

  it("keeps mixed sent, manual, impossible, local-filter, and duplicate outcomes in one canonical result set", () => {
    const state = mixedOutcomeState();

    const rows = buildResultsProjection(state);
    const truth = buildRuntimeTruthProjection(state, createdAt);
    const byVacancyId = new Map(rows.map((row) => [row.vacancy_id, row]));

    expect(rows.map((row) => row.vacancy_id)).toEqual(["100", "200", "300", "400", "500"]);
    expect(truth.manualResponseRows.map((row) => row.vacancy_id)).toEqual(["200"]);
    expect(byVacancyId.get("100")).toMatchObject({
      response_status: "sent",
      response_outcome: "sent_confirmed",
      display_reason_code: "sent_confirmed",
      cover_letter_presence: "present",
    });
    expect(byVacancyId.get("200")).toMatchObject({
      response_status: "manual_response",
      response_outcome: "manual_response",
      display_reason_code: "unknown_response_form",
      manual_response_context: "hh.ru surface needs user review",
    });
    expect(byVacancyId.get("300")).toMatchObject({
      response_status: "not_sent",
      response_outcome: "impossible_to_send",
      display_reason_code: "no_apply_path",
    });
    expect(byVacancyId.get("400")).toMatchObject({
      analysis_status: "skipped",
      ai_terminal_reason: "locally_filtered",
      response_status: "not_sent",
      display_reason_code: "local_filter_excluded",
      local_filter_reason: "Локальный фильтр: запрещенная фраза \"office-only\" в названии",
    });
    expect(byVacancyId.get("500")).toMatchObject({
      analysis_status: "skipped",
      duplicate_policy_result: "skipped",
      response_status: "not_sent",
      display_reason_code: "duplicate_skipped",
    });
  });

  it("does not export unsafe sent ledger records as sent results without passed submit evidence", () => {
    const state = {
      ...mixedOutcomeState(),
      responseSafetyLedger: createInitialRuntimeState("session_results_mixed_outcomes", createdAt).responseSafetyLedger,
    };

    const row = buildResultsProjection(state).find((item) => item.vacancy_id === "100");

    expect(row).toMatchObject({
      response_status: "blocker",
      response_outcome: "ambiguous_after_click",
      display_reason_code: "submit_uncertain",
      submit_uncertainty: true,
    });
    expect(row?.response_timestamp).toBeUndefined();
  });

  it("projects an open manual-attention vacancy as manual response when the response ledger has not been written yet", () => {
    const base = createInitialRuntimeState("session_results_manual_attention", createdAt);
    const vacancy: VacancyRef = {
      vacancyId: "manual-only",
      sourceId: "source_results",
      sourceAttributionKey: "source_results:manual-only",
      url: "https://hh.ru/vacancy/manual-only",
      title: "Manual Review Role",
      company: "Acme",
    };
    const rows = buildResultsProjection({
      ...base,
      mode: "collect_plus_process_plus_respond",
      externalAiConsentAccepted: true,
      queue: [vacancy],
      manualAttentionQueue: {
        entries: [{
          manualAttentionEntryId: "manual_attention_manual-only",
          sessionId: base.sessionId,
          vacancyId: "manual-only",
          kind: "manual_response",
          reasonCode: "response_surface_unknown",
          manualResponseContext: "hh.ru response surface is ambiguous",
          evidenceRefs: ["manual_surface"],
          createdAt,
        }],
      },
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      vacancy_id: "manual-only",
      response_status: "manual_response",
      display_reason_code: "unknown_response_form",
      manual_response_context: "hh.ru response surface is ambiguous",
    });
  });

  it("indexes planned actions and safety gates once while preserving submit and resume truth", () => {
    const base = mixedOutcomeState();
    const plannedActions = [...base.plannedActions];
    const responseGateRecords = [
      ...base.responseSafetyLedger.responseGateRecords,
      responseGate(base.sessionId, "100"),
    ];
    Object.defineProperty(plannedActions, "some", { value: () => { throw new Error("planned_actions_rescanned"); } });
    Object.defineProperty(plannedActions, "find", { value: () => { throw new Error("planned_actions_rescanned"); } });
    Object.defineProperty(responseGateRecords, "some", { value: () => { throw new Error("response_gates_rescanned"); } });
    let gateIterations = 0;
    Object.defineProperty(responseGateRecords, Symbol.iterator, { value: function* () {
      gateIterations += 1;
      if (gateIterations > 1) throw new Error("response_gates_reiterated");
      yield* Array.prototype.values.call(this);
    } });

    const rows = buildResultsProjection({
      ...base,
      plannedActions,
      responseSafetyLedger: { ...base.responseSafetyLedger, responseGateRecords },
    });

    expect(rows.find((row) => row.vacancy_id === "100")).toMatchObject({
      response_status: "sent",
      selected_resume_intended: "resume-sales",
      selected_resume_actual: "resume-sales",
      resume_resolution: "matched",
    });
    expect(gateIterations).toBe(1);
  });
});

function completedVacancyState(): RuntimeState {
  const base = createInitialRuntimeState("session_results_rich_facts", createdAt);
  const vacancy: VacancyRef = {
    vacancyId: "100",
    sourceId: "source_results",
    sourceAttributionKey: "source_results:100",
    url: "https://hh.ru/vacancy/100",
    title: "Sales role from queue preview",
    company: "Acme preview",
  };
  const gate = responseGate(base.sessionId, vacancy.vacancyId);
  return {
    ...base,
    mode: "collect_plus_process_plus_respond",
    externalAiConsentAccepted: true,
    queue: [vacancy],
    queueFreeze: {
      queueFreezeId: "queue_freeze_results_rich_facts",
      frozenAt: createdAt,
      sourceBatchId: "source_batch_results",
      frozen: true,
      queue: [vacancy],
      excludedCandidates: [],
      sourceStats: [],
      sourceAttributionRefsByVacancyId: [],
      duplicateGroups: [],
    },
    hhVacancyTerminals: [terminal(base.sessionId)],
    responseSafetyLedger: {
      ...base.responseSafetyLedger,
      responseGateRecords: [gate],
    },
  };
}

function terminal(sessionId: string): HhVacancyTerminalRecord {
  return {
    terminalRecordId: "terminal_results_100",
    sessionId,
    vacancyId: "100",
    terminalKind: "letter_ready",
    reasonCode: "letter_ready",
    recordedAt: createdAt,
    evidenceRefs: ["stage3"],
    route: "ROUTE_GOOD",
    fitCapsule: { role: "Head of Sales role.", match: "Candidate matches sales leadership.", mismatch: "No major mismatch is visible." },
    coverLetterText: "Prepared letter",
    stage2PlanningText: "Use sales resume.",
    selectedResumeId: "resume-sales",
    vacancySnapshot: {
      vacancyId: "100",
      sourceId: "source_results",
      url: "https://hh.ru/vacancy/100",
      title: "Head of Sales",
      company: "Acme",
      descriptionText: "Lead sales automation and outbound process.",
      salary: "200 000-250 000 ₽",
      experience: "3-6 years",
      employment: "full",
      hiringFormats: "employment contract",
      schedule: "5/2",
      workingHours: "10:00-19:00",
      workFormat: "remote",
      location: "Moscow",
      employerRating: "4.8",
      employerReviewsCount: "125",
      observedAt: createdAt,
    },
  };
}

function responseGate(sessionId: string, vacancyId: string): ResponseGateRecord {
  return {
    responseGateRecordId: "gate_results_100",
    sessionId,
    vacancyId,
    checkedAt: createdAt,
    allowed: true,
    gateDecisions: [],
    resumeResolutionGateRecord: {
      resumeResolutionGateRecordId: "resume_gate_results_100",
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      intendedResume: "resume-sales",
      visibleOptions: [{ responseResumeOptionId: "resume-sales", selected: true, disabledOrUnusableEvidenceRefs: [] }],
      actualResume: "resume-sales",
      substitutionAllowed: false,
      substitutionUsed: false,
      strictPolicyBlock: false,
      passed: true,
      reasonCodes: [],
      evidenceRefs: ["resume-sales"],
    },
    finalReasonCode: "allowed",
  };
}

function mixedOutcomeState(): RuntimeState {
  const base = createInitialRuntimeState("session_results_mixed_outcomes", createdAt);
  const queueFreeze = freezeHhVacancyQueue({
    sessionId: base.sessionId,
    frozenAt: createdAt,
    candidates: [
      candidate("100", { title: "Remote Sales Lead", company: "Acme", employerId: "42" }),
      candidate("200", { title: "Partner Sales", company: "Beta", employerId: "43" }),
      candidate("300", { title: "Duplicate Sales Manager", company: "Gamma", employerId: "44", address: "Moscow" }),
      candidate("400", { title: "Office-only Sales Lead", company: "Blocked Office Ltd" }),
      candidate("500", { title: "Duplicate Sales Manager", company: "Gamma", employerId: "44", address: "Kazan" }),
    ],
    savedFilterSettings: {
      unwantedEmployerRules: { mode: "simple", employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" },
      unwantedKeywordRules: ["office-only"],
      updatedAt: createdAt,
    },
    duplicateResponsePolicy: "one_representative_per_duplicate_group",
  });
  return {
    ...base,
    mode: "collect_plus_process_plus_respond",
    externalAiConsentAccepted: true,
    queueFreeze,
    queue: [...queueFreeze.queue],
    hhQueueCandidates: queueFreeze.queue.map((vacancy) => candidate(vacancy.vacancyId)),
    hhVacancyTerminals: [
      terminalForOutcome(base.sessionId, "100", "sent_confirmed", "sent_clean", "Prepared letter"),
      terminalForOutcome(base.sessionId, "200", "manually_sendable", "response_surface_unknown", "Prepared letter"),
      terminalForOutcome(base.sessionId, "300", "impossible_to_send", "response_path_missing"),
    ],
    responseLedger: {
      ...base.responseLedger,
      records: [
        {
          ...buildSentConfirmedResponseLedgerRecord({
            sessionId: base.sessionId,
            vacancyId: "100",
            recordedAt: createdAt,
            evidenceRefs: ["submit_100"],
          }),
          responseGateRecordId: "gate_mixed_100",
          submitEvidenceRecordId: "submit_100",
        },
        buildManualResponseLedgerRecord({
          sessionId: base.sessionId,
          vacancyId: "200",
          recordedAt: createdAt,
          reasonCode: "response_surface_unknown",
          manualResponseContext: "hh.ru surface needs user review",
          evidenceRefs: ["manual_200"],
        }),
        buildImpossibleToSendResponseLedgerRecord({
          sessionId: base.sessionId,
          vacancyId: "300",
          recordedAt: createdAt,
          reasonCode: "response_path_missing",
          evidenceRefs: ["impossible_300"],
        }),
      ],
    },
    responseSafetyLedger: {
      ...base.responseSafetyLedger,
      responseGateRecords: [passedSubmitGate(base.sessionId, "100", "gate_mixed_100")],
    },
  };
}

function passedSubmitGate(sessionId: string, vacancyId: string, responseGateRecordId: string): ResponseGateRecord {
  return {
    responseGateRecordId,
    sessionId,
    vacancyId,
    gateScope: "final_submit",
    checkedAt: createdAt,
    allowed: true,
    gateDecisions: [],
    finalReasonCode: "response_submit_ready",
    submitEvidenceGateRecord: {
      submitEvidenceGateRecordId: `submit_evidence_gate_${vacancyId}`,
      sessionId,
      vacancyId,
      checkedAt: createdAt,
      clickPhase: "post_click_recheck",
      clickConfidence: "known",
      confirmationRecheckEvidenceRefs: [`submit_${vacancyId}`],
      evidenceKind: "direct_confirmation",
      alreadyAppliedAfterClickEvidenceRefs: [],
      passed: true,
      reasonCodes: [],
    },
  };
}

function terminalForOutcome(
  sessionId: string,
  vacancyId: string,
  terminalKind: HhVacancyTerminalRecord["terminalKind"],
  reasonCode: string,
  coverLetterText?: string,
): HhVacancyTerminalRecord {
  return {
    terminalRecordId: `terminal_results_${vacancyId}`,
    sessionId,
    vacancyId,
    terminalKind,
    reasonCode,
    recordedAt: createdAt,
    evidenceRefs: [`terminal_${vacancyId}`],
    route: vacancyId === "300" ? "ROUTE_MEH" : "ROUTE_GOOD",
    fitCapsule: { role: `Role ${vacancyId}`, match: `Match ${vacancyId}`, mismatch: `Mismatch ${vacancyId}` },
    coverLetterText,
    selectedResumeId: "resume-sales",
    vacancySnapshot: {
      vacancyId,
      sourceId: "source_results",
      url: `https://hh.ru/vacancy/${vacancyId}`,
      title: `Role ${vacancyId}`,
      company: "Company",
      descriptionText: `Description ${vacancyId}`,
      observedAt: createdAt,
    },
  };
}

function candidate(vacancyId: string, patch: Partial<RuntimeHhQueueCandidate> = {}): RuntimeHhQueueCandidate {
  return {
    sourceId: "source_results",
    sourceAttributionKey: `source_results:${vacancyId}`,
    vacancyId,
    canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`,
    title: "Role",
    company: "Company",
    employerId: null,
    employerUrl: null,
    address: null,
    actionState: "ordinary_apply",
    queueAdmission: "ai_eligible",
    diagnostics: [],
    ...patch,
  };
}
