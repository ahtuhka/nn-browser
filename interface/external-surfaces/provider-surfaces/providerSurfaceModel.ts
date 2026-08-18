export const HH_INTERFACE_SURFACE = {
  providerName: "Сайт вакансий",
  displayHost: "hh.ru",
} as const

export const DEEPSEEK_INTERFACE_SURFACE = {
  providerName: "DeepSeek",
  displayHost: "chat.deepseek.com",
  settingsLabels: {
    deepThink: "DeepThink",
    search: "Search",
  },
} as const

export const INTERFACE_NETWORK_DESTINATION_LABELS = [
  HH_INTERFACE_SURFACE.displayHost,
  DEEPSEEK_INTERFACE_SURFACE.displayHost,
] as const
