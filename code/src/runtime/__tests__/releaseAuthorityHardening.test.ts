import { describe, expect, it } from "vitest";
import type { SessionSnapshot } from "../../domain/session/SessionSnapshot";
import { isCapabilityEnabled, setCapabilityFlag } from "../capability/capabilityFlags";
import { startOrResume } from "../commands/startOrResume";
import type { RuntimeCommandEnvelope, StartOrResumePayload } from "../contracts/RuntimeCommandEnvelope";
import { createInitialRuntimeState, type RuntimeState } from "../state/RuntimeState";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { testFitContract } from "./fitContractTestFixture";

const at = "2026-01-01T00:00:00.000Z";

describe("runtime start authority", () => {
  it("does not restore response-submit authority without an engineering release artifact", () => {
    const state = fullResponseReleaseReadyState("legacy_start");
    const legacy = { ...state, releaseCapabilityFlags: undefined } as unknown as RuntimeState;

    const next = startOrResume(legacy, startCommand(legacy.sessionId));

    expect(next.sessionState).toBe("collecting");
    expect(next.events.at(-1)?.type).toBe("SESSION_STARTED");
    expect(isCapabilityEnabled(next.capabilityFlags, "cap.response_submit.enabled")).toBe(false);
  });

  it("resumes a persisted user session without an engineering release artifact", () => {
    const state = {
      ...fullResponseReleaseReadyState("legacy_resume"),
      releaseCapabilityFlags: undefined,
      sessionState: "paused_by_user" as const,
      mode: "collect_plus_process_plus_respond" as const,
    } as unknown as RuntimeState;

    const next = startOrResume(state, { ...startCommand(state.sessionId), payload: {} });

    expect(next.sessionState).toBe("collecting");
    expect(next.events.at(-1)?.type).toBe(RUNTIME_EVENT_TYPES.sessionResumed);
    expect(isCapabilityEnabled(next.capabilityFlags, "cap.response_submit.enabled")).toBe(false);
  });

  it("blocks a new AI session without a confirmed contract but keeps collect mode available", () => {
    const aiState = fullResponseReleaseReadyState("missing_contract");
    const aiCommand = startCommand(aiState.sessionId);
    aiCommand.payload.sessionSnapshot = { ...aiCommand.payload.sessionSnapshot!, fitContract: undefined };
    const blocked = startOrResume(aiState, aiCommand);
    expect(blocked.events.at(-1)?.payload.reason).toBe("fit_contract_missing");

    const collectState = createInitialRuntimeState("collect_without_contract");
    const collectSnapshot = { ...sessionSnapshot(collectState.sessionId, "collect"), fitContract: undefined };
    const started = startOrResume(collectState, {
      ...startCommand(collectState.sessionId),
      payload: {
        mode: "collect",
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: collectSnapshot,
      },
    });
    expect(started.events.at(-1)?.type).toBe(RUNTIME_EVENT_TYPES.sessionStarted);
  });

  it("freezes the confirmed contract at the start boundary", () => {
    const state = fullResponseReleaseReadyState("frozen_contract");
    const command = startCommand(state.sessionId);
    const started = startOrResume(state, command);
    command.payload.sessionSnapshot!.fitContract!.checks[0]!.criterion = "Changed after start";
    command.payload.sessionSnapshot!.fitContract!.params.injected = "later";

    expect(started.sessionSnapshot?.fitContract?.checks[0]?.criterion).not.toBe("Changed after start");
    expect(started.sessionSnapshot?.fitContract?.params).not.toHaveProperty("injected");
  });

  it.each([
    { consent: "false", preview: true, reason: "external_ai_consent_missing" },
    { consent: true, preview: "false", reason: "final_selected_settings_preview_missing" },
  ])("rejects non-boolean snapshot authority facts", ({ consent, preview, reason }) => {
    const state = fullResponseReleaseReadyState(`malformed_${reason}`);
    const next = startOrResume(state, {
      ...startCommand(state.sessionId),
      payload: {
        snapshot: {
          runMode: "collect_plus_process_plus_respond",
          aiDataTransferConsentAccepted: consent,
          finalSelectedSettingsPreviewAccepted: preview,
          sessionPlan: { planId: "plan", sources: [] },
          candidateProfile: completeProfile(),
        },
      },
    });

    expect(next.sessionState).toBe("start_blocked");
    expect(next.events.at(-1)?.payload.reason).toBe(reason);
  });

  it("rejects a preview snapshot for a different mode", () => {
    const state = fullResponseReleaseReadyState("mode_mismatch");
    const next = startOrResume(state, {
      ...startCommand(state.sessionId),
      payload: {
        mode: "collect_plus_process_plus_respond",
        externalAiConsentAccepted: true,
        candidateProfileContextAccepted: true,
        finalSelectedSettingsPreviewAccepted: true,
        sessionSnapshot: sessionSnapshot(state.sessionId, "collect"),
      },
    });

    expect(next.sessionState).toBe("start_blocked");
    expect(next.events.at(-1)?.payload.reason).toBe("session_snapshot_mode_mismatch");
  });

  it.each([
    { readiness: "not_ready" as const, evidenceRefs: ["acceptance:submit"], updatedAt: at, disabledReason: undefined },
    { readiness: "ready_for_full_response" as const, evidenceRefs: [], updatedAt: at, disabledReason: undefined },
    { readiness: "ready_for_full_response" as const, evidenceRefs: ["acceptance:submit"], updatedAt: "not-a-timestamp", disabledReason: undefined },
    { readiness: "ready_for_full_response" as const, evidenceRefs: ["acceptance:submit"], updatedAt: at, disabledReason: "still_disabled" },
  ])("does not treat a semantically invalid enabled flag as authority", (invalid) => {
    expect(isCapabilityEnabled([{
      name: "cap.response_submit.enabled",
      enabled: true,
      ...invalid,
    }], "cap.response_submit.enabled")).toBe(false);
  });

  it("drops an unrecognized persisted fit-capsule label at the start boundary", () => {
    const state = fullResponseReleaseReadyState("invalid_prior_route_label");
    const next = startOrResume(state, {
      ...startCommand(state.sessionId),
      payload: {
        snapshot: {
          runMode: "collect_plus_process_plus_respond",
          aiDataTransferConsentAccepted: true,
          finalSelectedSettingsPreviewAccepted: true,
          sessionPlan: { planId: "plan", sources: [] },
          candidateProfile: completeProfile(),
          priorVacancyWork: [{
            vacancyId: "700",
            disposition: "reusable",
            recordedAt: at,
            sourceEvaluationId: "evaluation-700",
            artifacts: { route: "ROUTE_GOOD", fitCapsule: { routeLabel: "looks good" } },
          }],
        },
      },
    });

    expect(next.sessionSnapshot?.priorVacancyWork?.[0]?.artifacts?.fitCapsule?.routeLabel).toBeUndefined();
  });
});

