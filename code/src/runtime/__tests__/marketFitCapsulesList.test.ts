import { describe, expect, it } from "vitest";
import { buildHhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import { buildFitCapsulesList } from "../market-intelligence/buildFitCapsulesList";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { renderMarketFinalAnalysisPrompt, renderMarketProfileVsMarketPrompt } from "../market-intelligence/renderMarketIntelligencePrompt";

describe("market fit capsule corpus", () => {
  it("builds a session-level fit capsule corpus from all terminal vacancies instead of current stage1 only", () => {
    const terminals = Array.from({ length: 1000 }, (_, index) => buildHhVacancyTerminalRecord({
      sessionId: "session_fit_corpus",
      vacancyId: `hh:${index + 1}`,
      terminalKind: index % 2 === 0 ? "route_bad" : "letter_ready",
      reasonCode: index % 2 === 0 ? "route_bad" : "letter_ready",
      recordedAt: `2026-01-01T00:${String(index % 60).padStart(2, "0")}:00.000Z`,
      evidenceRefs: [`answer_${index + 1}`],
      route: index % 2 === 0 ? "ROUTE_BAD" : "ROUTE_GOOD",
      fitCapsule: {
        role: `Role ${index + 1}`,
        match: "Candidate matches MV3 automation.",
        mismatch: index % 2 === 0 ? "Terms mismatch." : "No major mismatch is visible.",
      },
    }));
    const state = {
      ...createInitialRuntimeState("session_fit_corpus"),
      hhVacancyTerminals: terminals,
      stage1: {
        route: "ROUTE_GOOD" as const,
        fitCapsule: { diagnostic: "fit_capsule_missing" },
      },
      currentVacancy: { vacancyId: "hh:1001", sourceId: "source", url: "https://hh.ru/vacancy/1001", title: "Current", descriptionText: "", observedAt: "2026-01-01T00:00:00.000Z" },
    };

    const list = buildFitCapsulesList(state, "2026-01-01T01:00:00.000Z");

    expect(list.items).toHaveLength(1001);
    expect(list.items[0]).toMatchObject({ vacancyId: "hh:1", route: "ROUTE_BAD", sourceRef: terminals[0].terminalRecordId, fitCapsule: { routeLabel: "вакансия плохая" } });
    expect(list.items.at(-1)).toMatchObject({ vacancyId: "hh:1001", route: "ROUTE_GOOD", sourceRef: "runtime_current_stage1", fitCapsule: { routeLabel: "вакансия хорошая" } });
  });

  it("renders the accumulated fit capsule corpus into the market final-analysis prompt", async () => {
    const state = createInitialRuntimeState("session_market_prompt");
    const fitCapsulesList = buildFitCapsulesList({
      ...state,
      hhVacancyTerminals: [
        buildHhVacancyTerminalRecord({
          sessionId: state.sessionId,
          vacancyId: "hh:1",
          terminalKind: "route_bad",
          reasonCode: "route_bad",
          recordedAt: "2026-01-01T00:00:00.000Z",
          evidenceRefs: ["answer_1"],
          route: "ROUTE_BAD",
          fitCapsule: {
            role: "Office-only SMM role.",
            match: "No useful match is visible.",
            mismatch: "Candidate wants remote sales leadership while the role asks for SMM content production.",
          },
        }),
      ],
    }, "2026-01-01T00:01:00.000Z");

    const prompt = await renderMarketFinalAnalysisPrompt({
      ...state,
      marketIntelligenceState: { ...state.marketIntelligenceState, fitCapsulesList },
    });

    expect(prompt.disabledReason).toBeUndefined();
    expect(prompt.text).toContain("FIT_CAPSULE_ROUTE_SUMMARY");
    expect(prompt.text).toContain("TOTAL: 1");
    expect(prompt.text).toContain("BAD: 1");
    expect(prompt.text).toContain("GOOD_OR_MEH_PERCENT: 0%");
    expect(prompt.text).toContain("SEARCH_RELEVANCE_MODE: search_diagnostics_first");
    expect(prompt.text).toContain("VACANCY_ID: hh:1");
    expect(prompt.text).toContain("ROUTE: вакансия плохая");
    expect(prompt.text).toContain("ROLE: Office-only SMM role.");
    expect(prompt.text).toContain("MISMATCH: Candidate wants remote sales leadership");
  });

  it("asks the profile-vs-market report for plain markdown without service markers", async () => {
    const prompt = await renderMarketProfileVsMarketPrompt(createInitialRuntimeState("session_market_profile_prompt"));

    expect(prompt.disabledReason).toBeUndefined();
    expect(prompt.text).toContain("Markdown");
    expect(prompt.text).toContain("Ядро рынка");
    // Прежние маркеры и XML-разметка теряли отчёт целиком от любой мелочи.
    expect(prompt.text).not.toContain("MARKET_DETAILED_ANALYSIS_START");
    expect(prompt.text).not.toContain("MARKET_SHORT_PREVIEW_START");
    expect(prompt.text).not.toContain("<market_report>");
  });
});
