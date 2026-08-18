import type {
  CandidateProfileSnapshot,
  EmployerFilterRules,
  NativeTestAutomationPolicyMode,
  RouteResponsePolicy,
  SavedFilterSettingsSnapshot,
} from "../start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel"
import {
  DEFAULT_DAILY_RESPONSE_LIMIT,
  DEFAULT_NATIVE_TEST_AUTOMATION_MODE,
  DEFAULT_ROUTE_RESPONSE_POLICY,
  DEFAULT_SCHEDULE_END,
  DEFAULT_SCHEDULE_START,
} from "../start-modal-for-collect-plus-process-plus-respond/startModalForCollectPlusProcessPlusRespondModel"

export type SettingsTab = "profile" | "filters" | "work_mode" | "results" | "general_settings"
export type ThemeMode = "system" | "light" | "dark"

export type SettingsDialogAction = "save_settings"

export type ResponsePacingPolicy = {
  delayRangeSeconds: { min: number; max: number }
}

export type SchedulePolicy = {
  windowStartLocalTime: string
  windowEndLocalTime: string
}

export type NativeTestAutomationPolicy = {
  mode: NativeTestAutomationPolicyMode
}

/* Объявлен здесь, а не взят из модели режима «Сбор + Анализ + Отклик»: там
   RunMode сужен до одного значения этого режима. */
export type SettingsRunMode = "collect" | "collect_plus_process" | "collect_plus_process_plus_respond"

export const DEFAULT_RUN_MODE: SettingsRunMode = "collect"

export type WorkModeSettings = {
  /* Режим работы переживает перезапуск приложения: селектор в командной панели
     пишет сюда, отсюда же он читается при следующем старте. */
  runMode: SettingsRunMode
  routeResponsePolicy: RouteResponsePolicy
  nativeTestAutomationPolicy: NativeTestAutomationPolicy
  dailyResponseLimit: number
  responsePacingPolicy: ResponsePacingPolicy
  schedulePolicy: SchedulePolicy
}

export type GeneralSettings = {
  themeMode: ThemeMode
  soundsEnabled: boolean
  adBlockEnabled: boolean
}

export type SettingsDialogState = {
  candidateProfile: CandidateProfileSnapshot
  savedFilterSettings: SavedFilterSettingsSnapshot
  workMode: WorkModeSettings
  general: GeneralSettings
}

export const settingsTabs: Array<{ id: SettingsTab; label: string; hint: string }> = [
  { id: "profile", label: "Профиль", hint: "Candidate Profile для ИИ-решений" },
  { id: "filters", label: "Фильтры", hint: "Компании и слова, которые надо исключать" },
  { id: "work_mode", label: "Режим работы", hint: "DeepSeek и рабочее время" },
  { id: "results", label: "Результаты", hint: "Таблица, Нужно внимание, данные" },
  { id: "general_settings", label: "Настройки", hint: "Тема, звук и локальные данные" },
]

export const profileFieldMeta: Array<{
  key: keyof CandidateProfileSnapshot
  label: string
  required: boolean
  placeholder: string
}> = [
  {
    key: "searchStrategy",
    label: "Ситуация и стратегия поиска",
    required: true,
    placeholder: "Что ищем, почему сейчас, какие роли и форматы подходят.",
  },
  {
    key: "marketOffer",
    label: "Предложение рынку",
    required: true,
    placeholder: "Опыт, сильные стороны, домены, стек, управленческий масштаб.",
  },
  {
    key: "desiredPrice",
    label: "Цена и условия",
    required: true,
    placeholder: "Ожидаемый доход, формат оплаты, график, важные условия.",
  },
  {
    key: "stopFactors",
    label: "Стоп-факторы",
    required: true,
    placeholder: "Что не рассматриваем ни при каких условиях.",
  },
  {
    key: "contacts",
    label: "Контакты",
    required: true,
    placeholder: "Email, телефон, Telegram или другой контакт для письма.",
  },
  {
    key: "coverLetterStylePreferences",
    label: "Стиль сопроводительного письма",
    required: false,
    placeholder: "Тон, длина, фразы, которых стоит избегать.",
  },
]

export const deepSeekFixtureMatrix = [
  "off/off/instant",
  "off/off/expert",
  "off/on/instant",
  "off/on/expert",
  "on/off/instant",
  "on/off/expert",
  "on/on/instant",
  "on/on/expert",
] as const

const defaultEmployerRules: EmployerFilterRules = {
  mode: "all",
  employerIdRules: [],
  employerNameTokenRules: [],
  booleanQuery: "",
}

export function createDefaultSettingsDialogState(): SettingsDialogState {
  return {
    candidateProfile: {
      searchStrategy: "",
      marketOffer: "",
      desiredPrice: "",
      stopFactors: "",
      contacts: "",
      coverLetterStylePreferences: null,
    },
    savedFilterSettings: {
      unwantedEmployerRules: defaultEmployerRules,
      unwantedKeywordRules: [],
    },
    workMode: {
      runMode: DEFAULT_RUN_MODE,
      routeResponsePolicy: DEFAULT_ROUTE_RESPONSE_POLICY,
      nativeTestAutomationPolicy: { mode: DEFAULT_NATIVE_TEST_AUTOMATION_MODE },
      dailyResponseLimit: DEFAULT_DAILY_RESPONSE_LIMIT,
      responsePacingPolicy: { delayRangeSeconds: { min: 90, max: 90 } },
      schedulePolicy: {
        windowStartLocalTime: DEFAULT_SCHEDULE_START,
        windowEndLocalTime: DEFAULT_SCHEDULE_END,
      },
    },
    general: {
      themeMode: "light",
      soundsEnabled: false,
      adBlockEnabled: false,
    },
  }
}

export function profileCompletion(profile: CandidateProfileSnapshot) {
  const required = profileFieldMeta.filter((field) => field.required)
  const complete = required.filter((field) => String(profile[field.key] ?? "").trim().length > 0)
  return { complete: complete.length, total: required.length, ready: complete.length === required.length }
}

export function clampInt(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}
