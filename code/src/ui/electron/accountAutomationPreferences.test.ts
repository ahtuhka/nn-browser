import { describe, expect, it } from "vitest";

import {
  deepSeekSettingsForAccount,
  hhResumeAutoRaiseEnabled,
  parseAccountAutomationPreferences,
  updateDeepSeekSettings,
  updateHhResumeAutoRaise,
} from "./accountAutomationPreferences";

describe("account automation preferences", () => {
  it("defaults every HH account to auto-raise enabled and keeps accounts independent", () => {
    const initial = parseAccountAutomationPreferences(null);
    const changed = updateHhResumeAutoRaise(initial, "hh-a", false);

    expect(hhResumeAutoRaiseEnabled(initial, "hh-a")).toBe(true);
    expect(hhResumeAutoRaiseEnabled(changed, "hh-a")).toBe(false);
    expect(hhResumeAutoRaiseEnabled(changed, "hh-b")).toBe(true);
  });

  it("keeps DeepSeek settings per account and disables Search in expert mode", () => {
    const initial = parseAccountAutomationPreferences(null);
    const instant = updateDeepSeekSettings(initial, "deepseek-a", { responseMode: "instant", searchEnabled: true });
    const expert = updateDeepSeekSettings(instant, "deepseek-b", { responseMode: "expert", searchEnabled: true, deepThinkEnabled: false });

    expect(deepSeekSettingsForAccount(instant, "deepseek-a")).toEqual({ deepThinkEnabled: true, searchEnabled: true, responseMode: "instant" });
    expect(deepSeekSettingsForAccount(expert, "deepseek-b")).toEqual({ deepThinkEnabled: false, searchEnabled: false, responseMode: "expert" });
    expect(deepSeekSettingsForAccount(expert, "deepseek-a").searchEnabled).toBe(true);
  });

  it("ignores malformed stored values", () => {
    const parsed = parseAccountAutomationPreferences(JSON.stringify({
      hh: { valid: { resumeAutoRaiseEnabled: false }, broken: { resumeAutoRaiseEnabled: "yes" } },
      deepseek: {
        valid: { deepThinkEnabled: false, searchEnabled: true, responseMode: "instant" },
        broken: { deepThinkEnabled: "yes", searchEnabled: true, responseMode: "turbo" },
      },
    }));

    expect(hhResumeAutoRaiseEnabled(parsed, "valid")).toBe(false);
    expect(hhResumeAutoRaiseEnabled(parsed, "broken")).toBe(true);
    expect(deepSeekSettingsForAccount(parsed, "valid")).toEqual({ deepThinkEnabled: false, searchEnabled: true, responseMode: "instant" });
    expect(deepSeekSettingsForAccount(parsed, "broken")).toEqual({ deepThinkEnabled: true, searchEnabled: false, responseMode: "expert" });
  });

  it("migrates the legacy wire shape and refuses an unknown future schema", () => {
    const legacy = parseAccountAutomationPreferences(JSON.stringify({ hh: { a: { resumeAutoRaiseEnabled: false } }, deepseek: {} }));
    const future = parseAccountAutomationPreferences(JSON.stringify({ schemaVersion: 2, hh: { a: { resumeAutoRaiseEnabled: false } }, deepseek: {} }));

    expect(legacy).toMatchObject({ schemaVersion: 1, hh: { a: { resumeAutoRaiseEnabled: false } } });
    expect(future).toEqual({ schemaVersion: 1, hh: {}, deepseek: {} });
  });
});
