import type { HhDiagnosticCode } from "./HhDiagnosticCode";
import type { HhResponseSurfacePhase } from "./HhResponseSurfacePhase";

export type HhResponseControlObservation = {
  present: boolean;
  selector: string | null;
  enabled: boolean;
  scoped: boolean;
  isFinalSubmitTarget: boolean;
};

export type HhResponseResumeOptionObservation = {
  adapterId: string | null;
  visibleTitle: string | null;
  visibleDetail: string | null;
  selected: boolean;
  disabled: boolean;
  sourceSelector: string;
};

export type HhResponseSurfaceObservation = {
  phase: HhResponseSurfacePhase;
  vacancyId: string | null;
  observedAt: string;
  scopeKind: "pre_submit_form" | "followup_form" | "current_vacancy" | "warning" | "resume_inventory" | "none";
  responseFormSnapshotRef: string | null;
  coverLetterField: HhResponseControlObservation;
  addCoverLetterControl: HhResponseControlObservation;
  finalSubmitControl: HhResponseControlObservation;
  followupSubmitControl: HhResponseControlObservation;
  resumeSelectorOpen: boolean;
  usableResumeOptionCount: number;
  resumeOptions: HhResponseResumeOptionObservation[];
  nativeTestPresent: boolean;
  directConfirmationPresent: boolean;
  explicitErrorPresent: boolean;
  standardWarningPresent: boolean;
  readOnly: true;
  diagnostics: HhDiagnosticCode[];
  evidenceRefs: string[];
};
