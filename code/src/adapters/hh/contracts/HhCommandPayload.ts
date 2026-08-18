import type { VacancyRef } from "../../../domain/vacancy/VacancyRef";
import { HH_COMMAND_IDS, type HhCommandId } from "./hhCommandIds";
import type { HhSubmitAttemptObservation } from "../submit/HhSubmitAttemptObservation";

export type HhInspectCurrentContextPayload = object;

export type HhCollectSearchPagePayload = {
  sourceId: string;
  url: string;
  sourceAttributionKey?: string;
};

export type HhCollectSearchPaginationPayload = HhCollectSearchPagePayload & {
  visitedNormalizedPageUrls: string[];
  lastCompletedPageUrl?: string;
};

export type HhScrapeVacancyPayload = {
  vacancy: VacancyRef;
};

export type HhVacancyResponseSurfacePayload = {
  vacancyId: string;
  canonicalUrl: string;
  responseUrl?: string;
  responseAttemptId?: string;
};

export type HhReadNativeTestPayload = HhVacancyResponseSurfacePayload & {
  allowResponseSurfaceNavigation?: boolean;
};

export type HhApplyResumeSelectionPayload = HhVacancyResponseSurfacePayload & {
  virtualMutationPlanId: string;
  responseFormSnapshotId: string;
  intendedResumeId: string;
  selectedResumeId: string;
  allowedResumeIds: string[];
  selectionBasis: "intended" | "semantic_substitution" | "ab_test_unavailable_replacement";
};

export type HhFillOrAttachCoverLetterPayload = HhVacancyResponseSurfacePayload & {
  virtualMutationPlanId: string;
  responseFormSnapshotId: string;
  generatedFinalLetterId: string;
  finalCoverLetterText: string;
};

export type HhResolvedNativeTestAnswer =
  | { fieldId: string; answerType: "text"; exactText: string }
  | { fieldId: string; answerType: "single_choice"; optionId: string; linkedText?: { fieldId: string; exactText: string } }
  | { fieldId: string; answerType: "multi_choice"; optionIds: string[]; linkedText?: { fieldId: string; exactText: string } };

export type HhFillNativeTestAnswersPayload = HhVacancyResponseSurfacePayload & {
  virtualMutationPlanId: string;
  responseFormSnapshotId: string;
  acceptedAnswerSetId: string;
  nativeTestAutomationPolicyId: string;
  nativeTestAutomationMode: "answer_supported_tests";
  answers: HhResolvedNativeTestAnswer[];
};

export type HhSubmitResponseAttemptPayload = HhVacancyResponseSurfacePayload & {
  responseGateRecordId: string;
  attemptNumber: number;
  beforeSubmitSnapshotRef: string;
  responseFormSnapshotRef: string;
  authorization: HhSubmitExecutionAuthorization;
};

export type HhExecuteResponseFlowPayload = HhVacancyResponseSurfacePayload & {
  responseUrl: string;
  finalCoverLetterText: string;
  attemptNumber: number;
  selectedResumeId?: string;
  confirmRelocationWarning?: boolean;
  nativeTestGatePassed?: boolean;
  nativeTestResponseFormSnapshotId?: string | null;
  authorization?: HhResponseFlowExecutionAuthorization;
};

export type HhResponseFlowExecutionAuthorization = {
  authority: "capital_runtime";
  decision: "allow" | "deny";
  authorizationId: string;
  sessionId: string;
  vacancyId: string;
  canonicalUrl: string;
  responseUrl: string;
  responseGateRecordId: string;
  capabilityFlag: "cap.response_submit.enabled";
  issuedAt: string;
  reasonCodes: string[];
};

export type HhSubmitExecutionAuthorization = {
  authority: "capital_runtime";
  decision: "allow" | "deny";
  authorizationId: string;
  sessionId: string;
  vacancyId: string;
  canonicalUrl: string;
  responseGateRecordId: string;
  responseFormSnapshotRef: string;
  capabilityFlag: "cap.response_submit.enabled";
  requiredRedGateIds: string[];
  passedRedGateIds: string[];
  browserEvidenceRefs: string[];
  liveSmokeEvidenceRefs: string[];
  manualAccountEvidenceRefs: string[];
  issuedAt: string;
  reasonCodes: string[];
};

