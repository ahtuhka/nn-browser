import { describe, expect, it } from "vitest";
import { isRunSessionLive, selectCommandRowContent, type SessionState } from "../../../interface/src/model/cockpitRuntimeViewProjection";
import { createCockpitUiState, reduceCockpitUiState, selectHelloGate } from "../../../interface/src/model/cockpitUiState";
import { createDefaultSettingsDialogState } from "../../../interface/external-surfaces/settings-dialog/settingsDialogModel";

/*
  Выбор режима работы блокируется ровно одним состоянием — живой сессией.

  Регрессия, ради которой этот тест написан: рядом с признаком «сессия жива»
  существовал собственный список состояний, он разошёлся с canStartFresh, и
  после завершённого прогона селектор режима переставал работать — выбранное
  значение уходило в черновик, а на экран возвращалось значение рантайма.
*/

/* Повторяет defaultControls из cockpitRuntimeViewProjection: он не экспортирован,
   а проверять надо именно соответствие состояний признаку. */
const RESUMABLE: SessionState[] = ["paused_by_user", "scheduled_wait", "limit_wait", "network_wait", "provider_unavailable_wait", "provider_blocked", "hh_blocked", "workspace_blocked", "permission_blocked", "parked_by_blocker"];
const PAUSABLE: SessionState[] = ["checking_resumes", "collecting", "processing", ...RESUMABLE.filter((state) => state !== "paused_by_user")];

const ALL_SESSION_STATES: SessionState[] = [
  "planned",
  "start_blocked",
  "checking_resumes",
  "collecting",
  "processing",
  "scheduled_wait",
  "limit_wait",
  "network_wait",
  "provider_unavailable_wait",
  "provider_blocked",
  "hh_blocked",
  "workspace_blocked",
  "permission_blocked",
  "parked_by_blocker",
  "paused_by_user",
  "restarted_by_user",
  "done",
  "done_with_unresolved_items",
  "failed_with_unresolved_action",
];

const controlsFor = (sessionState: SessionState) => ({
  canPause: PAUSABLE.includes(sessionState),
  canResume: RESUMABLE.includes(sessionState),
});

describe("run mode selection lock", () => {
  it("locks the mode while a session is running", () => {
    for (const sessionState of ["checking_resumes", "collecting", "processing"] as SessionState[]) {
      expect(isRunSessionLive(controlsFor(sessionState)), sessionState).toBe(true);
    }
  });

  it("locks the mode while a session is paused or waiting", () => {
    for (const sessionState of RESUMABLE) {
      expect(isRunSessionLive(controlsFor(sessionState)), sessionState).toBe(true);
    }
  });

  it("releases the mode once the session is finished", () => {
    for (const sessionState of ["done", "done_with_unresolved_items"] as SessionState[]) {
      expect(isRunSessionLive(controlsFor(sessionState)), sessionState).toBe(false);
    }
  });

  it("releases the mode when no session is running yet or it was reset or interrupted", () => {
    for (const sessionState of ["planned", "start_blocked", "restarted_by_user", "failed_with_unresolved_action"] as SessionState[]) {
      expect(isRunSessionLive(controlsFor(sessionState)), sessionState).toBe(false);
    }
  });

  it("classifies every session state, so a new one cannot slip through unreviewed", () => {
    const locked = ALL_SESSION_STATES.filter((sessionState) => isRunSessionLive(controlsFor(sessionState)));
    expect(locked.sort()).toEqual([
      "checking_resumes",
      "collecting",
      "hh_blocked",
      "limit_wait",
      "network_wait",
      "parked_by_blocker",
      "paused_by_user",
      "permission_blocked",
      "processing",
      "provider_blocked",
      "provider_unavailable_wait",
      "scheduled_wait",
      "workspace_blocked",
    ]);
    expect(ALL_SESSION_STATES.length - locked.length).toBe(6);
  });

  it("reads only the two live-session controls", () => {
    expect(isRunSessionLive({ canPause: false, canResume: false })).toBe(false);
    expect(isRunSessionLive({ canPause: true, canResume: false })).toBe(true);
    expect(isRunSessionLive({ canPause: false, canResume: true })).toBe(true);
  });
});

