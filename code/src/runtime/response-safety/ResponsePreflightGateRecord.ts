import type { RunMode } from "../../domain/product/runModes";
import type { CapabilityFlagName } from "../capability/capabilityFlags";

export type ResponsePreflightGateRecord = {
  responsePreflightGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  mode: RunMode;
  consent: "accepted" | "missing";
  capabilityFlag: CapabilityFlagName;
  capabilityFlagState: "enabled" | "disabled";
  currentVacancyId: string | "missing";
  routeState: "ROUTE_GOOD" | "ROUTE_MEH_ALLOWED" | "ROUTE_MEH_BLOCKED" | "ROUTE_BAD" | "ambiguous_route" | "parse_error" | "missing_route";
  finalCoverLetterPresence: "present" | "missing" | "empty_after_postprocessing" | "not_from_accepted_marker_contract";
  scheduleLimitState: "allowed_now" | "schedule_wait" | "limit_wait" | "unknown";
  workspacePermissionState: "ready" | "workspace_blocked" | "permission_blocked" | "unknown";
  passed: boolean;
  reasonCodes: string[];
  evidenceRefs: string[];
};
