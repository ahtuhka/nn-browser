import { describe, expect, it } from "vitest";
import { capabilityFlagsForStartedSession, createRuntimeCapabilityFlags, isCapabilityEnabled, setCapabilityFlag } from "../capability/capabilityFlags";

describe("native test capability start facts", () => {
  it("derives session capabilities from full-response start facts", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const releaseEnabled = setCapabilityFlag(
      setCapabilityFlag(createRuntimeCapabilityFlags(createdAt), "cap.response_submit.enabled", true, "ready_for_full_response", createdAt, ["release:response"]),
      "cap.native_test_answering.enabled", true, "ready_for_full_response", createdAt, ["release:native_test"],
    );
    const base = {
      flags: releaseEnabled,
      mode: "collect_plus_process_plus_respond" as const,
      externalAiConsentAccepted: true,
      candidateProfileContextAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
      updatedAt: createdAt,
    };

    const enabled = capabilityFlagsForStartedSession({
      ...base,
      nativeTestAutomationPolicyMode: "answer_supported_tests",
    });
    const disabled = capabilityFlagsForStartedSession({
      ...base,
      nativeTestAutomationPolicyMode: "disabled",
    });
    expect(isCapabilityEnabled(enabled, "cap.response_submit.enabled")).toBe(true);
    expect(isCapabilityEnabled(enabled, "cap.native_test_answering.enabled")).toBe(true);
    expect(isCapabilityEnabled(disabled, "cap.response_submit.enabled")).toBe(true);
    expect(isCapabilityEnabled(disabled, "cap.native_test_answering.enabled")).toBe(false);
  });

  it("never widens a capability disabled by the release authority", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const started = capabilityFlagsForStartedSession({
      flags: createRuntimeCapabilityFlags(createdAt),
      mode: "collect_plus_process_plus_respond",
      externalAiConsentAccepted: true,
      candidateProfileContextAccepted: true,
      finalSelectedSettingsPreviewAccepted: true,
      nativeTestAutomationPolicyMode: "answer_supported_tests",
      updatedAt: createdAt,
    });

    expect(isCapabilityEnabled(started, "cap.response_submit.enabled")).toBe(false);
    expect(isCapabilityEnabled(started, "cap.native_test_answering.enabled")).toBe(false);
  });
});
