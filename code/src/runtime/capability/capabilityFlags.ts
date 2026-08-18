import { CAPABILITY_FLAG_NAMES, type CapabilityFlagName } from "../../domain/product/capabilityFlags";
import type { RunMode } from "../../domain/product/runModes";
import type { CapabilityFlagState, CapabilityReadinessLevel } from "./CapabilityFlagState";

declare const __NN_RELEASE_CAPABILITY_FLAGS__: unknown;

export { CAPABILITY_FLAG_NAMES };
export type { CapabilityFlagName };

export function createRuntimeCapabilityFlags(createdAt: string): CapabilityFlagState[] {
  const releaseFlags = buildTimeReleaseCapabilityFlags();
  const releaseByName = new Map(releaseFlags.map((flag) => [flag.name, flag]));
  return CAPABILITY_FLAG_NAMES.map((name) => ({
    ...(releaseByName.get(name) ?? disabledCapabilityFlag(name, createdAt)),
  }));
}

export function ensureRuntimeCapabilityFlags(flags: readonly CapabilityFlagState[], updatedAt: string): CapabilityFlagState[] {
  const currentByName = new Map(flags.map((flag) => [flag.name, flag]));
  return CAPABILITY_FLAG_NAMES.map((name) =>
    currentByName.get(name) ?? {
      name,
      enabled: false,
      readiness: "not_ready",
      evidenceRefs: [],
      disabledReason: "not_proven_by_acceptance_evidence",
      updatedAt,
    },
  );
}

export function isCapabilityEnabled(flags: readonly CapabilityFlagState[], name: CapabilityFlagName): boolean {
  return Array.isArray(flags) && flags.some((flag) => enabledCapabilityFlagIsValid(flag, name));
}

export function narrowCapabilityFlagsToReleaseAuthority(
  currentFlags: readonly CapabilityFlagState[],
  releaseFlags: readonly CapabilityFlagState[],
  updatedAt: string,
): CapabilityFlagState[] {
  const current = ensureRuntimeCapabilityFlags(currentFlags, updatedAt);
  return current.map((flag) => isCapabilityEnabled(current, flag.name) && isCapabilityEnabled(releaseFlags, flag.name)
    ? flag
    : { ...disabledCapabilityFlag(flag.name, updatedAt), disabledReason: flag.enabled ? "not_proven_by_release_authority" : flag.disabledReason ?? "not_proven_by_release_authority" });
}

export function setCapabilityFlag(
  flags: CapabilityFlagState[],
  name: CapabilityFlagName,
  enabled: boolean,
  readiness: CapabilityReadinessLevel,
  updatedAt: string,
  evidenceRefs: string[] = [],
): CapabilityFlagState[] {
  return ensureRuntimeCapabilityFlags(flags, updatedAt).map((flag) =>
    flag.name === name
      ? {
          ...flag,
          enabled,
          readiness,
          evidenceRefs,
          disabledReason: enabled ? undefined : flag.disabledReason ?? "disabled_by_policy_guard",
          updatedAt,
        }
      : flag,
  );
}