describe("command row content", () => {
  const row = (sessionState: SessionState) => selectCommandRowContent(sessionState, controlsFor(sessionState));

  it("shows the stage and the counter only while the work is running", () => {
    for (const sessionState of ["collecting", "processing", "checking_resumes", "paused_by_user", "limit_wait"] as SessionState[]) {
      expect(row(sessionState), sessionState).toMatchObject({ showStage: true, showProgress: true });
    }
  });

  it("says nothing after a session that finished cleanly", () => {
    expect(row("done")).toEqual({ showStage: false, showProgress: false, showRunMode: true });
  });

  it("keeps the stage and the counter when the session did not finish cleanly", () => {
    for (const sessionState of ["done_with_unresolved_items", "failed_with_unresolved_action"] as SessionState[]) {
      expect(row(sessionState), sessionState).toMatchObject({ showStage: true, showProgress: true });
    }
  });

  it("stays empty before the first run, except when the start itself is blocked", () => {
    expect(row("planned")).toEqual({ showStage: false, showProgress: false, showRunMode: true });
    expect(row("restarted_by_user")).toEqual({ showStage: false, showProgress: false, showRunMode: true });
    /* «Старт не готов» — единственное, что объясняет, почему нельзя начать. */
    expect(row("start_blocked")).toMatchObject({ showStage: true, showProgress: false });
  });

  it("hides the mode selector exactly while it is locked", () => {
    for (const sessionState of ALL_SESSION_STATES) {
      expect(row(sessionState).showRunMode, sessionState).toBe(!isRunSessionLive(controlsFor(sessionState)));
    }
  });

  it("classifies every session state, so a new one cannot slip through unreviewed", () => {
    const withStage = ALL_SESSION_STATES.filter((sessionState) => row(sessionState).showStage);
    const withProgress = ALL_SESSION_STATES.filter((sessionState) => row(sessionState).showProgress);
    expect(withStage.length).toBe(16);
    expect(withProgress.length).toBe(15);
    expect(ALL_SESSION_STATES.filter((sessionState) => !row(sessionState).showStage).sort()).toEqual(["done", "planned", "restarted_by_user"]);
  });
});

describe("run mode persistence", () => {
  it("writes the chosen mode into saved settings, not only into the draft", () => {
    const state = createCockpitUiState("runtime_connected");
    expect(state.settings.workMode.runMode).toBe("collect");

    const next = reduceCockpitUiState(state, { type: "draft_run_settings.set_run_mode", runMode: "collect_plus_process_plus_respond" });

    expect(next.draftRunSettings.runMode).toBe("collect_plus_process_plus_respond");
    expect(next.settings.workMode.runMode).toBe("collect_plus_process_plus_respond");
  });

  it("restores the saved mode on the next launch", () => {
    const stored = createDefaultSettingsDialogState();
    stored.workMode.runMode = "collect_plus_process";

    const relaunched = createCockpitUiState("runtime_connected", { settings: stored });

    expect(relaunched.draftRunSettings.runMode).toBe("collect_plus_process");
  });

  it("keeps the draft and the saved value in step when settings are saved", () => {
    const state = reduceCockpitUiState(
      createCockpitUiState("runtime_connected"),
      { type: "draft_run_settings.set_run_mode", runMode: "collect_plus_process" },
    );

    /* Сохранение настроек из диалога не должно откатывать выбранный режим. */
    const saved = reduceCockpitUiState(state, { type: "settings.save", settings: state.settings });

    expect(saved.draftRunSettings.runMode).toBe("collect_plus_process");
    expect(saved.settings.workMode.runMode).toBe("collect_plus_process");
  });

  it("persists the refusal to send data to the AI as collect-only", () => {
    const state = reduceCockpitUiState(
      createCockpitUiState("runtime_connected"),
      { type: "draft_run_settings.set_run_mode", runMode: "collect_plus_process_plus_respond" },
    );

    const declined = reduceCockpitUiState(state, { type: "ai_data_transfer_consent.decline" });

    expect(declined.draftRunSettings.runMode).toBe("collect");
    expect(declined.settings.workMode.runMode).toBe("collect");
  });

  it("keeps the fixture preview opening in the full mode", () => {
    expect(createCockpitUiState("fixture_preview").draftRunSettings.runMode).toBe("collect_plus_process_plus_respond");
  });

  it("does not treat a chosen mode as configured user data", () => {
    /* Режим намеренно не учитывается в settingsContainUserData: селектор всегда
       на виду в командной панели, и один клик по нему не должен пропускать
       первый запуск мимо приветственного экрана. */
    const fresh = createCockpitUiState("runtime_connected");
    expect(selectHelloGate(fresh)).toBe("hello_required");

    const chosen = reduceCockpitUiState(fresh, { type: "draft_run_settings.set_run_mode", runMode: "collect_plus_process_plus_respond" });

    expect(selectHelloGate(chosen)).toBe("hello_required");
  });
});
