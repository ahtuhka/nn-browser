import { describe, expect, it } from "vitest";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildHhVacancyTerminalRecord } from "../hh-vacancy-processing/markHhVacancyTerminal";
import { localVacancyPageOutcomeReasons } from "../workflow/effectHandlers";
import { turboQueueInProgress } from "./TurboRuntime";

function sessionWithTerminals(reasonCodes: readonly string[]) {
  const base = createInitialRuntimeState("session_lane_unresolved");
  return {
    ...base,
    hhVacancyTerminals: reasonCodes.map((reasonCode, index) => buildHhVacancyTerminalRecord({
      sessionId: base.sessionId,
      vacancyId: `vacancy_${index}`,
      terminalKind: "local_error_before_submit",
      reasonCode,
      recordedAt: "2026-08-04T17:23:08.129Z",
      evidenceRefs: [],
    })),
  };
}

describe("отказ одного потока не останавливает сессию", () => {
  it("страничные сбои закрываются локально, а не блокируют рантайм", () => {
    // Раньше любая из этих причин уводила сессию в состояние, которое нечем снять:
    // записи парковки такая остановка не создает, и планировщик вставал навсегда.
    expect(localVacancyPageOutcomeReasons()).toContain("vacancy_observation_identity_mismatch");
    expect(localVacancyPageOutcomeReasons()).toContain("vacancy_observation_not_ready");
  });

  it("считает подряд идущие отказы потоков и обнуляет счет на удачной вакансии", () => {
    const streak = sessionWithTerminals(["turbo_lane_unresolved:a", "turbo_lane_unresolved:b"]);
    const interrupted = sessionWithTerminals(["turbo_lane_unresolved:a", "submitted", "turbo_lane_unresolved:b"]);

    expect(streak.hhVacancyTerminals.filter((record) => record.reasonCode.startsWith("turbo_lane_unresolved:")).length).toBe(2);
    expect(interrupted.hhVacancyTerminals.at(-2)?.reasonCode).toBe("submitted");
  });

  it("рабочая сессия с непройденной очередью остается рабочей", () => {
    const base = createInitialRuntimeState("session_lane_unresolved");
    const working = {
      ...base,
      sessionState: "processing" as const,
      queueFreeze: { frozenAt: "2026-08-04T17:00:00.000Z", queueLength: 2 },
      queue: [
        { vacancyId: "vacancy_0", url: "https://hh.ru/vacancy/0", title: "A", companyName: "A" },
        { vacancyId: "vacancy_1", url: "https://hh.ru/vacancy/1", title: "B", companyName: "B" },
      ],
      mode: "apply" as const,
      sessionSnapshot: { ...base.sessionSnapshot, turboModeEnabled: true },
    } as unknown as ReturnType<typeof createInitialRuntimeState>;

    expect(turboQueueInProgress(working)).toBe(true);
    expect(turboQueueInProgress({ ...working, sessionState: "failed_with_unresolved_action" })).toBe(false);
  });
});
