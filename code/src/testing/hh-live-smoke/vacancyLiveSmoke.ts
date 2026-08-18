import { readHhVacancyPage } from "../../adapters/hh/page-recognition/vacancy/readHhVacancyPage";
import { captureHhPageSurfaceSnapshot } from "../../adapters/hh/page-recognition/live-dom/captureHhPageSurfaceSnapshot";
import type { HhVacancyObservation } from "../../adapters/hh/vacancy/HhVacancyObservation";
import { buildHhLiveSmokeEvidence, type HhLiveSmokeResult, type HhLiveSmokeSample } from "./HhLiveSmoke";

const VACANCY_KINDS = new Set(["vacancy", "already_applied_or_chat", "archived_deleted_unavailable", "vacancy_specific_permission_or_login"]);

export function vacancyLiveSmoke(sample: HhLiveSmokeSample, checkedAt?: string): HhLiveSmokeResult<HhVacancyObservation> {
  const surface = captureHhPageSurfaceSnapshot(sample.document);
  const observation = readHhVacancyPage(sample.document, { sourceId: "hh_live_smoke", observedAt: sample.capturedAt });
  const recognized = surface.provider === "hh" && VACANCY_KINDS.has(surface.pageKind) && Boolean(observation.vacancy.vacancyId);
  const proof = buildHhLiveSmokeEvidence(sample, { contour: "vacancy", recognized, pageKind: surface.pageKind, checkedAt });
  return { contour: "vacancy", pageKind: surface.pageKind, recognized, observation, evidence: proof.evidence, diagnostics: [...observation.diagnostics, ...proof.diagnostics] };
}