export type HhConfirmPostClickEvidencePayload = HhVacancyResponseSurfacePayload & {
  submitAttemptId: string;
  submitAttempt: HhSubmitAttemptObservation;
};

export type HhScanResumesPayload = {
  candidateProfileSource?: string;
  profileUrl?: string;
};

export type HhRaiseResumePayload = {
  hhSpaceId?: string;
  resumeId?: string;
  resumeHash?: string;
  explicitResumeIds?: string[];
  scope?: "all" | "explicit_resume_ids";
  maxClicksPerRun?: number;
  dryRun?: boolean;
  settleAfterClickMs?: number;
};

export type HhCollectCandidateCrmPayload = {
  surface: "profile" | "resumes" | "negotiations" | "resume_history" | "employer" | "employer_vacancies" | "chat_index" | "chat";
  cutoffAt: string;
  page?: number;
  resumeHash?: string;
  chatId?: string;
  applicantId?: string;
  includeAllHistory?: boolean;
  historyBeforeMessageId?: string;
  includeLatestBeforeCutoff?: boolean;
  markAsRead?: boolean;
  employerId?: string;
};

export type HhSendCandidateCrmReplyPayload = {
  chatId: string;
  applicantId: string;
  replyToMessageId: string;
  replyToCreatedAt: string;
  expectedSourceContentHash: `sha256:${string}`;
  expectedExternalTurnMessageIds: string[];
  expectedExternalTurnContentHash: `sha256:${string}`;
  expectedExternalTurnStartedAt: string;
  text: string;
  idempotencyKey: string;
  autopilotEnabled: true;
};

export type HhObserveBlockerStatePayload = {
  url?: string;
  scope: "global" | "source" | "vacancy" | "response" | "resume_upkeep";
};

export type HhProbeStatePayload = {
  url?: string;
  sourceId?: string;
  vacancyId?: string;
};

export type HhCommandPayloadByCommandId = {
  [HH_COMMAND_IDS.inspectCurrentContext]: HhInspectCurrentContextPayload;
  [HH_COMMAND_IDS.collectSearchPage]: HhCollectSearchPagePayload;
  [HH_COMMAND_IDS.collectSearchPagination]: HhCollectSearchPaginationPayload;
  [HH_COMMAND_IDS.scrapeVacancy]: HhScrapeVacancyPayload;
  [HH_COMMAND_IDS.inspectResponsePath]: HhVacancyResponseSurfacePayload;
  [HH_COMMAND_IDS.openResponsePath]: HhVacancyResponseSurfacePayload;
  [HH_COMMAND_IDS.readResponseMatrix]: HhVacancyResponseSurfacePayload;
  [HH_COMMAND_IDS.applyResumeSelection]: HhApplyResumeSelectionPayload;
  [HH_COMMAND_IDS.fillOrAttachCoverLetter]: HhFillOrAttachCoverLetterPayload;
  [HH_COMMAND_IDS.readNativeTest]: HhReadNativeTestPayload;
  [HH_COMMAND_IDS.fillNativeTestAnswers]: HhFillNativeTestAnswersPayload;
  [HH_COMMAND_IDS.executeResponseFlow]: HhExecuteResponseFlowPayload;
  [HH_COMMAND_IDS.submitResponseAttempt]: HhSubmitResponseAttemptPayload;
  [HH_COMMAND_IDS.confirmPostClickEvidence]: HhConfirmPostClickEvidencePayload;
  [HH_COMMAND_IDS.scanResumes]: HhScanResumesPayload;
  [HH_COMMAND_IDS.raiseResume]: HhRaiseResumePayload;
  [HH_COMMAND_IDS.collectCandidateCrm]: HhCollectCandidateCrmPayload;
  [HH_COMMAND_IDS.sendCandidateCrmReply]: HhSendCandidateCrmReplyPayload;
  [HH_COMMAND_IDS.observeBlockerState]: HhObserveBlockerStatePayload;
  [HH_COMMAND_IDS.probeGlobalBlockerState]: HhProbeStatePayload;
  [HH_COMMAND_IDS.probeSourceState]: HhProbeStatePayload;
  [HH_COMMAND_IDS.probeResumeUpkeepState]: HhProbeStatePayload;
};

export type HhCommandPayload<TCommandId extends HhCommandId> = HhCommandPayloadByCommandId[TCommandId];
