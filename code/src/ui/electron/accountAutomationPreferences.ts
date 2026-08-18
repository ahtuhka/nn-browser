import { DEFAULT_DEEPSEEK_SETTINGS, type DeepSeekSettings } from "../../domain/settings/DeepSeekSettings";
import {
  emptyDesktopAccountAutomationPreferences,
  type DesktopAccountAutomationPreferences,
} from "../../desktop/userSettings";

export const ACCOUNT_AUTOMATION_PREFERENCES_STORAGE_KEY = "nn.desktop.account_automation_preferences.v1";

export type AccountAutomationPreferences = DesktopAccountAutomationPreferences;

const EMPTY_PREFERENCES: AccountAutomationPreferences = emptyDesktopAccountAutomationPreferences();
let hydratedPreferences: AccountAutomationPreferences | null = null;

export function parseAccountAutomationPreferences(raw: string | null): AccountAutomationPreferences {
  if (!raw) return EMPTY_PREFERENCES;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return EMPTY_PREFERENCES;
    const record = value as Record<string, unknown>;
    // Missing schemaVersion is the pre-RC v1 wire shape. Unknown future
    // versions fail closed instead of being silently rewritten by older code.
    if (record.schemaVersion !== undefined && record.schemaVersion !== 1) return EMPTY_PREFERENCES;
    return { schemaVersion: 1, hh: parseHh(record.hh), deepseek: parseDeepSeek(record.deepseek) };
  } catch {
    return EMPTY_PREFERENCES;
  }
}

export function readAccountAutomationPreferences(): AccountAutomationPreferences {
  return hydratedPreferences ?? parseAccountAutomationPreferences(window.localStorage.getItem(ACCOUNT_AUTOMATION_PREFERENCES_STORAGE_KEY));
}

export async function hydrateAccountAutomationPreferences(): Promise<void> {
  const result = await window.nnDesktop.getUserSettings();
  if (!result.ok) {
    hydratedPreferences = parseAccountAutomationPreferences(window.localStorage.getItem(ACCOUNT_AUTOMATION_PREFERENCES_STORAGE_KEY));
    return;
  }
  const legacyRaw = window.localStorage.getItem(ACCOUNT_AUTOMATION_PREFERENCES_STORAGE_KEY);
  const legacy = legacyRaw ? parseAccountAutomationPreferences(legacyRaw) : null;
  if (legacy && !Object.keys(result.value.accountAutomation.hh).length && !Object.keys(result.value.accountAutomation.deepseek).length) {
    const migrated = await window.nnDesktop.updateUserSettings({ section: "account_automation", value: legacy });
    if (migrated.ok) {
      hydratedPreferences = migrated.value.accountAutomation;
      window.localStorage.removeItem(ACCOUNT_AUTOMATION_PREFERENCES_STORAGE_KEY);
      return;
    }
  }
  hydratedPreferences = result.value.accountAutomation;
}

export function writeAccountAutomationPreferences(value: AccountAutomationPreferences): void {
  hydratedPreferences = value;
  void window.nnDesktop.updateUserSettings({ section: "account_automation", value })
    .then((result) => {
      if (!result.ok) window.dispatchEvent(new Event("nn:user-settings-write-failed"));
    })
    .catch(() => window.dispatchEvent(new Event("nn:user-settings-write-failed")));
}

export function hhResumeAutoRaiseEnabled(value: AccountAutomationPreferences, spaceId: string): boolean {
  return value.hh[spaceId]?.resumeAutoRaiseEnabled ?? true;
}

export function deepSeekSettingsForAccount(value: AccountAutomationPreferences, spaceId: string): DeepSeekSettings {
  return value.deepseek[spaceId] ?? DEFAULT_DEEPSEEK_SETTINGS;
}

export function updateHhResumeAutoRaise(value: AccountAutomationPreferences, spaceId: string, resumeAutoRaiseEnabled: boolean): AccountAutomationPreferences {
  return { ...value, hh: { ...value.hh, [spaceId]: { resumeAutoRaiseEnabled } } };
}

export function updateDeepSeekSettings(value: AccountAutomationPreferences, spaceId: string, patch: Partial<DeepSeekSettings>): AccountAutomationPreferences {
  const current = deepSeekSettingsForAccount(value, spaceId);
  const next = { ...current, ...patch };
  if (next.responseMode === "expert") next.searchEnabled = false;
  return { ...value, deepseek: { ...value.deepseek, [spaceId]: next } };
}

function parseHh(value: unknown): AccountAutomationPreferences["hh"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([spaceId, entry]) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const enabled = (entry as Record<string, unknown>).resumeAutoRaiseEnabled;
    return typeof enabled === "boolean" ? [[spaceId, { resumeAutoRaiseEnabled: enabled }]] : [];
  }));
}

function parseDeepSeek(value: unknown): AccountAutomationPreferences["deepseek"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([spaceId, entry]) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const settings = entry as Record<string, unknown>;
    if (typeof settings.deepThinkEnabled !== "boolean" || typeof settings.searchEnabled !== "boolean" || (settings.responseMode !== "instant" && settings.responseMode !== "expert")) return [];
    return [[spaceId, {
      deepThinkEnabled: settings.deepThinkEnabled,
      searchEnabled: settings.responseMode === "instant" && settings.searchEnabled,
      responseMode: settings.responseMode,
    }]];
  }));
}
