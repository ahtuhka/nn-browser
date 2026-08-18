import { describe, expect, it } from "vitest";
import { createInitialRuntimeState } from "../src/runtime/state/RuntimeState";
import { candidateContextRevision, confirmedCandidateFactsFromEntities, mergeVacancyEvaluationDisposition, priorVacancyWorkFromEntities, processedVacancyIdsFromEntities, runtimeEmployerDetailEntities, vacancyEvaluationEntities } from "./candidateCrmRuntimeIntegration";

describe("Candidate CRM runtime integration", () => {
  it("persists every terminal record and reuses settled outcomes across Spaces for the same HH Subject", () => {
    const subject1 = `hh_subject_v2_${"a".repeat(64)}`;
    const subject2 = `hh_subject_v2_${"b".repeat(64)}`;
    const state = createInitialRuntimeState("session-1", "2026-07-13T12:00:00.000Z");
    state.hhVacancyTerminals = [
      terminal("100", "route_bad"),
      terminal("200", "letter_ready"),
      terminal("300", "local_error_before_submit"),
    ];

    state.sessionSnapshot = { sessionSnapshotId: "snapshot-1", sessionId: "session-1", mode: "collect_plus_process", sessionPlan: { planId: "plan-1", name: "Plan", sources: [], createdAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z", launchKind: "current_context", validationSummary: {}, sourceStats: {} }, hhSubjectKey: subject1, createdAt: "2026-07-13T12:00:00.000Z", sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true };
    const entities = vacancyEvaluationEntities(state, "hh-1");

    expect(entities.map((entity) => entity.payload.vacancyId)).toEqual(["100", "200", "300"]);
    expect(processedVacancyIdsFromEntities(entities, "hh-1", subject1)).toEqual(["100"]);
    expect(processedVacancyIdsFromEntities(entities, "hh-1", subject2)).toEqual([]);
    expect(processedVacancyIdsFromEntities(entities, "hh-2", subject1)).toEqual(["100"]);
    expect(processedVacancyIdsFromEntities(entities, "hh-1", "legacy-cookie-derived-key")).toEqual([]);

    const settled = entities[0]!;
    const retryable = { ...entities[2]!, entityKey: settled.entityKey, payload: { ...entities[2]!.payload, vacancyId: "100", hhSubjectKey: subject1 } };
    const merged = mergeVacancyEvaluationDisposition(retryable, settled);
    expect(merged.payload).toMatchObject({
      sessionId: "session-1",
      everSettled: true,
      workflowSettled: true,
      settledAt: "2026-07-13T12:00:00.000Z",
      settledTerminalKind: "route_bad",
      settledReasonCode: "route_bad",
      settledRoute: null,
      terminalKind: "route_bad",
      reasonCode: "route_bad",
    });
  });

  it("lets a later confirmed response replace an older medium-route exclusion", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const previous = vacancyEntity("200", "route_meh_excluded", subject, {
      workflowSettled: true,
      settledAt: "2026-07-13T10:00:00.000Z",
      settledTerminalKind: "route_meh_excluded",
      settledReasonCode: "route_meh_excluded",
      route: "ROUTE_MEH",
    });
    const next = {
      ...vacancyEntity("200", "sent_confirmed", subject, {
        workflowSettled: true,
        settledAt: "2026-07-13T11:00:00.000Z",
        settledTerminalKind: "sent_confirmed",
        settledReasonCode: "response_sent",
        route: "ROUTE_MEH",
      }),
      observedAt: "2026-07-13T11:00:00.000Z",
    };

    expect(mergeVacancyEvaluationDisposition(next, previous).payload).toMatchObject({
      terminalKind: "sent_confirmed",
      settledTerminalKind: "sent_confirmed",
      settledReasonCode: "response_sent",
      settledAt: "2026-07-13T11:00:00.000Z",
    });
  });

  it("persists bounded vacancy and AI artifacts and preserves canonical settled provenance", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const state = createInitialRuntimeState("session-artifacts", "2026-07-13T12:00:00.000Z");
    state.sessionSnapshot = { sessionSnapshotId: "snapshot-artifacts", sessionId: state.sessionId, mode: state.mode, sessionPlan: { planId: "plan-artifacts", name: "Plan", sources: [], createdAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z", launchKind: "current_context", validationSummary: {}, sourceStats: {} }, hhSubjectKey: subject, createdAt: "2026-07-13T12:00:00.000Z", sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true };
    state.hhVacancyTerminals = [{
      ...terminal("400", "letter_ready"),
      sessionId: state.sessionId,
      coverLetterText: "Сопроводительное письмо",
      stage2PlanningText: "План ответа",
      selectedResumeId: "resume-1",
      vacancySnapshot: {
        ...terminal("400", "letter_ready").vacancySnapshot,
        hiringFormats: "Офис",
        workingHours: "8",
        employerRating: "4.8",
        employerReviewsCount: "120",
        employerBadges: ["Проверенный работодатель"],
      },
    }];

    const entity = vacancyEvaluationEntities(state, "hh-1")[0]!;

    expect(entity.payload).toMatchObject({
      terminalRecordId: "terminal-400",
      coverLetterText: "Сопроводительное письмо",
      stage2PlanningText: "План ответа",
      selectedResumeId: "resume-1",
      vacancySnapshot: { descriptionText: "Description", hiringFormats: "Офис", workingHours: "8", employerRating: "4.8", employerReviewsCount: "120", employerBadges: ["Проверенный работодатель"] },
    });

    const settled = { ...entity, observedAt: "2026-07-12T12:00:00.000Z", payload: { ...entity.payload, sessionId: "settled-session", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: "2026-07-12T12:00:00.000Z", workflowSettled: true, everSettled: true, settledTerminalKind: "route_bad", settledReasonCode: "route_bad", evidenceRefs: ["settled-proof"] } };
    const merged = mergeVacancyEvaluationDisposition({ ...entity, payload: { ...entity.payload, terminalKind: "local_error_before_submit", reasonCode: "retry", evidenceRefs: ["new-proof"] } }, settled);

    expect(merged.payload).toMatchObject({ sessionId: "settled-session", terminalKind: "route_bad", reasonCode: "route_bad", evidenceRefs: ["settled-proof", "new-proof"], coverLetterText: "Сопроводительное письмо" });
  });

  it("persists an accepted Stage-1 decision before a terminal record exists", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const state = createInitialRuntimeState("session-stage1", "2026-07-13T12:00:00.000Z");
    state.sessionSnapshot = { sessionSnapshotId: "snapshot-stage1", sessionId: state.sessionId, mode: state.mode, sessionPlan: { planId: "plan-stage1", name: "Plan", sources: [], createdAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z", launchKind: "current_context", validationSummary: {}, sourceStats: {} }, hhSubjectKey: subject, candidateProfile: { candidateProfileId: "profile-rev-a", searchStrategy: "Sales", marketOffer: "B2B", desiredPrice: "200k", stopFactors: "None", contacts: "mail", coverLetterStylePreferences: null, updatedAt: "2026-07-13T12:00:00.000Z" }, createdAt: "2026-07-13T12:00:00.000Z", sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true };
    state.currentVacancy = { vacancyId: "410", sourceId: "source-1", url: "https://hh.ru/vacancy/410", title: "Sales Lead", company: "Acme", employerId: "9", employerContacts: [{ name: "Recruiter", email: "hr@acme.test", phones: ["+70000000000"] }], descriptionText: "Description", observedAt: "2026-07-13T11:59:00.000Z" };
    state.stage1 = {
      route: "ROUTE_GOOD",
      fitCapsule: { match: "Strong fit", directCompanyRepresentativeContacts: "Recruiter — hr@acme.test" },
      pay: { buy: ["TIME"], floor: 0, typical: null, dream: null, currency: "RUB", net: null, trust: "VAGUE", strings: [], perks: [], evidence: null },
      facts: { format: "REMOTE", business: "B2B", sector: "IT", job: "Sales", seller: "PRODUCT", load: [], evidence: "Remote" },
      fitDetail: { remote: "PASS", basePay: "UNKNOWN", noPureCommission: "PASS", halal: "PASS", leverage: "PASS", roleFeasible: "PASS", workload: "PASS", odds: "HIGH", reasons: ["REMOTE_OK"], why: "Fits." },
      derivedRoute: "ROUTE_GOOD",
      diagnostics: ["pay_ev_not_in_vacancy_text"],
      vacancyTextHash: "a".repeat(64),
    };

    const entity = vacancyEvaluationEntities(state, "hh-1")[0]!;

    expect(entity.payload).toMatchObject({
      vacancyId: "410",
      terminalKind: "analysis_ready",
      route: "ROUTE_GOOD",
      pay: { floor: 0, typical: null },
      facts: { format: "REMOTE" },
      fitDetail: { leverage: "PASS" },
      derivedRoute: "ROUTE_GOOD",
      stage1Diagnostics: ["pay_ev_not_in_vacancy_text"],
      vacancyTextHash: "a".repeat(64),
      directCompanyRepresentativeContacts: "Recruiter — hr@acme.test",
      analysisReusable: true,
      workflowSettled: false,
      candidateProfileId: "profile-rev-a",
      vacancySnapshot: { employerContacts: [{ email: "hr@acme.test" }] },
    });
    expect(priorVacancyWorkFromEntities([entity], "hh-1", subject)[0]).toMatchObject({
      disposition: "reusable",
      artifacts: {
        pay: { floor: 0, typical: null },
        facts: { format: "REMOTE" },
        fitDetail: { leverage: "PASS" },
        derivedRoute: "ROUTE_GOOD",
        vacancyTextHash: "a".repeat(64),
      },
    });
  });

  it("archives every accepted AI stage before a terminal record exists", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const state = createInitialRuntimeState("session-stage3", "2026-07-13T12:00:00.000Z");
    state.sessionSnapshot = { sessionSnapshotId: "snapshot-stage3", sessionId: state.sessionId, mode: state.mode, sessionPlan: { planId: "plan-stage3", name: "Plan", sources: [], createdAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z", launchKind: "current_context", validationSummary: {}, sourceStats: {} }, hhSubjectKey: subject, createdAt: "2026-07-13T12:00:00.000Z", sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true };
    state.currentVacancy = { vacancyId: "411", sourceId: "source-1", url: "https://hh.ru/vacancy/411", title: "Sales Lead", company: "Acme", descriptionText: "Description", observedAt: "2026-07-13T11:59:00.000Z" };
    state.stage1 = { route: "ROUTE_GOOD", fitCapsule: { match: "Strong fit" } };
    state.stage2PlanningText = "Use the sales resume and answer the key requirements.";
    state.stage2SelectedResumeId = "resume-sales";
    state.coverLetterText = "Fresh cover letter";

    const entity = vacancyEvaluationEntities(state, "hh-1")[0]!;

    expect(entity.payload).toMatchObject({
      vacancyId: "411",
      terminalKind: "analysis_ready",
      stage2PlanningText: "Use the sales resume and answer the key requirements.",
      selectedResumeId: "resume-sales",
      coverLetterText: "Fresh cover letter",
    });
  });

  it("invalidates an analysis-only BAD result when candidate context changes", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const previous = vacancyEntity("420", "route_bad", subject, { workflowSettled: true, settledTerminalKind: "route_bad", route: "ROUTE_BAD", candidateProfileId: "profile-a", candidateContextRevision: "sha256:rev-a" });
    const context = { candidateProfileId: "profile-b", candidateKnowledgeUpdatedAt: "2026-07-13T13:00:00.000Z", candidateContextRevision: "sha256:rev-b" };
    const next = vacancyEntity("420", "analysis_ready", subject, { workflowSettled: false, everSettled: false, route: "ROUTE_GOOD", candidateProfileId: "profile-b", candidateContextRevision: "sha256:rev-b" });

    expect(processedVacancyIdsFromEntities([previous], "hh-1", subject, undefined, context)).toEqual([]);
    expect(priorVacancyWorkFromEntities([previous], "hh-1", subject, undefined, context)[0]?.disposition).toBe("retryable");
    expect(mergeVacancyEvaluationDisposition(next, previous).payload).toMatchObject({ terminalKind: "analysis_ready", route: "ROUTE_GOOD", workflowSettled: false, candidateContextRevision: "sha256:rev-b" });
  });

  it("reuses vacancy-only PAY and FACTS when candidate context changes but vacancy text does not", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const pay = { buy: ["TIME"], floor: 100_000 };
    const facts = { format: "REMOTE" };
    const previous = vacancyEntity("421", "route_bad", subject, {
      workflowSettled: true,
      settledTerminalKind: "route_bad",
      route: "ROUTE_BAD",
      candidateContextRevision: "sha256:old",
      vacancyTextHash: "same-hash",
      pay,
      facts,
    });
    const next = vacancyEntity("421", "analysis_ready", subject, {
      workflowSettled: false,
      route: "ROUTE_GOOD",
      candidateContextRevision: "sha256:new",
      vacancyTextHash: "same-hash",
      pay: null,
      facts: null,
      fitDetail: { leverage: "PASS" },
    });

    expect(mergeVacancyEvaluationDisposition(next, previous).payload).toMatchObject({
      route: "ROUTE_GOOD",
      pay,
      facts,
      fitDetail: { leverage: "PASS" },
      candidateContextRevision: "sha256:new",
    });
  });

  it("does not suppress a previously excluded medium vacancy when the new session includes medium routes", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const entity = {
      entityKey: `${subject}:vacancy_evaluation:200`,
      entityType: "vacancy_evaluation" as const,
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: { vacancyId: "200", hhSubjectKey: subject, workflowSettled: true, settledTerminalKind: "route_meh_excluded" },
    };

    expect(processedVacancyIdsFromEntities([entity], "hh-1", subject, "respond_good_only")).toEqual(["200"]);
    expect(processedVacancyIdsFromEntities([entity], "hh-1", subject, "respond_good_and_meh")).toEqual([]);
  });

  it("never treats an unconfirmed post-submit error as settled history", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const state = createInitialRuntimeState("session-uncertain", "2026-07-13T12:00:00.000Z");
    state.sessionSnapshot = { sessionSnapshotId: "snapshot-uncertain", sessionId: state.sessionId, mode: state.mode, sessionPlan: { planId: "plan-uncertain", name: "Plan", sources: [], createdAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z", launchKind: "current_context", validationSummary: {}, sourceStats: {} }, hhSubjectKey: subject, createdAt: "2026-07-13T12:00:00.000Z", sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true };
    state.hhVacancyTerminals = [{ terminalRecordId: "terminal-uncertain", sessionId: state.sessionId, vacancyId: "300", terminalKind: "local_error_after_submit", reasonCode: "submit_unknown", recordedAt: "2026-07-13T12:00:00.000Z", evidenceRefs: [] }];

    const entities = vacancyEvaluationEntities(state, "hh-1");

    expect(entities[0]?.payload.workflowSettled).toBe(false);
    expect(processedVacancyIdsFromEntities(entities, "hh-1", subject)).toEqual([]);
  });

  it("archives an in-flight submit as mutation uncertainty before a local session reset", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const state = createInitialRuntimeState("session-reset-uncertain", "2026-07-13T12:00:00.000Z");
    state.sessionSnapshot = { sessionSnapshotId: "snapshot-reset-uncertain", sessionId: state.sessionId, mode: state.mode, sessionPlan: { planId: "plan-reset-uncertain", name: "Plan", sources: [], createdAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z", launchKind: "current_context", validationSummary: {}, sourceStats: {} }, hhSubjectKey: subject, createdAt: "2026-07-13T12:00:00.000Z", sourceOfTruthEventSeq: 1, aiDataTransferConsentAccepted: true, finalSelectedSettingsPreviewAccepted: true };
    state.currentVacancy = {
      vacancyId: "450",
      sourceId: "source-reset",
      url: "https://hh.ru/vacancy/450",
      title: "Sales Lead",
      company: "Acme",
      descriptionText: "Description",
      observedAt: "2026-07-13T11:59:00.000Z",
    };
    state.stage1 = { route: "ROUTE_GOOD", fitCapsule: { match: "Strong fit" } };
    state.coverLetterText = "Prepared letter";
    state.durableUnits = [{
      durableUnitId: "du-submit-450",
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      vacancyId: "450",
      effectKind: "external_adapter_effect",
      effect: { type: "HH_EXECUTE_RESPONSE_FLOW" },
      status: "effect_in_flight",
      phase: "effect",
      attemptNumber: 1,
      evidenceRefs: ["submit:450"],
      diagnostics: {},
      createdAt: "2026-07-13T12:00:01.000Z",
      updatedAt: "2026-07-13T12:00:02.000Z",
    }];

    const entities = vacancyEvaluationEntities(state, "hh-1");

    expect(entities).toHaveLength(1);
    expect(entities[0]?.payload).toMatchObject({
      vacancyId: "450",
      terminalKind: "local_error_after_submit",
      reasonCode: "session_reset_during_unconfirmed_submit",
      workflowSettled: false,
      route: "ROUTE_GOOD",
      coverLetterText: "Prepared letter",
      evidenceRefs: ["submit:450", "durable_unit:du-submit-450"],
    });
    expect(priorVacancyWorkFromEntities(entities, "hh-1", subject)[0]?.disposition).toBe("mutation_uncertain");
    expect(processedVacancyIdsFromEntities(entities, "hh-1", subject)).toEqual([]);
  });

  it("projects explicit completed, reusable, retryable, uncertain, and manual prior-work dispositions", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const entities = [
      vacancyEntity("100", "route_bad", subject, { workflowSettled: true, settledTerminalKind: "route_bad", route: "ROUTE_BAD" }),
      vacancyEntity("200", "letter_ready", subject, { route: "ROUTE_GOOD", coverLetterText: "LETTER", stage2PlanningText: "PLAN", selectedResumeId: "resume-1" }),
      vacancyEntity("300", "local_error_before_submit", subject, { route: "ROUTE_GOOD", coverLetterText: "RETRY LETTER" }),
      vacancyEntity("400", "local_error_after_submit", subject, { route: "ROUTE_GOOD", coverLetterText: "UNCERTAIN LETTER" }),
      vacancyEntity("500", "manually_sendable", subject, { route: "ROUTE_MEH", coverLetterText: "MANUAL LETTER" }),
    ];

    const work = priorVacancyWorkFromEntities(entities, "hh-1", subject, "respond_good_only");

    expect(work.map((item) => [item.vacancyId, item.disposition])).toEqual([
      ["100", "completed"],
      ["200", "reusable"],
      ["300", "retryable"],
      ["400", "mutation_uncertain"],
      ["500", "manual_action"],
    ]);
    expect(work[1]).toMatchObject({
      artifacts: { route: "ROUTE_GOOD", coverLetterText: "LETTER", stage2PlanningText: "PLAN", selectedResumeId: "resume-1" },
    });
  });

  it("keeps the strongest Subject-wide result when another Space has a newer weaker error", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const confirmed = vacancyEntity("700", "sent_confirmed", subject, {
      workflowSettled: true, settledTerminalKind: "sent_confirmed", settledAt: "2026-07-12T12:00:00.000Z", recordedAt: "2026-07-12T12:00:00.000Z",
    });
    const error = {
      ...vacancyEntity("700", "local_error_before_submit", subject, { workflowSettled: false, recordedAt: "2026-07-13T12:00:00.000Z" }),
      entityKey: `hh-2:vacancy_evaluation:${subject}:700`,
      accountSpaceId: "hh-2",
      observedAt: "2026-07-13T12:00:00.000Z",
    };

    expect(priorVacancyWorkFromEntities([error, confirmed], "hh-2", subject)).toMatchObject([{ vacancyId: "700", disposition: "completed", terminalKind: "sent_confirmed" }]);
  });

  it("turns a previously excluded medium route into reusable work when the next policy includes medium", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const entity = vacancyEntity("200", "route_meh_excluded", subject, {
      workflowSettled: true,
      settledTerminalKind: "route_meh_excluded",
      route: "ROUTE_MEH",
      fitCapsule: { match: "Partial fit" },
    });

    expect(priorVacancyWorkFromEntities([entity], "hh-1", subject, "respond_good_only")[0]?.disposition).toBe("completed");
    expect(priorVacancyWorkFromEntities([entity], "hh-1", subject, "respond_good_and_meh")[0]).toMatchObject({
      disposition: "reusable",
      artifacts: { route: "ROUTE_MEH", fitCapsule: { match: "Partial fit" } },
    });
  });

  it("lets fresh medium-route work replace an old exclusion under the inclusive policy", () => {
    const subject = `hh_subject_v2_${"a".repeat(64)}`;
    const excluded = vacancyEntity("201", "route_meh_excluded", subject, {
      workflowSettled: true,
      everSettled: true,
      settledTerminalKind: "route_meh_excluded",
      settledAt: "2026-07-12T12:00:00.000Z",
      recordedAt: "2026-07-12T12:00:00.000Z",
      route: "ROUTE_MEH",
    });
    const letter = {
      ...vacancyEntity("201", "letter_ready", subject, {
        workflowSettled: false,
        everSettled: false,
        route: "ROUTE_MEH",
        stage2PlanningText: "NEW PLAN",
        coverLetterText: "NEW LETTER",
      }),
      entityKey: `hh-2:vacancy_evaluation:${subject}:201`,
      accountSpaceId: "hh-2",
      observedAt: "2026-07-13T12:00:00.000Z",
      payload: {
        ...vacancyEntity("201", "letter_ready", subject).payload,
        workflowSettled: false,
        everSettled: false,
        route: "ROUTE_MEH",
        stage2PlanningText: "NEW PLAN",
        coverLetterText: "NEW LETTER",
        recordedAt: "2026-07-13T12:00:00.000Z",
      },
    };

    const merged = mergeVacancyEvaluationDisposition(letter, excluded, "respond_good_and_meh");
    expect(merged.payload).toMatchObject({ terminalKind: "letter_ready", workflowSettled: false, coverLetterText: "NEW LETTER" });
    expect(priorVacancyWorkFromEntities([excluded, letter], "hh-2", subject, "respond_good_and_meh")[0]).toMatchObject({
      disposition: "reusable",
      terminalKind: "letter_ready",
      artifacts: { coverLetterText: "NEW LETTER" },
    });
  });

  it("trusts only explicitly candidate-authored stable knowledge and ignores legacy rows", () => {
    const facts = confirmedCandidateFactsFromEntities([
      {
        entityKey: "global:candidate_memory:legacy",
        entityType: "candidate_memory",
        accountSpaceId: "global",
        observedAt: "2026-07-13T11:00:00.000Z",
        payload: { questionTitle: "Legacy", answer: "Unproven", updatedAt: "2026-07-13T11:00:00.000Z" },
      },
      {
        entityKey: "global:candidate_memory:salary",
        entityType: "candidate_memory",
        accountSpaceId: "global",
        observedAt: "2026-07-13T12:00:00.000Z",
        payload: { schemaVersion: 2, scope: "candidate_owner", questionTitle: "Ожидаемый доход", answer: "200 000 ₽ на руки", authoredBy: "candidate", stability: "stable", confirmedAt: "2026-07-13T12:00:00.000Z", updatedAt: "2026-07-13T12:00:00.000Z" },
      },
    ]);

    expect(facts).toEqual([{
      schemaVersion: 2,
      factId: "global:candidate_memory:salary",
      scope: "candidate_owner",
      question: "Ожидаемый доход",
      answer: "200 000 ₽ на руки",
      provenance: { authoredBy: "candidate", stability: "stable", confirmedAt: "2026-07-13T12:00:00.000Z" },
      updatedAt: "2026-07-13T12:00:00.000Z",
    }]);
  });

  it("does not invalidate candidate context only because a trusted fact was rewritten later", () => {
    const fact = {
      schemaVersion: 2 as const,
      factId: "salary",
      scope: "candidate_owner" as const,
      question: "Ожидаемый доход",
      answer: "200 000 ₽",
      provenance: { authoredBy: "candidate" as const, stability: "stable" as const, confirmedAt: "2026-07-13T12:00:00.000Z" },
      updatedAt: "2026-07-13T12:00:00.000Z",
    };

    expect(candidateContextRevision("profile-1", [fact])).toBe(candidateContextRevision("profile-1", [{ ...fact, updatedAt: "2026-07-14T12:00:00.000Z" }]));
  });

  it("stores the company page parsed during auto-apply as the existing employer_detail entity", () => {
    const state = createInitialRuntimeState("session-company", "2026-07-13T12:00:00.000Z");
    state.currentCompanyContext = {
      vacancyId: "500",
      status: "ready",
      employer: {
        schemaVersion: 2,
        observationName: "candidate_crm_observed",
        surface: "employer",
        status: "ready",
        completeness: "complete",
        observedAt: "2026-07-13T12:00:01.000Z",
        url: "https://hh.ru/employer/9",
        diagnostics: [],
        employerId: "9",
        name: "Acme",
        descriptionText: "Платёжная платформа",
        detailsText: "ООО «Акме»",
        siteUrl: "https://acme.example/",
        logoUrl: null,
        address: "Москва",
        industries: "Финтех",
        category: "IT-компания",
        rating: "4.8",
        reviewCount: "120",
        recommendation: "92%",
        vacancyCount: 7,
        badges: ["Проверенный работодатель"],
      },
    };

    expect(runtimeEmployerDetailEntities(state, "hh-1")).toEqual([expect.objectContaining({
      entityKey: "hh-1:employer_detail:9",
      entityType: "employer_detail",
      accountSpaceId: "hh-1",
      observedAt: "2026-07-13T12:00:01.000Z",
      payload: expect.objectContaining({ employerId: "9", descriptionText: "Платёжная платформа", industries: "Финтех" }),
    })]);
  });

  it("does not create reusable vacancy memory without a verified HH subject", () => {
    const state = createInitialRuntimeState("session-1", "2026-07-13T12:00:00.000Z");
    state.hhVacancyTerminals = [terminal("100", "route_bad")];
    expect(vacancyEvaluationEntities(state, "hh-1")).toEqual([]);
  });
});

