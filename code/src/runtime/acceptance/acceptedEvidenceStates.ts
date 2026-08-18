import type { AcceptanceEvidenceRecord } from "./AcceptanceEvidenceRecord";

const ACCEPTED_EVIDENCE_STATES = new Set<AcceptanceEvidenceRecord["state"]>([
  "accepted",
  "browser_verified",
  "fixture_verified",
  "harness_observed",
  "live_verified",
  "manual_account_verified",
]);

export function isAcceptedEvidenceRecord(record: AcceptanceEvidenceRecord): boolean {
  return record.validated && ACCEPTED_EVIDENCE_STATES.has(record.state);
}
