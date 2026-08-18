import type { CandidateCrmCandidateEvidence } from "../../domain/candidate-crm/classifyCandidateCrmAutopilotRisk";
import type { RuntimeState } from "../state/RuntimeState";

export function buildRuntimeCandidateEvidence(state: RuntimeState): CandidateCrmCandidateEvidence[] {
  const profile = state.sessionSnapshot?.candidateProfile;
  const raw: Array<[string, string | null | undefined]> = [
    ["profile_search_strategy", profile?.searchStrategy],
    ["profile_market_offer", profile?.marketOffer],
    ["profile_desired_price", profile?.desiredPrice],
    ["profile_stop_factors", profile?.stopFactors],
    ["profile_contacts", profile?.contacts],
    ...(state.sessionSnapshot?.confirmedCandidateFacts ?? []).map((fact, index): [string, string] => [`confirmed_fact_${index + 1}`, `${fact.question} — ${fact.answer}`]),
  ];
  return raw.flatMap(([evidenceId, value]) => {
    const text = value?.trim();
    return text ? [{ evidenceId, text }] : [];
  });
}
