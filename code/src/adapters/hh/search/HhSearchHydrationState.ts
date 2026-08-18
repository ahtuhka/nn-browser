import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";

export type HhSearchHydrationReadiness = "hydrated" | "empty_verified" | "waiting_for_cards" | "parser_drift_or_hydration_timeout";

export type HhSearchHydrationSample = {
  observedAt: string;
  pageKind: "search" | "unknown" | "blocker";
  cardCount: number;
  reliableEmpty: boolean;
  scrollStable: boolean;
  diagnostics: readonly HhDiagnosticCode[];
};

export type HhSearchHydrationState = {
  readiness: HhSearchHydrationReadiness;
  evidence: readonly HhSearchHydrationSample[];
  diagnostics: readonly HhDiagnosticCode[];
};

export function evaluateHhSearchHydration(input: {
  samples: readonly HhSearchHydrationSample[];
  elapsedMs: number;
  timeoutMs: number;
}): HhSearchHydrationState {
  const last = input.samples.at(-1);
  const diagnostics = new Set<HhDiagnosticCode>(input.samples.flatMap((sample) => sample.diagnostics));
  if (!last) return state("waiting_for_cards", input.samples, diagnostics);
  if (last.pageKind === "blocker") { diagnostics.add("global_blocker_candidate"); return state("parser_drift_or_hydration_timeout", input.samples, diagnostics); }
  if (last.pageKind === "unknown") { diagnostics.add("unknown_response_surface"); return state("parser_drift_or_hydration_timeout", input.samples, diagnostics); }
  if (last.cardCount > 0 && last.scrollStable) return state("hydrated", input.samples, diagnostics);
  if (last.reliableEmpty && last.scrollStable) return state("empty_verified", input.samples, diagnostics);
  if (input.elapsedMs >= input.timeoutMs) { diagnostics.add("hydration_timeout"); return state("parser_drift_or_hydration_timeout", input.samples, diagnostics); }
  return state("waiting_for_cards", input.samples, diagnostics);
}

function state(readiness: HhSearchHydrationReadiness, evidence: readonly HhSearchHydrationSample[], diagnostics: Set<HhDiagnosticCode>): HhSearchHydrationState {
  return { readiness, evidence, diagnostics: [...diagnostics] };
}
