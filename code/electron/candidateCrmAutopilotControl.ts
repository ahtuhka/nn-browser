import { randomUUID } from "node:crypto";
import type { CandidateCrmAutopilotPauseReason } from "../src/domain/candidate-crm/CandidateCrmSnapshot";
import { CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES, type CandidateCrmAutopilotConsent, type CandidateCrmAutopilotDataCategory, type CandidateCrmAutopilotMode } from "../src/desktop/contracts";
import type { CandidateCrmStore, CandidateCrmEntityInput } from "./candidateCrmStore";
import type { CandidateCrmAutopilotRunEvent } from "../src/domain/candidate-crm/CandidateCrmSnapshot";

export const CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY = "global:autopilot_settings:current";

export type CandidateCrmAutopilotControl = {
  mode: CandidateCrmAutopilotMode;
  enabled: boolean;
  armed: boolean;
  controlEpoch: number;
  pauseReason: "disabled" | "restart_requires_resume" | "system_suspend_requires_resume" | "user_paused" | null;
  deepSeekConsent: CandidateCrmDeepSeekConsentReceipt | null;
};

export type CandidateCrmDeepSeekConsentReceipt = {
  schemaVersion: 1;
  dataCategories: readonly CandidateCrmAutopilotDataCategory[];
  confirmedAt: string;
};

export type CandidateCrmConversationControl = {
  enabled: boolean;
  revision: number;
};

export type CandidateCrmOpportunityControl = {
  enabled: boolean;
  revision: number;
};

export type CandidateCrmAutopilotFailureClass =
  | { kind: "control"; code: string }
  | { kind: "deferred"; code: string; retryAfterMs: number }
  | { kind: "needs_help"; code: string }
  | { kind: "retry"; code: string; retryAfterMs: number };

export async function readCandidateCrmAutopilotControl(store: CandidateCrmStore): Promise<CandidateCrmAutopilotControl> {
  const entity = await readKnownEntity(store, CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY, "autopilot_settings");
  const mode: CandidateCrmAutopilotMode = entity?.payload.mode === "off" || entity?.payload.mode === "review" || entity?.payload.mode === "automatic"
    ? entity.payload.mode
    : entity?.payload.enabled === true ? "review" : "off";
  const enabled = mode !== "off";
  const armed = enabled && entity?.payload.armed !== false;
  return {
    mode,
    enabled,
    armed,
    controlEpoch: nonnegativeInteger(entity?.payload.controlEpoch, 0),
    pauseReason: !enabled
      ? "disabled"
      : armed
        ? null
        : entity?.payload.pauseReason === "user_paused" || entity?.payload.pauseReason === "system_suspend_requires_resume"
          ? entity.payload.pauseReason
          : "restart_requires_resume",
    deepSeekConsent: parseDeepSeekConsentReceipt(entity?.payload.deepSeekConsent),
  };
}

export async function recordCandidateCrmDeepSeekConsent(store: CandidateCrmStore, consent: CandidateCrmAutopilotConsent): Promise<CandidateCrmAutopilotControl> {
  const current = await readCandidateCrmAutopilotControl(store);
  const updatedAt = new Date().toISOString();
  const deepSeekConsent = consentReceipt(consent, updatedAt);
  if (!deepSeekConsent) throw new Error("candidate_crm_summary_consent_invalid");
  await store.upsertEntities([{
    entityKey: CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY,
    entityType: "autopilot_settings",
    accountSpaceId: "global",
    observedAt: updatedAt,
    payload: { ...current, deepSeekConsent, updatedAt },
  }]);
  return { ...current, deepSeekConsent };
}

export async function writeCandidateCrmAutopilotEnabled(store: CandidateCrmStore, enabled: boolean, consent?: CandidateCrmAutopilotConsent): Promise<CandidateCrmAutopilotControl> {
  return writeCandidateCrmAutopilotMode(store, enabled ? "automatic" : "off", consent);
}

export async function writeCandidateCrmAutopilotMode(store: CandidateCrmStore, mode: CandidateCrmAutopilotMode, consent?: CandidateCrmAutopilotConsent): Promise<CandidateCrmAutopilotControl> {
  const current = await readCandidateCrmAutopilotControl(store);
  const enabled = mode !== "off";
  const controlEpoch = current.controlEpoch >= Number.MAX_SAFE_INTEGER ? 1 : current.controlEpoch + 1;
  const updatedAt = new Date().toISOString();
  const deepSeekConsent = enabled ? consentReceipt(consent, updatedAt) ?? current.deepSeekConsent : null;
  await store.upsertEntities([{
    entityKey: CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY,
    entityType: "autopilot_settings",
    accountSpaceId: "global",
    observedAt: updatedAt,
    payload: { mode, enabled, armed: enabled, controlEpoch, pauseReason: null, deepSeekConsent, updatedAt },
  }]);
  return { mode, enabled, armed: enabled, controlEpoch, pauseReason: enabled ? null : "disabled", deepSeekConsent };
}

