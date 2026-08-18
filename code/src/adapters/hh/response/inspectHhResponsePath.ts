import type { HhTypedObservationEnvelope } from "../contracts/hhObservations";
import type { HhResponseMatrix } from "../contracts/HhResponseMatrix";
import { readHhResponseMatrix, type HhResponseReadOptions } from "../page-recognition/response/readHhResponseMatrix";

export function inspectHhResponsePath(document: Document, options: HhResponseReadOptions = {}): HhTypedObservationEnvelope<HhResponseMatrix> {
  const observation = readHhResponseMatrix(document, options);
  return {
    observationKind: "response_matrix_observation",
    observation,
    evidence: observation.observation.evidenceRefs.map((evidenceRef) => ({ evidenceKind: "scoped_dom_evidence", evidenceRef })),
    diagnostics: observation.observation.diagnostics.map((code) => ({ code, message: code })),
  };
}
