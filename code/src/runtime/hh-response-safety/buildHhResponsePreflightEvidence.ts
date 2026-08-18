import type { HhVacancyObservation } from "../../adapters/hh/vacancy/HhVacancyObservation";
import type { HhPacingEvidence } from "../hh-response-pacing";
import type { RuntimeState } from "../state/RuntimeState";
import { buildResponsePreflightGateRecord } from "../response-safety/buildResponsePreflightGateRecord";
import type { ResponsePreflightGateRecord } from "../response-safety/ResponsePreflightGateRecord";
import type { VirtualMutationPlan } from "../response-safety/VirtualMutationPlan";
import { isVerifiedHhOrdinaryResponsePath } from "../../adapters/hh/contracts/HhOrdinaryResponsePathEvidence";

export function buildHhResponsePreflightEvidence(input: {
  state: RuntimeState;
  checkedAt: string;
  plan?: VirtualMutationPlan;
  pacingEvidence?: HhPacingEvidence;
  vacancyObservation?: HhVacancyObservation;
}): ResponsePreflightGateRecord {
  const base = buildResponsePreflightGateRecord(input);
  const observation = input.vacancyObservation;
  const expectedId = input.plan?.vacancyId ?? input.state.currentVacancy?.vacancyId;
  const path = observation?.ordinaryResponsePath;
  const observedAt = Date.parse(observation?.vacancy.observedAt ?? "");
  const planAt = Date.parse(input.plan?.createdAt ?? "");
  const checkedAt = Date.parse(input.checkedAt);
  const hhReasons = [
    observation ? undefined : "fresh_hh_vacancy_observation_missing",
    observation?.vacancy.vacancyId === expectedId ? undefined : "fresh_vacancy_identity_mismatch",
    observation?.observationName === "ordinary_response_path_present" ? undefined : "response_path_missing",
    isVerifiedHhOrdinaryResponsePath(path) ? undefined : "ordinary_response_path_not_verified",
    Number.isFinite(observedAt) && Number.isFinite(checkedAt) && observedAt <= checkedAt && (!input.plan || Number.isFinite(planAt) && observedAt >= planAt) ? undefined : "fresh_hh_vacancy_observation_timestamp_invalid",
  ].filter((reason): reason is string => Boolean(reason));
  return {
    ...base,
    passed: base.passed && hhReasons.length === 0,
    reasonCodes: [...base.reasonCodes, ...hhReasons],
    evidenceRefs: [...base.evidenceRefs, ...(observation ? [`hh_vacancy:${observation.vacancy.vacancyId}:${observation.vacancy.observedAt}`] : [])],
  };
}
