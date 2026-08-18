import type {
  CandidateCrmActionKind,
  CandidateCrmAutopilotPauseReason,
  CandidateCrmAutopilotWorkItem,
  CandidateCrmAutopilotWorkState,
  CandidateCrmCompanyInterest,
  CandidateCrmHiringStage,
  CandidateCrmSnapshot,
  CandidateCrmWaitingParty,
} from "./CandidateCrmSnapshot";

export type CandidateCrmSummaryWorkItem = {
  workItemId: string;
  kind: "questionnaire" | "reply";
  opportunityId: string | null;
  title: string;
  detail: string;
  state: CandidateCrmAutopilotWorkState;
  step: string;
  errorCode: string | null;
  userAction: CandidateCrmAutopilotWorkItem["userAction"];
  evidenceRefs: string[];
};

export type CandidateCrmSituationPacketV1 = {
  schemaVersion: 1;
  analysisKind: "crm_daily_digest";
  scopeHash: `sha256:${string}`;
  freshness: CandidateCrmSnapshot["freshness"];
  sourceCompleteness: CandidateCrmSnapshot["sourceCompleteness"];
  sourceErrors: string[];
  totals: CandidateCrmSnapshot["totals"];
  actions: Array<{
    actionId: string;
    opportunityId: string;
    kind: CandidateCrmActionKind;
    waitingParty: CandidateCrmWaitingParty;
    deadline: string | null;
    confidence: "provider_fact" | "deterministic" | "inferred";
    evidenceRefs: string[];
  }>;
  opportunities: Array<{
    opportunityId: string;
    vacancyId: string | null;
    vacancyTitle: string | null;
    employerId: string | null;
    employerName: string | null;
    hiringStage: CandidateCrmHiringStage;
    waitingParty: CandidateCrmWaitingParty;
    requiredActionKind: CandidateCrmActionKind;
    companyInterest: CandidateCrmCompanyInterest;
    isTerminal: boolean;
    lastActivityAt: string | null;
    engagement: CandidateCrmSnapshot["opportunities"][number]["engagement"];
    latestMessage: CandidateCrmSnapshot["conversations"][number]["latestMessage"];
    evidenceRefs: string[];
  }>;
  companies: Array<{
    companyId: string;
    employerId: string | null;
    employerName: string | null;
    companyInterest: CandidateCrmCompanyInterest;
    opportunityCount: number;
    activeOpportunityCount: number;
    evaluatedVacancyCount: number;
    resumeViews14d: number;
    distinctViewDays14d: number;
    humanRecruiterMessages: number;
    openActionCount: number;
    lastActivityAt: string | null;
    evidenceRefs: string[];
  }>;
  autopilot: {
    paused: boolean;
    pausedReason: CandidateCrmAutopilotPauseReason;
    current: CandidateCrmSummaryWorkItem | null;
    next: CandidateCrmSummaryWorkItem[];
    needsHelp: CandidateCrmSummaryWorkItem[];
  };
  inputHash: `sha256:${string}`;
};
