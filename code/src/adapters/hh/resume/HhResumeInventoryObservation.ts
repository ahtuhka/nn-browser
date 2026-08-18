import type { HhResumeOption } from "./HhResumeOption";

export type HhResumeInventoryObservationName =
  | "resume_inventory_observed"
  | "zero_resume_wizard"
  | "resume_inventory_unusable"
  | "resume_inventory_auth_or_captcha_observed";

export type HhResumeInventoryObservation = {
  observationName: HhResumeInventoryObservationName;
  pageKind: "resume_inventory" | "zero_resume_wizard" | "auth_or_captcha" | "unknown";
  resumeOptions: HhResumeOption[];
  totalCount: number;
  usableForResponseCount: number;
  diagnostics: string[];
  evidenceRefs: string[];
};
