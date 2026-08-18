import type { SourceResolutionBranch } from "../../../domain/source/SourceInput";
import type { HhSourceAcquisitionMode } from "../protocol/HhSourceAcquisitionMode";
import type { HhTabOwnership } from "../protocol/HhTabOwnership";

export type HhCurrentContextTabPolicy = {
  branch: SourceResolutionBranch;
  tabOwnership: HhTabOwnership;
  sourceAcquisitionMode: HhSourceAcquisitionMode;
  reopenBeforeSourceAccepted: boolean;
  reopenStoredUrlAfterSourceAcceptedWhereSafe: boolean;
};

export function buildHhCurrentContextTabPolicy(branch: SourceResolutionBranch): HhCurrentContextTabPolicy {
  return {
    branch,
    tabOwnership: "user_owned_current_tab",
    sourceAcquisitionMode: "current_open_hh_context",
    reopenBeforeSourceAccepted: false,
    reopenStoredUrlAfterSourceAcceptedWhereSafe: branch !== "no_source_available",
  };
}

export function classifyHhCurrentContextTabLoss(input: {
  branch: SourceResolutionBranch;
  sourceAccepted: boolean;
}): "current_context_lost" | "runtime_recovery_reopen" | "no_source_available" {
  if (input.branch === "no_source_available") return "no_source_available";
  if (input.sourceAccepted) return "runtime_recovery_reopen";
  return "current_context_lost";
}
