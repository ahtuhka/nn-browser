import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import type { HhCoverLetterFillObservation } from "../page-recognition/response-fill/fillHhCoverLetter";
import type { HhResumeSelectionObservation } from "../page-recognition/response-fill/applyHhResumeSelection";
import type { HhNativeTestObservation } from "../page-recognition/response-fill/readHhNativeTest";
import type { HhResponseSurfacePhase } from "../contracts/HhResponseSurfacePhase";

export type HhResponseFlowOutcome =
  | "sent_confirmed"
  | "sent_confirmed_without_letter"
  | "already_applied"
  | "manual_response"
  | "impossible_to_send"
  | "ambiguous_after_click"
  | "local_error_before_submit"
  | "local_error_after_submit";

export type HhResponseFlowObservation = {
  attemptId: string;
  vacancyId: string;
  canonicalUrl: string;
  responseUrl: string;
  attemptNumber: number;
  flowOutcome: HhResponseFlowOutcome;
  reasonCode: string;
  responseSurfacePhase: HhResponseSurfacePhase | "not_observed";
  letterInserted: boolean;
  followupLetterAttached: boolean;
  resumeSelectionObservation?: HhResumeSelectionObservation;
  coverLetterFillObservation?: HhCoverLetterFillObservation;
  nativeTestObservation?: HhNativeTestObservation;
  clickStatus: "not_attempted" | "acknowledged" | "failed_before_click" | "confirmation_timeout";
  clickTimestamp?: string;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};
