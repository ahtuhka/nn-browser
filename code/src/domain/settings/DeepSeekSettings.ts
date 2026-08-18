export type DeepSeekResponseMode = "instant" | "expert";

export type DeepSeekSettings = {
  deepThinkEnabled: boolean;
  searchEnabled: boolean;
  responseMode: DeepSeekResponseMode;
};

export const DEFAULT_DEEPSEEK_SETTINGS: DeepSeekSettings = {
  deepThinkEnabled: true,
  searchEnabled: false,
  responseMode: "expert",
};

export function resolveDeepSeekSettingsForSpace(
  settingsBySpaceId: Readonly<Record<string, DeepSeekSettings>> | undefined,
  spaceId: string | undefined,
  fallback: DeepSeekSettings = DEFAULT_DEEPSEEK_SETTINGS,
): DeepSeekSettings {
  return spaceId ? settingsBySpaceId?.[spaceId] ?? fallback : fallback;
}

export type DeepSeekProviderRuntimeConfig = {
  provider: "deepseek_web";
  requiredChatSettings: string[];
  timeoutMs: number;
  maxAttemptsPerStage: number;
};
