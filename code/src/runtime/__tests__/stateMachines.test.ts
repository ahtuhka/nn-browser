import { describe, expect, it } from "vitest";
import { transitionSessionState } from "../workflow/SessionStateMachine";
import { transitionVacancyUnitState } from "../workflow/VacancyUnitStateMachine";
import { transitionResponseAttemptState } from "../workflow/ResponseAttemptStateMachine";

describe("explicit state machines", () => {
  it("models pause and restart as human commands", () => {
    expect(transitionSessionState("processing", "pause_requested")).toBe("paused_by_user");
    expect(transitionSessionState("processing", "restart_requested")).toBe("restarted_by_user");
  });

  it("keeps vacancy and response attempt states separate", () => {
    expect(transitionVacancyUnitState(undefined, "route_good")).toBe("route_good");
    expect(transitionResponseAttemptState(undefined, "preflight_blocked")).toBe("preflight_blocked");
  });
});
