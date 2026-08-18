export const HH_TERMINALITY_VALUES = [
  "not_terminal",
  "terminal_continue_run",
  "terminal_park_session",
  "terminal_stop_session",
  "holding_manual_attention",
] as const;

export type HhTerminality = (typeof HH_TERMINALITY_VALUES)[number];

export function allowsNextHhVacancy(terminality: HhTerminality): boolean {
  return terminality === "terminal_continue_run";
}

export function isHhSessionBlockingTerminality(terminality: HhTerminality): boolean {
  return terminality === "terminal_park_session" || terminality === "terminal_stop_session";
}
