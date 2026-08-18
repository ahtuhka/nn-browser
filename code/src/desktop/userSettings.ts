export const RESUME_UPKEEP_INTERVAL_MS = 60 * 60 * 1_000;

export function isResumeUpkeepDue(lastAttemptAt: number | undefined, now = Date.now()): boolean {
  return lastAttemptAt === undefined || lastAttemptAt <= 0
    || (lastAttemptAt <= now && now - lastAttemptAt >= RESUME_UPKEEP_INTERVAL_MS);
}

export type DesktopCandidateProfileSettings = {
  searchStrategy: string;
  marketOffer: string;
  desiredPrice: string;
  stopFactors: string;
  contacts: string;
  coverLetterStylePreferences: string | null;
};

export type DesktopCockpitSettings = {
  candidateProfile: DesktopCandidateProfileSettings;
  savedFilterSettings: {
    unwantedEmployerRules: {
      mode: "all" | "simple" | "advanced";
      employerIdRules: string[];
      employerNameTokenRules: string[];
      booleanQuery: string;
    };
    unwantedKeywordRules: string[];
  };
  workMode: {
    runMode: "collect" | "collect_plus_process" | "collect_plus_process_plus_respond";
    routeResponsePolicy: "respond_good_only" | "respond_good_and_meh";
    nativeTestAutomationPolicy: { mode: "disabled" | "answer_supported_tests" };
    dailyResponseLimit: number;
    responsePacingPolicy: { delayRangeSeconds: { min: number; max: number } };
    schedulePolicy: { windowStartLocalTime: string; windowEndLocalTime: string };
  };
  general: {
    themeMode: "system" | "light" | "dark";
    soundsEnabled: boolean;
    adBlockEnabled: boolean;
  };
};

export type DesktopAccountAutomationPreferences = {
  schemaVersion: 1;
  hh: Record<string, { resumeAutoRaiseEnabled: boolean }>;
  deepseek: Record<string, {
    deepThinkEnabled: boolean;
    searchEnabled: boolean;
    responseMode: "instant" | "expert";
  }>;
};

export type DesktopUserSettingsDocument = {
  schemaVersion: 1;
  revision: number;
  cockpitSettings: DesktopCockpitSettings | null;
  workspaceFolder: { name: string; pathLabel: string } | null;
  accountAutomation: DesktopAccountAutomationPreferences;
  resumeUpkeepLastAttemptAt: Record<string, number>;
};

export type DesktopUserSettingsUpdate =
  | { section: "cockpit"; value: DesktopCockpitSettings | null }
  | { section: "workspace"; value: DesktopUserSettingsDocument["workspaceFolder"] }
  | { section: "account_automation"; value: DesktopAccountAutomationPreferences };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000\u007f]/u;
const MAX_PROFILE_TEXT = 100_000;
const MAX_RULES = 10_000;

export function emptyDesktopUserSettingsDocument(): DesktopUserSettingsDocument {
  return {
    schemaVersion: 1,
    revision: 0,
    cockpitSettings: null,
    workspaceFolder: null,
    accountAutomation: emptyDesktopAccountAutomationPreferences(),
    resumeUpkeepLastAttemptAt: {},
  };
}

export function emptyDesktopAccountAutomationPreferences(): DesktopAccountAutomationPreferences {
  return { schemaVersion: 1, hh: {}, deepseek: {} };
}

export function parseDesktopUserSettingsDocument(value: unknown): DesktopUserSettingsDocument {
  const source = record(value);
  if (source.schemaVersion !== 1) throw invalidSettings();
  return {
    schemaVersion: 1,
    revision: integer(source.revision, 0, Number.MAX_SAFE_INTEGER),
    cockpitSettings: source.cockpitSettings === null ? null : parseDesktopCockpitSettings(source.cockpitSettings),
    workspaceFolder: source.workspaceFolder === null ? null : parseWorkspaceFolder(source.workspaceFolder),
    accountAutomation: parseDesktopAccountAutomationPreferences(source.accountAutomation),
    resumeUpkeepLastAttemptAt: parseAttemptTimes(source.resumeUpkeepLastAttemptAt),
  };
}

export function parseDesktopUserSettingsUpdate(value: unknown): DesktopUserSettingsUpdate {
  const source = record(value);
  if (source.section === "cockpit") {
    return { section: "cockpit", value: source.value === null ? null : parseDesktopCockpitSettings(source.value) };
  }
  if (source.section === "workspace") {
    return { section: "workspace", value: source.value === null ? null : parseWorkspaceFolder(source.value) };
  }
  if (source.section === "account_automation") {
    return { section: "account_automation", value: parseDesktopAccountAutomationPreferences(source.value) };
  }
  throw invalidSettings();
}