export function capabilityFlagsForStartedSession(input: {
  flags: CapabilityFlagState[];
  mode: RunMode;
  externalAiConsentAccepted: boolean;
  candidateProfileContextAccepted: boolean;
  finalSelectedSettingsPreviewAccepted: boolean;
  nativeTestAutomationPolicyMode?: "disabled" | "answer_supported_tests";
  updatedAt: string;
}): CapabilityFlagState[] {
  const authority = ensureRuntimeCapabilityFlags(input.flags, input.updatedAt);
  const startEvidenceRefs = [
    `runtime_start_mode:${input.mode}`,
    input.finalSelectedSettingsPreviewAccepted ? "runtime_start_final_preview_accepted" : "",
  ].filter(Boolean);
  const aiEvidenceRefs = [
    ...startEvidenceRefs,
    input.externalAiConsentAccepted ? "runtime_start_ai_consent_accepted" : "",
    input.candidateProfileContextAccepted ? "runtime_start_candidate_profile_accepted" : "",
  ].filter(Boolean);
  const aiEligible = input.mode !== "collect" && input.externalAiConsentAccepted && input.candidateProfileContextAccepted && input.finalSelectedSettingsPreviewAccepted;
  const responseEligible = aiEligible
    && input.mode === "collect_plus_process_plus_respond"
    && input.finalSelectedSettingsPreviewAccepted;
  const eligibility = new Map<CapabilityFlagName, { eligible: boolean; evidenceRefs: string[]; reason: string }>([
    ["cap.collect.enabled", { eligible: input.finalSelectedSettingsPreviewAccepted, evidenceRefs: startEvidenceRefs, reason: "session_collect_start_ineligible" }],
    ["cap.ai_processing.enabled", { eligible: aiEligible, evidenceRefs: aiEvidenceRefs, reason: "session_ai_processing_ineligible" }],
    ["cap.market_intelligence.enabled", { eligible: aiEligible, evidenceRefs: [...aiEvidenceRefs, "runtime_start_market_intelligence_ai_consent_accepted"], reason: "session_market_intelligence_ineligible" }],
    ["cap.companion_ai.enabled", { eligible: aiEligible, evidenceRefs: [...aiEvidenceRefs, "runtime_start_companion_ai_consent_accepted"], reason: "session_companion_ai_ineligible" }],
    ["cap.response_submit.enabled", { eligible: responseEligible, evidenceRefs: [...aiEvidenceRefs, "runtime_start_full_response_mode_selected", "runtime_start_response_submit_user_confirmed"], reason: "session_response_submit_ineligible" }],
    ["cap.native_test_answering.enabled", { eligible: responseEligible && input.nativeTestAutomationPolicyMode === "answer_supported_tests", evidenceRefs: [...aiEvidenceRefs, "runtime_start_full_response_mode_selected", "runtime_start_native_test_answering_user_confirmed"], reason: "session_native_test_answering_ineligible" }],
    ["cap.followup_letter_attachment.enabled", { eligible: responseEligible, evidenceRefs: [...aiEvidenceRefs, "runtime_start_full_response_mode_selected"], reason: "session_followup_letter_attachment_ineligible" }],
  ]);

  return authority.map((releaseFlag) => {
    const session = eligibility.get(releaseFlag.name);
    if (!session) return releaseFlag;
    if (!releaseFlag.enabled) return releaseFlag;
    if (!session.eligible) return { ...releaseFlag, enabled: false, readiness: "not_ready", disabledReason: session.reason, updatedAt: input.updatedAt };
    return {
      ...releaseFlag,
      enabled: true,
      readiness: readinessForEnabledCapability(releaseFlag.name),
      evidenceRefs: [...new Set([...releaseFlag.evidenceRefs, ...session.evidenceRefs])],
      disabledReason: undefined,
      updatedAt: input.updatedAt,
    };
  });
}

function buildTimeReleaseCapabilityFlags(): CapabilityFlagState[] {
  const raw = typeof __NN_RELEASE_CAPABILITY_FLAGS__ === "undefined" ? [] : __NN_RELEASE_CAPABILITY_FLAGS__;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const record = value as Partial<CapabilityFlagState>;
    if (!CAPABILITY_FLAG_NAMES.includes(record.name as CapabilityFlagName) || typeof record.enabled !== "boolean" || !isReadiness(record.readiness) || !Array.isArray(record.evidenceRefs) || !record.evidenceRefs.every((ref) => typeof ref === "string") || typeof record.updatedAt !== "string") return [];
    const flag: CapabilityFlagState = {
      name: record.name as CapabilityFlagName,
      enabled: record.enabled,
      readiness: record.readiness,
      evidenceRefs: record.evidenceRefs,
      disabledReason: typeof record.disabledReason === "string" ? record.disabledReason : undefined,
      updatedAt: record.updatedAt,
    };
    return flag.enabled && !enabledCapabilityFlagIsValid(flag, flag.name) ? [] : [flag];
  });
}

function disabledCapabilityFlag(name: CapabilityFlagName, createdAt: string): CapabilityFlagState {
  return { name, enabled: false, readiness: "not_ready", evidenceRefs: [], disabledReason: "not_proven_by_acceptance_evidence", updatedAt: createdAt };
}

function isReadiness(value: unknown): value is CapabilityReadinessLevel {
  return value === "not_ready" || value === "ready_for_collect" || value === "ready_for_ai_processing" || value === "ready_for_full_response" || value === "ready_with_limited_scope";
}

function enabledCapabilityFlagIsValid(value: unknown, expectedName: CapabilityFlagName): value is CapabilityFlagState {
  if (!value || typeof value !== "object") return false;
  const flag = value as Partial<CapabilityFlagState>;
  return flag.name === expectedName
    && flag.enabled === true
    && flag.readiness === readinessForEnabledCapability(expectedName)
    && Array.isArray(flag.evidenceRefs)
    && flag.evidenceRefs.length > 0
    && flag.evidenceRefs.every((ref) => typeof ref === "string" && ref.trim().length > 0)
    && flag.disabledReason === undefined
    && typeof flag.updatedAt === "string"
    && isCanonicalIsoTimestamp(flag.updatedAt);
}

function readinessForEnabledCapability(name: CapabilityFlagName): CapabilityReadinessLevel {
  if (name === "cap.collect.enabled") return "ready_for_collect";
  if (name === "cap.ai_processing.enabled") return "ready_for_ai_processing";
  if (name === "cap.response_submit.enabled" || name === "cap.native_test_answering.enabled" || name === "cap.followup_letter_attachment.enabled") return "ready_for_full_response";
  return "ready_with_limited_scope";
}

function isCanonicalIsoTimestamp(value: string): boolean {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}
