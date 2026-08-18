import { describe, expect, it, vi } from "vitest";
import type { CandidateCrmStore, CandidateCrmEntityInput } from "./candidateCrmStore";
import {
  armCandidateCrmAutopilot,
  candidateCrmAutopilotErrorCode,
  classifyCandidateCrmAutopilotFailure,
  disarmCandidateCrmAutopilotAfterRestart,
  pauseCandidateCrmAutopilotByUser,
  readCandidateCrmAutopilotControl,
  readCandidateCrmConversationControl,
  readCandidateCrmOpportunityControl,
  recordCandidateCrmDeepSeekConsent,
  writeCandidateCrmAutopilotEnabled,
  writeCandidateCrmAutopilotMode,
} from "./candidateCrmAutopilotControl";

const CONSENT = {
  schemaVersion: 1 as const,
  confirmed: true as const,
  dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"] as const,
};

describe("Candidate CRM Autopilot control", () => {
  it("defers explicit offline and DNS failures without hiding timeout or certificate faults", () => {
    expect(candidateCrmAutopilotErrorCode(new Error("navigation failed: net::ERR_NAME_NOT_RESOLVED (-105)"))).toBe("err_name_not_resolved");
    expect(classifyCandidateCrmAutopilotFailure(new Error("navigation failed: net::ERR_NAME_NOT_RESOLVED (-105)"))).toMatchObject({ kind: "deferred", code: "err_name_not_resolved", retryAfterMs: 60_000 });
    expect(classifyCandidateCrmAutopilotFailure(new Error("ERR_INTERNET_DISCONNECTED"))).toMatchObject({ kind: "deferred", code: "err_internet_disconnected" });
    expect(classifyCandidateCrmAutopilotFailure(new Error("page_agent_timeout"))).toMatchObject({ kind: "retry" });
    expect(classifyCandidateCrmAutopilotFailure(new Error("net::ERR_CERT_DATE_INVALID (-201)"))).toMatchObject({ kind: "retry", code: "err_cert_date_invalid" });
  });
  it("persists a bounded DeepSeek consent receipt and keeps it through Pause and Resume", async () => {
    const { store, entities } = memoryStore();

    await writeCandidateCrmAutopilotEnabled(store, true, CONSENT);
    const active = await readCandidateCrmAutopilotControl(store);
    expect(active).toMatchObject({ mode: "automatic", enabled: true, armed: true, pauseReason: null });
    expect(active.deepSeekConsent).toMatchObject({ schemaVersion: 1, dataCategories: [...CONSENT.dataCategories] });
    expect(Date.parse(active.deepSeekConsent?.confirmedAt ?? "")).not.toBeNaN();

    await pauseCandidateCrmAutopilotByUser(store);
    expect(await readCandidateCrmAutopilotControl(store)).toMatchObject({ mode: "automatic", enabled: true, armed: false, pauseReason: "user_paused", deepSeekConsent: active.deepSeekConsent });

    await armCandidateCrmAutopilot(store);
    expect(await readCandidateCrmAutopilotControl(store)).toMatchObject({ mode: "automatic", enabled: true, armed: true, pauseReason: null, deepSeekConsent: active.deepSeekConsent });
    expect(entities.size).toBe(1);
  });

  it("records summary consent without arming or advancing the control epoch", async () => {
    const { store } = memoryStore();

    const before = await readCandidateCrmAutopilotControl(store);
    const after = await recordCandidateCrmDeepSeekConsent(store, CONSENT);

    expect(after).toMatchObject({ enabled: false, armed: false, controlEpoch: before.controlEpoch, pauseReason: "disabled" });
    expect(after.deepSeekConsent).toMatchObject({ schemaVersion: 1, dataCategories: [...CONSENT.dataCategories] });
    expect(await readCandidateCrmAutopilotControl(store)).toMatchObject({ enabled: false, armed: false, controlEpoch: before.controlEpoch, pauseReason: "disabled" });
  });

  it("treats a legacy disarmed control as restart recovery, not a user pause", async () => {
    const { store, entities } = memoryStore();
    entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current",
      entityType: "autopilot_settings",
      accountSpaceId: "global",
      observedAt: "2026-07-14T10:00:00.000Z",
      payload: { enabled: true, armed: false, controlEpoch: 4 },
    });

    expect(await readCandidateCrmAutopilotControl(store)).toMatchObject({ mode: "review", enabled: true, armed: false, pauseReason: "restart_requires_resume" });
  });

  it("migrates legacy enabled state to Review and preserves an explicit mode across Pause and Resume", async () => {
    const legacy = memoryStore();
    legacy.entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current", entityType: "autopilot_settings", accountSpaceId: "global", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { enabled: true, armed: true, controlEpoch: 4 },
    });
    expect(await readCandidateCrmAutopilotControl(legacy.store)).toMatchObject({ mode: "review", enabled: true, armed: true });

    const explicit = memoryStore();
    await writeCandidateCrmAutopilotMode(explicit.store, "review", CONSENT);
    await pauseCandidateCrmAutopilotByUser(explicit.store);
    await armCandidateCrmAutopilot(explicit.store);
    expect(await readCandidateCrmAutopilotControl(explicit.store)).toMatchObject({ mode: "review", enabled: true, armed: true, pauseReason: null });
  });

  it("never resumes a migrated Autopilot until DeepSeek transfer consent exists", async () => {
    const legacy = memoryStore();
    legacy.entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current", entityType: "autopilot_settings", accountSpaceId: "global", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { enabled: true, armed: false, controlEpoch: 4 },
    });

    await expect(armCandidateCrmAutopilot(legacy.store)).rejects.toThrow("candidate_crm_autopilot_consent_required");
    expect(await readCandidateCrmAutopilotControl(legacy.store)).toMatchObject({ mode: "review", armed: false, deepSeekConsent: null });
  });

  it("turns Off into a real disabled mode instead of a paused automatic run", async () => {
    const { store } = memoryStore();
    await writeCandidateCrmAutopilotMode(store, "automatic", CONSENT);
    await writeCandidateCrmAutopilotMode(store, "off");
    expect(await readCandidateCrmAutopilotControl(store)).toMatchObject({ mode: "off", enabled: false, armed: false, pauseReason: "disabled", deepSeekConsent: null });
  });

  it("preserves the typed system-suspend reason instead of presenting it as a restart", async () => {
    const { store, entities } = memoryStore();
    entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current",
      entityType: "autopilot_settings",
      accountSpaceId: "global",
      observedAt: "2026-07-14T10:00:00.000Z",
      payload: { enabled: true, armed: false, controlEpoch: 5, pauseReason: "system_suspend_requires_resume" },
    });

    expect(await readCandidateCrmAutopilotControl(store)).toMatchObject({ enabled: true, armed: false, pauseReason: "system_suspend_requires_resume" });
  });

  it("changes a previous sleep fence to restart recovery while preserving an explicit user pause", async () => {
    const suspended = memoryStore();
    suspended.entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current", entityType: "autopilot_settings", accountSpaceId: "global", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { enabled: true, armed: false, controlEpoch: 5, pauseReason: "system_suspend_requires_resume" },
    });
    await disarmCandidateCrmAutopilotAfterRestart(suspended.store);
    expect(await readCandidateCrmAutopilotControl(suspended.store)).toMatchObject({ armed: false, controlEpoch: 6, pauseReason: "restart_requires_resume" });

    const userPaused = memoryStore();
    userPaused.entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current", entityType: "autopilot_settings", accountSpaceId: "global", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { enabled: true, armed: false, controlEpoch: 5, pauseReason: "user_paused" },
    });
    await disarmCandidateCrmAutopilotAfterRestart(userPaused.store);
    expect(await readCandidateCrmAutopilotControl(userPaused.store)).toMatchObject({ armed: false, controlEpoch: 5, pauseReason: "user_paused" });
  });

  it("reads deterministic global, conversation, and opportunity controls by key", async () => {
    const { store, entities, readEntity, readEntities } = memoryStore();
    entities.set("global:autopilot_settings:current", {
      entityKey: "global:autopilot_settings:current", entityType: "autopilot_settings", accountSpaceId: "global", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { mode: "automatic", enabled: true, armed: true, controlEpoch: 7 },
    });
    entities.set("hh-1:conversation_autopilot:chat-42", {
      entityKey: "hh-1:conversation_autopilot:chat-42", entityType: "conversation_autopilot", accountSpaceId: "hh-1", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { chatId: "chat-42", enabled: false, revision: 3 },
    });
    entities.set("hh-1:opportunity:88:autopilot", {
      entityKey: "hh-1:opportunity:88:autopilot", entityType: "opportunity_autopilot", accountSpaceId: "hh-1", observedAt: "2026-07-14T10:00:00.000Z",
      payload: { opportunityId: "hh-1:opportunity:88", enabled: false, revision: 4 },
    });

    await expect(readCandidateCrmAutopilotControl(store)).resolves.toMatchObject({ controlEpoch: 7 });
    await expect(readCandidateCrmConversationControl(store, "hh-1", "chat-42")).resolves.toEqual({ enabled: false, revision: 3 });
    await expect(readCandidateCrmOpportunityControl(store, "hh-1", "hh-1:opportunity:88")).resolves.toEqual({ enabled: false, revision: 4 });

    expect(readEntity.mock.calls.map(([key]) => key)).toEqual([
      "global:autopilot_settings:current",
      "hh-1:conversation_autopilot:chat-42",
      "hh-1:opportunity:88:autopilot",
    ]);
    expect(readEntities).not.toHaveBeenCalled();
  });
});

function memoryStore(): { store: CandidateCrmStore; entities: Map<string, CandidateCrmEntityInput>; readEntity: ReturnType<typeof vi.fn>; readEntities: ReturnType<typeof vi.fn> } {
  const entities = new Map<string, CandidateCrmEntityInput>();
  const readEntity = vi.fn(async (entityKey: string) => entities.get(entityKey) ?? null);
  const readEntities = vi.fn(async (entityType?: CandidateCrmEntityInput["entityType"]) => [...entities.values()].filter((entity) => !entityType || entity.entityType === entityType));
  const store = {
    readEntity,
    readEntities,
    upsertEntities: vi.fn(async (items: CandidateCrmEntityInput[]) => { for (const item of items) entities.set(item.entityKey, item); }),
  } as unknown as CandidateCrmStore;
  return { store, entities, readEntity, readEntities };
}
