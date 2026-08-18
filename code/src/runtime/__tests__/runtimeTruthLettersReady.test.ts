import { describe, expect, it } from "vitest";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthProjection } from "../truth/buildRuntimeTruthProjection";
import type { HhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";

describe("Runtime truth lettersReady", () => {
  it("counts prepared cover letters across the whole session without double-counting the current vacancy", () => {
    const state = {
      ...createInitialRuntimeState("session_letters_ready", "2026-01-01T00:00:00.000Z"),
      queue: [
        vacancy("100"),
        vacancy("200"),
        vacancy("300"),
      ],
      queueCursor: 2,
      currentVacancy: {
        ...vacancy("300"),
        descriptionText: "Current vacancy",
        observedAt: "2026-01-01T00:03:00.000Z",
      },
      coverLetterText: "Current letter",
      plannedActions: [{
        actionId: "planned_300",
        type: "planned_hh_response_action",
        vacancyId: "300",
        coverLetterText: "Current letter",
        createdAt: "2026-01-01T00:03:00.000Z",
        submitAllowed: false,
      }],
      hhVacancyTerminals: [
        terminal("100", "First prepared letter"),
        terminal("200", "Second prepared letter"),
      ],
    } satisfies RuntimeState;

    const projection = buildRuntimeTruthProjection(state, "2026-01-01T00:04:00.000Z");

    expect(projection.analytics.lettersReady).toBe(3);
  });

  it("counts every terminal-before-AI vacancy in the session ledger", () => {
    const base = createInitialRuntimeState("session_terminal_before_ai", "2026-01-01T00:00:00.000Z");
    const state = {
      ...base,
      vacancyUnitState: "discovered" as const,
      hhVacancyTerminals: [
        { ...terminal("100", ""), sessionId: base.sessionId, terminalKind: "terminal_before_ai" as const },
        { ...terminal("200", ""), sessionId: base.sessionId, terminalKind: "terminal_before_ai" as const },
      ],
    } satisfies RuntimeState;

    expect(buildRuntimeTruthProjection(state, "2026-01-01T00:04:00.000Z").collection.terminalBeforeAi).toBe(2);
  });
});

function vacancy(vacancyId: string) {
  return {
    vacancyId,
    sourceId: "source_letters",
    sourceAttributionKey: `source_letters:${vacancyId}`,
    url: `https://hh.ru/vacancy/${vacancyId}`,
    title: `Role ${vacancyId}`,
    company: "Company",
  };
}

function terminal(vacancyId: string, coverLetterText: string): HhVacancyTerminalRecord {
  return {
    terminalRecordId: `terminal_${vacancyId}`,
    sessionId: "session_letters_ready",
    vacancyId,
    terminalKind: "letter_ready" as const,
    reasonCode: "letter_ready",
    recordedAt: "2026-01-01T00:02:00.000Z",
    evidenceRefs: [],
    route: "ROUTE_GOOD" as const,
    fitCapsule: { role: "Sales role.", match: "Candidate matches sales work.", mismatch: "No major mismatch is visible." },
    coverLetterText,
  };
}
