import type { RunMode } from "../product/runModes";
import type { FitCapsule, RouteOutcome, Stage1Diagnostic, Stage1FactsBlock, Stage1FitDetailBlock, Stage1PayBlock } from "../ai/RouteOutcome";
import type { CandidateKnowledgeFact, CandidateProfile } from "../profile/CandidateProfile";
import type { ResumePolicySnapshot } from "../resume/ResumePolicySnapshot";
import type { SavedFilterSettings } from "../source/SavedFilterSettings";
import type { DeepSeekSettings } from "../settings/DeepSeekSettings";
import type { NativeTestAutomationPolicy } from "../settings/NativeTestAutomationPolicy";
import type { ResponsePacingPolicy } from "../settings/ResponsePacingPolicy";
import type { SchedulePolicy } from "../settings/SchedulePolicy";
import type { UiPreferences } from "../settings/UiPreferences";
import type { SessionPlan } from "./SessionPlan";
import type { FitContractStage1Detail, SessionFitContract } from "../fit-contract/FitContract";

export type DuplicateResponsePolicy = "one_representative_per_duplicate_group" | "respond_to_all_duplicate_locations";
export type RouteResponsePolicy = "respond_good_only" | "respond_good_and_meh";

export type PriorVacancyWorkDisposition = "completed" | "reusable" | "retryable" | "mutation_uncertain" | "manual_action";

export type PriorVacancyWork = {
  schemaVersion: 1;
  vacancyId: string;
  vacancyFingerprint?: string;
  disposition: PriorVacancyWorkDisposition;
  recordedAt: string;
  sourceEvaluationId: string;
  terminalKind?: string;
  reasonCode?: string;
  candidateProfileId?: string;
  contractRev?: number;
  artifacts?: {
    route?: RouteOutcome;
    fitCapsule?: FitCapsule;
    pay?: Stage1PayBlock;
    facts?: Stage1FactsBlock;
    fitDetail?: Stage1FitDetailBlock;
    fitContractDetail?: FitContractStage1Detail;
    derivedRoute?: RouteOutcome;
    diagnostics?: Stage1Diagnostic[];
    vacancyTextHash?: string;
    stage2PlanningText?: string;
    coverLetterText?: string;
    selectedResumeId?: string;
  };
};

export type SessionSnapshot = {
  sessionSnapshotId: string;
  sessionId: string;
  mode: RunMode;
  sessionPlan: SessionPlan;
  candidateProfile?: CandidateProfile;
  fitContract?: SessionFitContract;
  confirmedCandidateFacts?: CandidateKnowledgeFact[];
  savedFilterSettings?: SavedFilterSettings;
  duplicateResponsePolicy?: DuplicateResponsePolicy;
  routeResponsePolicy?: RouteResponsePolicy;
  dailyResponseLimit?: number;
  sessionResponseLimit?: number;
  schedulePolicy?: SchedulePolicy;
  responsePacingPolicy?: ResponsePacingPolicy;
  nativeTestAutomationPolicy?: NativeTestAutomationPolicy;
  resumePolicySnapshot?: ResumePolicySnapshot | null;
  deepSeekSettings?: DeepSeekSettings;
  deepSeekSettingsBySpaceId?: Record<string, DeepSeekSettings>;
  deepSeekSpaceIds?: string[];
  turboModeEnabled?: boolean;
  hhSpaceId?: string;
  hhSubjectKey?: string;
  previouslyProcessedVacancyIds?: string[];
  priorVacancyWork?: PriorVacancyWork[];
  uiPreferences?: UiPreferences;
  createdAt: string;
  sourceOfTruthEventSeq: number;
  aiDataTransferConsentAccepted: boolean;
  finalSelectedSettingsPreviewAccepted: boolean;
};