export async function pauseCandidateCrmAutopilotByUser(store: CandidateCrmStore): Promise<CandidateCrmAutopilotControl> {
  const current = await readCandidateCrmAutopilotControl(store);
  if (!current.enabled || !current.armed) return current;
  const updatedAt = new Date().toISOString();
  const controlEpoch = current.controlEpoch >= Number.MAX_SAFE_INTEGER ? 1 : current.controlEpoch + 1;
  await store.upsertEntities([{
    entityKey: CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY,
    entityType: "autopilot_settings",
    accountSpaceId: "global",
    observedAt: updatedAt,
    payload: { mode: current.mode, enabled: true, armed: false, controlEpoch, pauseReason: "user_paused", deepSeekConsent: current.deepSeekConsent, updatedAt },
  }]);
  return { ...current, armed: false, controlEpoch, pauseReason: "user_paused" };
}

export async function disarmCandidateCrmAutopilotAfterRestart(store: CandidateCrmStore): Promise<CandidateCrmAutopilotControl> {
  return disarmCandidateCrmAutopilot(store, "restart_requires_resume");
}

export async function disarmCandidateCrmAutopilotAfterSystemSuspend(store: CandidateCrmStore): Promise<CandidateCrmAutopilotControl> {
  return disarmCandidateCrmAutopilot(store, "system_suspend_requires_resume");
}

async function disarmCandidateCrmAutopilot(store: CandidateCrmStore, pauseReason: "restart_requires_resume" | "system_suspend_requires_resume"): Promise<CandidateCrmAutopilotControl> {
  const current = await readCandidateCrmAutopilotControl(store);
  if (!current.enabled || (!current.armed && (current.pauseReason === "user_paused" || current.pauseReason === pauseReason || current.pauseReason === "restart_requires_resume"))) return current;
  const updatedAt = new Date().toISOString();
  const controlEpoch = current.controlEpoch >= Number.MAX_SAFE_INTEGER ? 1 : current.controlEpoch + 1;
  await store.upsertEntities([{
    entityKey: CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY,
    entityType: "autopilot_settings",
    accountSpaceId: "global",
    observedAt: updatedAt,
    payload: { mode: current.mode, enabled: true, armed: false, controlEpoch, pauseReason, deepSeekConsent: current.deepSeekConsent, updatedAt },
  }]);
  return { ...current, armed: false, controlEpoch, pauseReason };
}

export async function armCandidateCrmAutopilot(store: CandidateCrmStore): Promise<CandidateCrmAutopilotControl> {
  const current = await readCandidateCrmAutopilotControl(store);
  if (!current.enabled) throw new Error("candidate_crm_autopilot_disabled");
  if (!current.deepSeekConsent) throw new Error("candidate_crm_autopilot_consent_required");
  const updatedAt = new Date().toISOString();
  const controlEpoch = current.controlEpoch >= Number.MAX_SAFE_INTEGER ? 1 : current.controlEpoch + 1;
  await store.upsertEntities([{
    entityKey: CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY,
    entityType: "autopilot_settings",
    accountSpaceId: "global",
    observedAt: updatedAt,
    payload: { mode: current.mode, enabled: true, armed: true, controlEpoch, pauseReason: null, deepSeekConsent: current.deepSeekConsent, updatedAt },
  }]);
  return { ...current, armed: true, controlEpoch, pauseReason: null };
}

export async function invalidateCandidateCrmAutopilotLeases(store: CandidateCrmStore): Promise<CandidateCrmAutopilotControl> {
  const current = await readCandidateCrmAutopilotControl(store);
  const controlEpoch = current.controlEpoch >= Number.MAX_SAFE_INTEGER ? 1 : current.controlEpoch + 1;
  const updatedAt = new Date().toISOString();
  await store.upsertEntities([{
    entityKey: CANDIDATE_CRM_AUTOPILOT_SETTINGS_KEY,
    entityType: "autopilot_settings",
    accountSpaceId: "global",
    observedAt: updatedAt,
    payload: { mode: current.mode, enabled: current.enabled, armed: current.armed, controlEpoch, pauseReason: current.pauseReason, deepSeekConsent: current.deepSeekConsent, updatedAt },
  }]);
  return { ...current, controlEpoch };
}

