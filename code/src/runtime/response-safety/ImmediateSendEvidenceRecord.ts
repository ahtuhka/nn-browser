export type ImmediateSendPrerequisites = {
  usableResumeCount: "one" | "not_one" | "unknown";
  employerCoverLetterPolicy: "not_required" | "required" | "unknown";
  nativeTest: "absent" | "present" | "unknown";
};

export type FollowupFailureReason = "followup_surface_missing" | "generic_attachment_error" | "employer_already_viewed" | "timeout" | "unknown";

export type ImmediateSendEvidenceRecord = {
  immediateSendEvidenceRecordId: string;
  sessionId: string;
  vacancyId: string;
  immediateSendPrerequisites: ImmediateSendPrerequisites;
  bareConfirmationEvidence: string;
  followupSurfaceEvidence?: string;
  followupAttachmentEvidence?: string;
  followupFailureReason?: FollowupFailureReason;
  createdAt: string;
};