function terminal(vacancyId: string, terminalKind: "route_bad" | "letter_ready" | "local_error_before_submit") {
  return {
    terminalRecordId: `terminal-${vacancyId}`,
    sessionId: "session-1",
    vacancyId,
    terminalKind,
    reasonCode: terminalKind,
    recordedAt: "2026-07-13T12:00:00.000Z",
    evidenceRefs: [],
    vacancySnapshot: {
      vacancyId,
      sourceId: "source-1",
      url: `https://hh.ru/vacancy/${vacancyId}`,
      title: `Role ${vacancyId}`,
      descriptionText: "Description",
      observedAt: "2026-07-13T11:59:00.000Z",
    },
  } as const;
}

function vacancyEntity(vacancyId: string, terminalKind: string, hhSubjectKey: string, patch: Record<string, unknown> = {}) {
  return {
    entityKey: `hh-1:vacancy_evaluation:${hhSubjectKey}:${vacancyId}`,
    entityType: "vacancy_evaluation" as const,
    accountSpaceId: "hh-1",
    observedAt: "2026-07-13T12:00:00.000Z",
    payload: {
      vacancyId,
      hhSubjectKey,
      terminalKind,
      reasonCode: terminalKind,
      recordedAt: "2026-07-13T12:00:00.000Z",
      vacancyFingerprint: `hh_role_v1:id:42\0role ${vacancyId}`,
      vacancySnapshot: { vacancyId, title: `Role ${vacancyId}`, company: "Acme", employerId: "42" },
      ...patch,
    },
  };
}