export function parseDesktopCockpitSettings(value: unknown): DesktopCockpitSettings {
  const source = record(value);
  const candidate = record(source.candidateProfile);
  const filters = record(source.savedFilterSettings);
  const employer = record(filters.unwantedEmployerRules);
  const workMode = record(source.workMode);
  const nativeTests = record(workMode.nativeTestAutomationPolicy);
  const pacing = record(record(workMode.responsePacingPolicy).delayRangeSeconds);
  const schedule = record(workMode.schedulePolicy);
  const general = record(source.general);
  return {
    candidateProfile: {
      searchStrategy: text(candidate.searchStrategy, MAX_PROFILE_TEXT),
      marketOffer: text(candidate.marketOffer, MAX_PROFILE_TEXT),
      desiredPrice: text(candidate.desiredPrice, MAX_PROFILE_TEXT),
      stopFactors: text(candidate.stopFactors, MAX_PROFILE_TEXT),
      contacts: text(candidate.contacts, MAX_PROFILE_TEXT),
      coverLetterStylePreferences: candidate.coverLetterStylePreferences === null
        ? null
        : text(candidate.coverLetterStylePreferences, MAX_PROFILE_TEXT),
    },
    savedFilterSettings: {
      unwantedEmployerRules: {
        mode: oneOf(employer.mode, ["all", "simple", "advanced"] as const),
        employerIdRules: textArray(employer.employerIdRules, MAX_RULES, 512),
        employerNameTokenRules: textArray(employer.employerNameTokenRules, MAX_RULES, 512),
        booleanQuery: text(employer.booleanQuery, 100_000),
      },
      unwantedKeywordRules: textArray(filters.unwantedKeywordRules, MAX_RULES, 512),
    },
    workMode: {
      /* Настройки, сохранённые до того как режим работы стал храниться, этого
         поля не содержат. Отсутствие читается как «Только сбор» — самый тихий
         из трёх режимов: он ничего не отправляет работодателям. Возвращать
         пользователю чужой режим по догадке было бы хуже, чем попросить
         выбрать заново. Любой другой тип по-прежнему отвергается. */
      runMode: oneOfWithDefault(workMode.runMode, ["collect", "collect_plus_process", "collect_plus_process_plus_respond"] as const, "collect"),
      routeResponsePolicy: oneOf(workMode.routeResponsePolicy, ["respond_good_only", "respond_good_and_meh"] as const),
      nativeTestAutomationPolicy: { mode: oneOf(nativeTests.mode, ["disabled", "answer_supported_tests"] as const) },
      dailyResponseLimit: integer(workMode.dailyResponseLimit, 1, 200),
      responsePacingPolicy: {
        delayRangeSeconds: {
          min: integer(pacing.min, 0, 600),
          max: integer(pacing.max, 0, 600),
        },
      },
      schedulePolicy: {
        windowStartLocalTime: localTime(schedule.windowStartLocalTime),
        windowEndLocalTime: localTime(schedule.windowEndLocalTime),
      },
    },
    general: {
      themeMode: oneOf(general.themeMode, ["system", "light", "dark"] as const),
      soundsEnabled: boolean(general.soundsEnabled),
      /* Настройки, сохранённые до появления блокировщика, не содержат этого
         поля. Отсутствие читается как «выключено», а не как повреждённый
         документ: иначе первый же запуск после обновления стёр бы профиль
         кандидата. Любой другой тип по-прежнему отвергается. */
      adBlockEnabled: booleanWithDefault(general.adBlockEnabled, false),
    },
  };
}

export function parseDesktopAccountAutomationPreferences(value: unknown): DesktopAccountAutomationPreferences {
  const source = record(value);
  if (source.schemaVersion !== 1) throw invalidSettings();
  const hhSource = record(source.hh);
  const deepSeekSource = record(source.deepseek);
  const hh: DesktopAccountAutomationPreferences["hh"] = {};
  const deepseek: DesktopAccountAutomationPreferences["deepseek"] = {};
  for (const [spaceId, candidate] of Object.entries(hhSource)) {
    const entry = record(candidate);
    hh[settingsSpaceId(spaceId)] = { resumeAutoRaiseEnabled: boolean(entry.resumeAutoRaiseEnabled) };
  }
  for (const [spaceId, candidate] of Object.entries(deepSeekSource)) {
    const entry = record(candidate);
    const responseMode = oneOf(entry.responseMode, ["instant", "expert"] as const);
    deepseek[settingsSpaceId(spaceId)] = {
      deepThinkEnabled: boolean(entry.deepThinkEnabled),
      searchEnabled: responseMode === "instant" && boolean(entry.searchEnabled),
      responseMode,
    };
  }
  return { schemaVersion: 1, hh, deepseek };
}

export function settingsSpaceId(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw invalidSettings();
  return value;
}

function parseWorkspaceFolder(value: unknown): NonNullable<DesktopUserSettingsDocument["workspaceFolder"]> {
  const source = record(value);
  return { name: text(source.name, 512), pathLabel: text(source.pathLabel, 32_768) };
}

function parseAttemptTimes(value: unknown): Record<string, number> {
  const source = record(value);
  const result: Record<string, number> = {};
  for (const [spaceId, timestamp] of Object.entries(source)) {
    result[settingsSpaceId(spaceId)] = integer(timestamp, 1, Number.MAX_SAFE_INTEGER);
  }
  return result;
}

function textArray(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw invalidSettings();
  return value.map((candidate) => text(candidate, maxLength));
}

function text(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || value.length > maxLength || CONTROL_CHARACTER_PATTERN.test(value)) throw invalidSettings();
  return value;
}

function localTime(value: unknown): string {
  if (typeof value !== "string" || !TIME_PATTERN.test(value)) throw invalidSettings();
  return value;
}

function integer(value: unknown, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) throw invalidSettings();
  return Number(value);
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalidSettings();
  return value;
}

function booleanWithDefault(value: unknown, fallback: boolean): boolean {
  return value === undefined ? fallback : boolean(value);
}

function oneOf<const T extends readonly string[]>(value: unknown, allowed: T): T[number] {
  if (typeof value !== "string" || !allowed.includes(value)) throw invalidSettings();
  return value as T[number];
}

function oneOfWithDefault<const T extends readonly string[]>(value: unknown, allowed: T, fallback: T[number]): T[number] {
  return value === undefined ? fallback : oneOf(value, allowed);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidSettings();
  return value as Record<string, unknown>;
}

function invalidSettings(): Error {
  return new Error("invalid_user_settings");
}
