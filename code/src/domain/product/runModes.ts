export const RUN_MODES = [
  "collect",
  "collect_plus_process",
  "collect_plus_process_plus_respond",
] as const;

export type RunMode = (typeof RUN_MODES)[number];

export const RUN_MODE_LABELS: Record<RunMode, string> = {
  collect: "Collect",
  collect_plus_process: "Collect + Process",
  collect_plus_process_plus_respond: "Collect + Process + Respond",
};

export function requiresExternalAiConsent(mode: RunMode): boolean {
  return mode !== "collect";
}
