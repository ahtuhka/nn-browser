import type { AcceptanceEvidenceRecord } from "./AcceptanceEvidenceRecord";
import type { AcceptanceTargetProfile } from "./AcceptanceTargetProfile";

const HOST_SPECIFIC_SURFACES = new Set<AcceptanceEvidenceRecord["proofSurface"]>([
  "browser_ui_evidence",
  "synthetic_harness_evidence",
  "live_smoke_evidence",
  "manual_account_evidence",
]);

export function isEvidenceApplicableToTarget(
  record: AcceptanceEvidenceRecord,
  targetProfile: AcceptanceTargetProfile,
): boolean {
  if (HOST_SPECIFIC_SURFACES.has(record.proofSurface)) return record.targetProfile === targetProfile;
  return record.targetProfile === undefined || record.targetProfile === targetProfile;
}