export async function readCandidateCrmConversationControl(
  store: CandidateCrmStore,
  accountSpaceId: string,
  chatId: string,
): Promise<CandidateCrmConversationControl> {
  const candidate = await readKnownEntity(store, `${accountSpaceId}:conversation_autopilot:${chatId}`, "conversation_autopilot");
  const entity = candidate?.accountSpaceId === accountSpaceId && candidate.payload.chatId === chatId ? candidate : null;
  return {
    enabled: entity?.payload.enabled !== false,
    revision: nonnegativeInteger(entity?.payload.revision, 0),
  };
}

export async function writeCandidateCrmConversationControl(
  store: CandidateCrmStore,
  conversationId: string,
  accountSpaceId: string,
  chatId: string,
  enabled: boolean,
): Promise<CandidateCrmConversationControl> {
  const current = await readCandidateCrmConversationControl(store, accountSpaceId, chatId);
  const revision = current.revision >= Number.MAX_SAFE_INTEGER ? 1 : current.revision + 1;
  const updatedAt = new Date().toISOString();
  const entity: CandidateCrmEntityInput = {
    entityKey: `${accountSpaceId}:conversation_autopilot:${chatId}`,
    entityType: "conversation_autopilot",
    accountSpaceId,
    observedAt: updatedAt,
    payload: { conversationId, chatId, enabled, revision, updatedAt },
  };
  await store.upsertEntities([entity]);
  return { enabled, revision };
}

export async function readCandidateCrmOpportunityControl(
  store: CandidateCrmStore,
  accountSpaceId: string,
  opportunityId: string | null,
): Promise<CandidateCrmOpportunityControl> {
  if (!opportunityId) return { enabled: true, revision: 0 };
  const candidate = await readKnownEntity(store, `${opportunityId}:autopilot`, "opportunity_autopilot");
  const entity = candidate?.accountSpaceId === accountSpaceId && candidate.payload.opportunityId === opportunityId ? candidate : null;
  return {
    enabled: entity?.payload.enabled !== false,
    revision: nonnegativeInteger(entity?.payload.revision, 0),
  };
}

async function readKnownEntity(
  store: CandidateCrmStore,
  entityKey: string,
  entityType: CandidateCrmEntityInput["entityType"],
): Promise<Awaited<ReturnType<CandidateCrmStore["readEntity"]>>> {
  const direct = (store as unknown as { readEntity?: CandidateCrmStore["readEntity"] }).readEntity;
  if (typeof direct === "function") {
    const entity = await direct.call(store, entityKey);
    return entity?.entityKey === entityKey && entity.entityType === entityType ? entity : null;
  }
  return (await store.readEntities(entityType)).find((entity) => entity.entityKey === entityKey) ?? null;
}

export async function writeCandidateCrmOpportunityControl(
  store: CandidateCrmStore,
  opportunityId: string,
  accountSpaceId: string,
  enabled: boolean,
): Promise<CandidateCrmOpportunityControl> {
  if (!opportunityId || opportunityId.length > 480 || /[\u0000-\u001f\u007f]/u.test(opportunityId)) throw new Error("candidate_crm_invalid_opportunity_id");
  const current = await readCandidateCrmOpportunityControl(store, accountSpaceId, opportunityId);
  const revision = current.revision >= Number.MAX_SAFE_INTEGER ? 1 : current.revision + 1;
  const updatedAt = new Date().toISOString();
  await store.upsertEntities([{
    entityKey: `${opportunityId}:autopilot`,
    entityType: "opportunity_autopilot",
    accountSpaceId,
    observedAt: updatedAt,
    payload: { opportunityId, enabled, revision, updatedAt },
  }]);
  return { enabled, revision };
}

export async function assertCandidateCrmAutopilotControl(input: {
  store: CandidateCrmStore;
  controlEpoch: number;
  accountSpaceId?: string;
  chatId?: string;
  conversationRevision?: number;
  opportunityId?: string | null;
  opportunityRevision?: number;
}): Promise<void> {
  const global = await readCandidateCrmAutopilotControl(input.store);
  if (!global.enabled || !global.armed) throw new Error("candidate_crm_autopilot_paused");
  if (global.controlEpoch !== input.controlEpoch) throw new Error("candidate_crm_control_epoch_changed");
  if (!input.accountSpaceId) return;
  if (input.opportunityId) {
    const opportunity = await readCandidateCrmOpportunityControl(input.store, input.accountSpaceId, input.opportunityId);
    if (!opportunity.enabled) throw new Error("candidate_crm_opportunity_disabled");
    if (input.opportunityRevision !== undefined && opportunity.revision !== input.opportunityRevision) throw new Error("candidate_crm_opportunity_revision_changed");
  }
  if (input.chatId) {
    const conversation = await readCandidateCrmConversationControl(input.store, input.accountSpaceId, input.chatId);
    if (!conversation.enabled) throw new Error("candidate_crm_conversation_disabled");
    if (input.conversationRevision !== undefined && conversation.revision !== input.conversationRevision) throw new Error("candidate_crm_conversation_revision_changed");
  }
}

