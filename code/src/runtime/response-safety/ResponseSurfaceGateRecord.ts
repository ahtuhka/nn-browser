export type ResponseSurfacePhase =
  | "pre_submit_modal"
  | "optional_collapsed_letter"
  | "post_submit_followup_letter"
  | "already_applied_or_chat"
  | "no_usable_resume"
  | "blocker"
  | "unknown";

export type ResponseSurfaceGateRecord = {
  responseSurfaceGateRecordId: string;
  sessionId: string;
  vacancyId: string;
  checkedAt: string;
  observedSurfaceType: string;
  formRoot?: string;
  responsePathEvidenceRefs: string[];
  responseSurfacePhase: ResponseSurfacePhase;
  classification:
    | "required_cover_letter"
    | "optional_cover_letter"
    | "optional_collapsed_letter"
    | "follow_up_letter"
    | "immediate_confirmation"
    | "no_resume"
    | "native_test"
    | "blocker"
    | "unknown";
  passed: boolean;
  reasonCodes: string[];
};
