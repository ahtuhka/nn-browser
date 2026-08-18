import { describe, expect, it } from "vitest";
import type { RuntimeState } from "../state/RuntimeState";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthProjection } from "./buildRuntimeTruthProjection";
import { startOrResume } from "../commands/startOrResume";

function controlsFor(sessionState: RuntimeState["sessionState"]) {
  return buildRuntimeTruthProjection({
    ...createInitialRuntimeState(`session_after_failure_${sessionState}`),
    sessionState,
  }, "2026-08-05T00:00:00.000Z").controls;
}

describe("сорванная сессия продолжается, а не начинается заново", () => {
  it("кнопка предлагает продолжить ту же сессию", () => {
    // Раньше это состояние не попадало ни в один список: кнопка гасла насовсем
    // с подписью «Команда сейчас недоступна», и выйти можно было только сбросом.
    const controls = controlsFor("failed_with_unresolved_action");

    expect(controls.canResume).toBe(true);
    expect(controls.canStartFresh).toBe(false);
    expect(controls.disabledReason).toBeUndefined();
  });

  it("команда продолжения возвращает ту же сессию в работу", () => {
    const base = createInitialRuntimeState("session_after_failure_resume");
    const failed = { ...base, sessionState: "failed_with_unresolved_action" } as RuntimeState;
    const next = startOrResume(failed, {
      commandId: "start_or_resume",
      issuedAt: "2026-08-05T00:10:00.000Z",
      payload: {},
    } as Parameters<typeof startOrResume>[1]);

    expect(next.sessionId).toBe(failed.sessionId);
    expect(next.sessionState).toBe("processing");
  });

  it("сброс остается отдельным решением человека", () => {
    expect(controlsFor("failed_with_unresolved_action").canRestart).toBe(true);
    expect(controlsFor("done_with_unresolved_items").canStartFresh).toBe(true);
    expect(controlsFor("processing").canStartFresh).toBe(false);
  });
});
