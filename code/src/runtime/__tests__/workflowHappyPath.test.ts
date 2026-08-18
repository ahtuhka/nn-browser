import { describe, expect, it } from "vitest";
import { runHappyPath } from "../../testing/runHappyPath";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import { createFakeHhPort } from "../../testing/fakes/fakeHhPort";

const expectedEvents = [
  "SESSION_STARTED",
  "HH_CURRENT_BROWSER_CONTEXT_RESOLVED",
  "HH_SOURCE_COLLECTION_STARTED",
  "HH_SOURCE_COLLECTION_ADVANCED",
  "HH_SOURCE_COLLECTION_COMPLETED",
  "QUEUE_FREEZE_STARTED",
  "QUEUE_FREEZE_COMPLETED",
  "VACANCY_UNIT_STARTED",
  "VACANCY_OBSERVATION_READY",
  "AI_STAGE1_ACCEPTED",
  "AI_STAGE2_ACCEPTED",
  "AI_STAGE3_ACCEPTED",
  "HH_VACANCY_TERMINAL_RECORDED",
  "POST_SESSION_ANALYSIS_STARTED",
  "MARKET_INTELLIGENCE_REPORT_ACCEPTED",
  "COMPANION_FINAL_SESSION_REPORT_ACCEPTED",
  "SESSION_DONE",
];

describe("runtime workflow happy path", () => {
  it("collects, freezes, processes a vacancy, and stops before response in collect_plus_process mode", async () => {
    const state = await runHappyPath();
    const truth = buildRuntimeTruthProjection(state, "2026-01-01T00:00:00.000Z");

    expect(state.sessionState).toBe("done");
    expect(state.plannedActions).toHaveLength(0);
    expect(state.responseLedger.records).toHaveLength(0);
    expect(state.hhVacancyTerminals).toHaveLength(1);
    expect(state.hhVacancyTerminals[0]).toMatchObject({
      terminalKind: "letter_ready",
      route: "ROUTE_GOOD",
      companySnapshot: { employerId: "42", descriptionText: "We build reliable browser automation products." },
    });
    expect(state.currentCompanyContext).toMatchObject({ status: "ready", employer: { employerId: "42" } });
    expect(state.stage1?.route).toBe("ROUTE_GOOD");
    expect(state.marketIntelligenceState.fitCapsulesList?.items).toHaveLength(1);
    expect(state.marketIntelligenceState.fitCapsulesList?.items[0]).toMatchObject({
      vacancyId: "hh:fake-1",
      fitCapsule: { role: "Chrome MV3 automation role.", match: "Candidate offers TypeScript browser automation and workflow reliability." },
    });
    expect(state.marketIntelligenceState.report).toMatchObject({ status: "ready" });
    expect(state.companionState.finalSessionReport).toMatchObject({ status: "ready" });
    expect(state.coverLetterText).toContain("Chrome MV3 automation");
    expect(state.aiAttemptRecords.map((record) => record.status)).toEqual(["accepted", "accepted", "accepted", "accepted", "accepted", "accepted"]);
    expect(state.aiAttemptRecords.map((record) => record.stage)).toEqual([
      "stage1_route_fit_capsule",
      "stage2_response_plan",
      "stage3_cover_letter",
      "market_final_market_analysis",
      "market_profile_vs_market",
      "companion_final_session_report",
    ]);
    expect(JSON.stringify(state.aiAttemptRecords)).not.toContain("SESSION_HEALTH_DETAILED_START");
    expect(state.durableUnits.filter((unit) => unit.effectKind === "external_adapter_effect").every((unit) => unit.status === "done")).toBe(true);
    expect(state.events.map((event) => event.type)).toEqual(expectedEvents);

    expect(truth.counters.responsesPlanned).toBe(0);
    expect(truth.counters.aiAcceptedStages).toBe(3);
    expect(truth.counters.vacanciesProcessed).toBe(1);
    expect(truth.analytics.fitCapsuleAvailability).toBe(1);
    expect(truth.marketIntelligence.fitCapsulesListItems).toBe(1);
    expect(truth.marketIntelligence.marketDetailedAnalysisAvailable).toBe(true);
    expect(truth.companion.sessionHealthDetailedAvailable).toBe(true);
    const stage1JournalMessage = truth.journalEvents.find((event) => event.title === "DeepSeek Stage 1 принят")?.message ?? "";
    expect(stage1JournalMessage).toContain("route=ROUTE_GOOD");
    expect(stage1JournalMessage).toContain("fitCapsule=ok");
    expect(stage1JournalMessage).toContain("attempts=1");
    expect(stage1JournalMessage).toContain("role=Chrome MV3 automation role.");
    expect(truth.journalEvents.find((event) => event.title === "Пост-сессионный анализ начат")?.message).toContain("fit capsules=1");
    expect(truth.journalEvents.find((event) => event.title === "Market Intelligence готов")?.message).toContain("status=ready");
    expect(truth.journalEvents.find((event) => event.title === "Финальный отчет готов")?.message).toContain("status=ready");
    expect(truth.journalEvents.find((event) => event.title === "Сессия завершена")?.message).toContain("fit capsules=1");
    expect(truth.counters.durableUnitsTotal).toBeGreaterThan(0);
    expect(truth.counters.unresolvedDurableUnits).toBe(0);
  });

  it("continues Stage 1 when the optional company page cannot be read", async () => {
    const hh = createFakeHhPort();
    hh.collectCompany = async (command) => ({
      kind: "retryable_infrastructure_error",
      reason: "company_page_timeout",
      diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "low" },
    });

    const state = await runHappyPath(hh);

    expect(state.stage1?.route).toBe("ROUTE_GOOD");
    expect(state.currentCompanyContext).toMatchObject({ status: "unavailable", reason: "company_page_timeout" });
    expect(state.hhVacancyTerminals[0]?.companySnapshot).toBeUndefined();
  });
});