export function classifyCandidateCrmAutopilotFailure(error: unknown): CandidateCrmAutopilotFailureClass {
  const code = candidateCrmAutopilotErrorCode(error);
  if (/candidate_crm_(?:autopilot_paused|control_epoch_changed|conversation_disabled|conversation_revision_changed|opportunity_disabled|opportunity_revision_changed)/u.test(code)) return { kind: "control", code };
  if (/page_agent_(?:pause_session|restart_session|disposed)/u.test(code)) return { kind: "control", code };
  if (/browser_execution_busy|candidate_crm_auto_apply_active/u.test(code)) return { kind: "deferred", code, retryAfterMs: 60_000 };
  if (isCandidateCrmGlobalNetworkError(code)) return { kind: "deferred", code, retryAfterMs: 60_000 };
  if (/login_required|deepseek_missing|storage_unavailable|source_missing|context_(?:unavailable|too_large)|prompt_injection_detected|reply_(?:manual_draft_present|offer_review_required)|action_receipt_write_failed|google_form_(?:manual_(?:field|file_upload|sensitive_data|assessment|external_action)_required|identity_(?:changed|unverified))/u.test(code)) return { kind: "needs_help", code };
  return { kind: "retry", code, retryAfterMs: 15 * 60_000 };
}

export function candidateCrmAutopilotErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "candidate_crm_autopilot_failed";
  const networkCode = /(?:net::)?(ERR_[A-Z0-9_]+)/iu.exec(message)?.[1]?.toLocaleLowerCase("en-US");
  if (networkCode) return networkCode;
  return /^[a-z0-9_:.-]{1,160}$/u.test(message) ? message : "candidate_crm_autopilot_failed";
}

export function isCandidateCrmGlobalNetworkError(errorOrCode: unknown): boolean {
  const code = typeof errorOrCode === "string" && /^err_[a-z0-9_]+$/u.test(errorOrCode)
    ? errorOrCode
    : candidateCrmAutopilotErrorCode(errorOrCode);
  return /^err_(?:internet_disconnected|name_not_resolved|network_changed|address_unreachable|connection_(?:closed|reset|refused|aborted|failed)|proxy_[a-z0-9_]+|tunnel_[a-z0-9_]+)$/u.test(code);
}

export function pauseReason(enabled: boolean, armed: boolean, autoApplyActive: boolean): CandidateCrmAutopilotPauseReason {
  if (!enabled) return "disabled";
  if (!armed) return "restart_requires_resume";
  if (autoApplyActive) return "auto_apply_active";
  return null;
}

function consentReceipt(consent: CandidateCrmAutopilotConsent | undefined, confirmedAt: string): CandidateCrmDeepSeekConsentReceipt | null {
  if (!consent || consent.schemaVersion !== 1 || consent.confirmed !== true) return null;
  const categories = new Set(consent.dataCategories);
  if (categories.size !== CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.length || CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.some((category) => !categories.has(category))) return null;
  return { schemaVersion: 1, dataCategories: [...CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES], confirmedAt };
}

function parseDeepSeekConsentReceipt(value: unknown): CandidateCrmDeepSeekConsentReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const receipt = value as Record<string, unknown>;
  if (receipt.schemaVersion !== 1 || typeof receipt.confirmedAt !== "string" || !Number.isFinite(Date.parse(receipt.confirmedAt)) || !Array.isArray(receipt.dataCategories)) return null;
  const categories = new Set(receipt.dataCategories);
  if (categories.size !== CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.length || CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES.some((category) => !categories.has(category))) return null;
  return { schemaVersion: 1, dataCategories: [...CANDIDATE_CRM_AUTOPILOT_DATA_CATEGORIES], confirmedAt: receipt.confirmedAt };
}

export async function recordCandidateCrmAutopilotEvent(
  store: CandidateCrmStore,
  event: Omit<CandidateCrmAutopilotRunEvent, "eventId" | "occurredAt"> & { occurredAt?: string },
): Promise<void> {
  const append = (store as CandidateCrmStore & { appendAutopilotEvent?: CandidateCrmStore["appendAutopilotEvent"] }).appendAutopilotEvent;
  if (typeof append !== "function") return;
  await append.call(store, { ...event, eventId: randomUUID(), occurredAt: event.occurredAt ?? new Date().toISOString() }).catch(() => undefined);
}

function nonnegativeInteger(value: unknown, fallback: number): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : fallback;
}
