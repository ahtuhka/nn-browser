import type { AcceptanceEvidenceRecord } from "../acceptance/AcceptanceEvidenceRecord";

export type AcceptanceEvidenceIndexRecord = AcceptanceEvidenceRecord & {
  sessionId: string;
};

export type AcceptanceEvidenceIndex = {
  records: AcceptanceEvidenceIndexRecord[];
};

export function createAcceptanceEvidenceIndex(): AcceptanceEvidenceIndex {
  return { records: [] };
}

export function appendAcceptanceEvidenceIndexRecord(
  index: AcceptanceEvidenceIndex,
  record: AcceptanceEvidenceIndexRecord,
): AcceptanceEvidenceIndex {
  return { records: [...index.records, record] };
}