function fullResponseReleaseReadyState(sessionId: string): RuntimeState {
  const state = createInitialRuntimeState(sessionId, at);
  const collect = setCapabilityFlag(state.releaseCapabilityFlags, "cap.collect.enabled", true, "ready_for_collect", at, ["acceptance:collect"]);
  const ai = setCapabilityFlag(collect, "cap.ai_processing.enabled", true, "ready_for_ai_processing", at, ["acceptance:ai"]);
  const releaseCapabilityFlags = setCapabilityFlag(ai, "cap.response_submit.enabled", true, "ready_for_full_response", at, ["acceptance:submit"]);
  return { ...state, releaseCapabilityFlags, capabilityFlags: releaseCapabilityFlags };
}

function startCommand(sessionId: string): RuntimeCommandEnvelope<StartOrResumePayload> {
  return {
    commandId: "start_or_resume",
    commandInstanceId: `cmd_${sessionId}`,
    sessionId,
    issuedAt: at,
    payload: {
      mode: "collect_plus_process_plus_respond",
      externalAiConsentAccepted: true,
      candidateProfileContextAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
      sessionSnapshot: sessionSnapshot(sessionId, "collect_plus_process_plus_respond"),
    },
  };
}

function sessionSnapshot(sessionId: string, mode: SessionSnapshot["mode"]): SessionSnapshot {
  return {
    sessionSnapshotId: `snapshot_${sessionId}`,
    sessionId,
    mode,
    sessionPlan: {
      planId: `plan_${sessionId}`,
      name: "Plan",
      launchKind: "current_context",
      sources: [],
      validationSummary: {},
      sourceStats: {},
      createdAt: at,
      updatedAt: at,
    },
    candidateProfile: { candidateProfileId: `profile_${sessionId}`, ...completeProfile(), updatedAt: at },
    fitContract: testFitContract(),
    createdAt: at,
    sourceOfTruthEventSeq: 0,
    aiDataTransferConsentAccepted: true,
    finalSelectedSettingsPreviewAccepted: true,
  };
}

function completeProfile() {
  return {
    searchStrategy: "B2B roles",
    marketOffer: "Build systems",
    desiredPrice: "300k",
    stopFactors: "Gambling",
    contacts: "candidate@example.com",
    coverLetterStylePreferences: null,
  };
}
