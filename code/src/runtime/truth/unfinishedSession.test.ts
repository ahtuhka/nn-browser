import { describe, expect, it } from "vitest";
import type { RuntimeState } from "../state/RuntimeState";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthProjection } from "./buildRuntimeTruthProjection";
import { startOrResume } from "../commands/startOrResume";

function sessionWith(patch: Partial<RuntimeState>): RuntimeState {
  const base = createInitialRuntimeState("session_unfinished");
  return {
    ...base,
    queueFreeze: { frozenAt: "2026-08-04T21:00:00.000Z", queueLength: 3, sourceStats: [], excludedCandidates: [] },
    queue: [0, 1, 2].map((index) => ({
      vacancyId: `vacancy_${index}`,
      url: `https://hh.ru/vacancy/${index}`,
      title: `Вакансия ${index}`,
      companyName: "Компания",
    })),
    ...patch,
  } as unknown as RuntimeState;
}

describe("незавершенная сессия", () => {
  it("после выключения браузера предлагает продолжить, а не начать заново", () => {
    const controls = buildRuntimeTruthProjection(
      sessionWith({ sessionState: "paused_by_user" }),
      "2026-08-05T00:00:00.000Z",
    ).controls;

    expect(controls.canResume).toBe(true);
    expect(controls.canStartFresh).toBe(false);
  });

  it("продолжение замороженной очереди идет в обработку, а не в новый сбор", () => {
    // Раньше снятая с паузы сессия объявляла себя сбором вакансий, хотя очередь
    // была заморожена еще вчера, и в панели это читалось как начало с нуля.
    const resumed = startOrResume(sessionWith({ sessionState: "paused_by_user" }), {
      commandId: "start_or_resume",
      issuedAt: "2026-08-05T00:05:00.000Z",
      payload: {},
    } as Parameters<typeof startOrResume>[1]);

    expect(resumed.sessionState).toBe("processing");
    expect(resumed.queue).toHaveLength(3);
    expect(resumed.queueFreeze).toBeDefined();
  });

  it("без замороженной очереди продолжение по-прежнему начинает сбор", () => {
    const resumed = startOrResume(
      sessionWith({ sessionState: "paused_by_user", queueFreeze: undefined, queue: [] }),
      { commandId: "start_or_resume", issuedAt: "2026-08-05T00:05:00.000Z", payload: {} } as Parameters<typeof startOrResume>[1],
    );

    expect(resumed.sessionState).toBe("collecting");
  });

  it("остановленная сессия с непройденной очередью узнается по работе, а не по ярлыку", () => {
    // Именно так выглядела живая сессия: 144 вакансии из 1427 обработаны, работа
    // остановилась — а кнопка предлагала начать заново поверх оставшихся 1283.
    const controls = buildRuntimeTruthProjection(
      sessionWith({ sessionState: "failed_with_unresolved_action" }),
      "2026-08-05T00:00:00.000Z",
    ).controls;

    expect(controls.canResume).toBe(true);
    expect(controls.canStartFresh).toBe(false);
  });

  it("работающую сессию не предлагают продолжить: она и так идет", () => {
    const controls = buildRuntimeTruthProjection(
      sessionWith({ sessionState: "processing" }),
      "2026-08-05T00:00:00.000Z",
    ).controls;

    expect(controls.canResume).toBe(false);
    expect(controls.canPause).toBe(true);
  });

  it("сессия, где все вакансии обработаны, законченная: можно начинать новую", () => {
    const base = sessionWith({ sessionState: "done" });
    const controls = buildRuntimeTruthProjection({
      ...base,
      hhVacancyTerminals: base.queue.map((vacancy, index) => ({
        terminalRecordId: `terminal_${index}`,
        sessionId: base.sessionId,
        vacancyId: vacancy.vacancyId,
        terminalKind: "route_bad",
        reasonCode: "route_bad",
        recordedAt: "2026-08-04T22:00:00.000Z",
        evidenceRefs: [],
      })),
    } as unknown as RuntimeState, "2026-08-05T00:00:00.000Z").controls;

    expect(controls.canStartFresh).toBe(true);
    expect(controls.canResume).toBe(false);
  });
});
