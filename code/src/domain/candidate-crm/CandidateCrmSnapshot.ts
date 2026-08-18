export type CandidateCrmHiringStage = "applied" | "viewed" | "screening" | "human_contact" | "interview" | "offer" | "hired" | "rejected" | "archived" | "withdrawn" | "unknown";
export type CandidateCrmConversationMode = "no_dialogue" | "system_only" | "automation_only" | "human_one_way" | "human_two_way" | "bot_to_human_handoff";
export type CandidateCrmWaitingParty = "candidate" | "company" | "platform" | "none";
export type CandidateCrmActionKind = "reply_to_human" | "reply_to_bot" | "complete_questionnaire" | "complete_test" | "schedule_interview" | "attend_interview" | "provide_documents" | "review_offer" | "follow_up" | "none" | "unknown";
export type CandidateCrmCompanyInterest = "live_interest" | "active_process" | "observing" | "no_signal";
export type CandidateCrmSourceCompleteness = "empty" | "complete" | "partial" | "failed";
export type CandidateCrmSourceSurface = "profile" | "resumes" | "resume_history" | "negotiations" | "chat_index" | "chat" | "employer" | "employer_vacancies";
export type CandidateCrmSourceFailureKind = "login_required" | "captcha" | "unavailable" | "network" | "parse_failed";
export type CandidateCrmSourceOutcome = {
  accountSpaceId: string;
  surface: CandidateCrmSourceSurface;
  status: "complete" | "empty_confirmed" | "partial" | "failed";
  failureKind: CandidateCrmSourceFailureKind | null;
  attemptedAt: string;
  observedAt: string | null;
  attempts: number;
  observedRows: number;
  durableEntities: number;
  diagnostics: string[];
  providerTotal: number | null;
  providerPageCount: number | null;
  facets: Array<{ key: string; label: string; count: number | null; selected: boolean }>;
};
export type CandidateCrmQuestionnaireStatus = "detected" | "reading" | "answering" | "awaiting_user" | "filling" | "submitting" | "submission_uncertain" | "submitted" | "disabled" | "dismissed_stale" | "dismissed_by_user" | "retry_wait" | "failed";
export type CandidateCrmReplyStatus = "detected" | "blocked_by_questionnaire" | "answering" | "waiting_recruiter" | "awaiting_user" | "sending" | "reconciling" | "sent" | "satisfied" | "not_needed" | "superseded" | "disabled" | "dismissed_stale" | "dismissed_by_user" | "retry_wait" | "failed";
export type CandidateCrmReplyResolutionAction = "approve" | "recheck" | "dismiss";
export type CandidateCrmReplyReasonCode = "acknowledgement_only" | "recruiter_will_follow_up" | "conversation_closed" | "automated_status" | "duplicate_or_non_actionable" | "high_stakes_commitment" | "missing_candidate_fact" | "ambiguous_request" | "sensitive_information" | "conflicting_context" | "structured_action_required" | "automation_loop_guard";
export type CandidateCrmAutopilotWorkState = "queued" | "running" | "paused" | "reconciling" | "mutation_uncertain" | "needs_help" | "retry_wait" | "completed" | "dismissed" | "failed";
export type CandidateCrmAutopilotPauseReason = "disabled" | "restart_requires_resume" | "system_suspend_requires_resume" | "auto_apply_active" | "no_hh_accounts" | "hh_identity_unavailable" | "hh_subject_conflict" | "user_paused" | null;

export type CandidateCrmAutopilotRunEvent = {
  eventId: string;
  runId: string;
  workItemId: string;
  occurredAt: string;
  event: "queued" | "started" | "phase_changed" | "control_applied" | "retry_scheduled" | "needs_help" | "mutation_scheduled" | "mutation_confirmed" | "mutation_uncertain" | "operation_finished" | "operation_failed" | "completed" | "dismissed";
  phase: string;
  attempt: number;
  errorCode: string | null;
  nextAttemptAt: string | null;
  accountSpaceId: string;
  provider: "hh" | "deepseek" | "google_forms" | null;
  providerSpaceId: string | null;
  webContentsId: number | null;
  operationId: string | null;
  commandId: string | null;
  operationStartedAt: string | null;
  operationFinishedAt: string | null;
  controlEpoch: number | null;
  conversationRevision: number | null;
  opportunityRevision: number | null;
  evidenceRefs: string[];
};

export type CandidateCrmQuestionnaireClarification = {
  questionId: string;
  questionTitle: string;
  prompt: string;
  answerType?: "text" | "single_choice" | "multi_choice";
  options?: string[];
};

export type CandidateCrmQuestionnaireManualHandoff = {
  kind: "file_upload" | "field";
  questions: Array<{ questionId: string; questionTitle: string }>;
};

export type CandidateCrmAiProvenance = {
  aiInputHash: string;
  promptHash: string;
  answerHash: string;
  deepSeekSpaceId: string;
  candidateContextRevision: string;
};

export type CandidateCrmActionReceiptView = {
  receiptId: string;
  workItemId: string;
  workKind: "reply" | "questionnaire";
  accountSpaceId: string;
  provider: "hh" | "google_forms";
  providerSpaceId: string;
  targetId: string;
  sourceMessageId: string;
  sourceContentHash: string;
  sourceText: string | null;
  sourceObservedAt: string | null;
  operationId: string;
  commandId: string;
  aiProvenance: CandidateCrmAiProvenance;
  action:
    | { kind: "reply"; text: string }
    | { kind: "questionnaire"; answers: Array<
      | { questionId: string; questionTitle: string | null; answerType: "text"; text: string }
      | { questionId: string; questionTitle: string | null; answerType: "single_choice"; option: string }
      | { questionId: string; questionTitle: string | null; answerType: "multi_choice"; options: string[] }
    > };
  executionIdentity: { kind: "google_account"; signedInEmail: string | null; disclosure: "not_shared" | "shared" | "unknown" | null } | null;
  controlEpoch: number;
  conversationRevision: number;
  opportunityRevision: number;
  status: "scheduled" | "confirmed" | "uncertain" | "not_executed";
  scheduledAt: string;
  settledAt: string | null;
  confirmationKind: "provider_message_id" | "confirmation_page" | "live_preflight" | null;
  providerResultId: string | null;
  evidenceRefs: string[];
};

export type CandidateCrmQuestionnaireTask = {
  taskId: string;
  accountSpaceId: string;
  chatId: string;
  opportunityId: string | null;
  sourceMessageId: string;
  sourceContentHash?: string | null;
  formId: string;
  formUrl: string;
  formTabId?: number | null;
  googleAccountEmail?: string | null;
  googleIdentityDisclosure?: "not_shared" | "shared" | "unknown" | null;
  formTitle: string | null;
  status: CandidateCrmQuestionnaireStatus;
  detectedAt: string;
  updatedAt: string;
  phaseStartedAt: string | null;
  lastProgressAt: string;
  questionCount: number;
  answeredCount: number;
  draftAnswers?: Array<
    | { questionId: string; questionTitle: string | null; answerType: "text"; text: string }
    | { questionId: string; questionTitle: string | null; answerType: "single_choice"; option: string }
    | { questionId: string; questionTitle: string | null; answerType: "multi_choice"; options: string[] }
  >;
  clarifications: CandidateCrmQuestionnaireClarification[];
  manualHandoff?: CandidateCrmQuestionnaireManualHandoff | null;
  lastErrorCode: string | null;
  submittedAt: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  controlEpoch: number;
  conversationRevision: number;
  opportunityRevision: number;
  aiProvenance: CandidateCrmAiProvenance | null;
  evidenceRefs: string[];
};

export type CandidateCrmAutopilotSnapshot = {
  mode: "off" | "review" | "automatic";
  consentGranted: boolean;
  enabled: boolean;
  armed: boolean;
  running: boolean;
  pausedReason: CandidateCrmAutopilotPauseReason;
  controlEpoch: number;
  nextWakeAt: string | null;
  currentTaskId: string | null;
  tasks: CandidateCrmQuestionnaireTask[];
  replyTasks: CandidateCrmReplyTask[];
  agenda: CandidateCrmAutopilotAgenda;
  runEvents: CandidateCrmAutopilotRunEvent[];
  actionReceipts?: CandidateCrmActionReceiptView[];
};

export type CandidateCrmReplyTask = {
  taskId: string;
  accountSpaceId: string;
  chatId: string;
  opportunityId: string | null;
  sourceMessageId: string;
  sourceContentHash?: string | null;
  sourceActor: "recruiter" | "automation";
  status: CandidateCrmReplyStatus;
  detectedAt: string;
  updatedAt: string;
  answerText: string | null;
  approvalHash?: string | null;
  decisionReasonCode?: CandidateCrmReplyReasonCode | null;
  userQuestion?: string | null;
  sentMessageId: string | null;
  lastErrorCode: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  phaseStartedAt: string | null;
  lastProgressAt: string;
  controlEpoch: number;
  conversationRevision: number;
  opportunityRevision: number;
  aiProvenance: CandidateCrmAiProvenance | null;
  factRefs: string[];
  evidenceRefs: string[];
};

export type CandidateCrmAutopilotWorkItem = {
  workItemId: string;
  kind: "questionnaire" | "reply";
  accountSpaceId: string;
  chatId: string;
  opportunityId: string | null;
  title: string;
  detail: string;
  state: CandidateCrmAutopilotWorkState;
  step: string;
  detectedAt: string;
  updatedAt: string;
  phaseStartedAt: string | null;
  lastProgressAt: string;
  completedAt: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  sourceUrl: string;
  secondarySourceUrl: string | null;
  errorCode: string | null;
  evidenceRefs: string[];
  userAction: "none" | "clarify" | "login" | "login_deepseek" | "review_uncertain" | "complete_form" | "review_draft" | "retry";
};

export type CandidateCrmAutopilotAgenda = {
  current: CandidateCrmAutopilotWorkItem | null;
  next: CandidateCrmAutopilotWorkItem[];
  needsHelp: CandidateCrmAutopilotWorkItem[];
  completedToday: CandidateCrmAutopilotWorkItem[];
  completedTodayTotal: number;
  dismissedToday: CandidateCrmAutopilotWorkItem[];
  dismissedTodayTotal: number;
  settledActionOwners?: Array<{ kind: CandidateCrmAutopilotWorkItem["kind"]; opportunityId: string | null; evidenceRefs: string[] }>;
  paused: boolean;
  pausedReason: CandidateCrmAutopilotPauseReason;
  nextWakeAt: string | null;
};

export type CandidateCrmEmployerContact = {
  name: string | null;
  email: string | null;
  phones: string[];
};

export type CandidateCrmCandidateProfile = {
  accountSpaceId: string;
  observedAt: string;
  name: string | null;
  avatarUrl: string | null;
  canChangeAvatar: boolean;
  jobSearchStatus: string | null;
  responseActivityText: string | null;
  responseStreakCount: number | null;
  residenceText: string | null;
  searchAreaText: string | null;
  contacts: Array<{ kind: string; value: string; href: string | null }>;
  experience: string[];
  education: string[];
  languages: string[];
  vehicle: string[];
  skillsMethods: string[];
  artifacts: Array<{ artifactId: string; artifactType: string | null; previewUrl: string | null; createdAt: string | null }>;
  evidenceRefs: string[];
};

export type CandidateCrmResume = {
  accountSpaceId: string;
  observedAt: string;
  resumeHash: string;
  numericId: string | null;
  title: string;
  url: string;
  historyUrl: string | null;
  detailParts: string[];
  employmentTypes: string[];
  desiredSalaryAmount: number | null;
  desiredSalaryCurrency: string | null;
  desiredAreaText: string | null;
  manualRenewalText: string | null;
  recommendationText: string | null;
  recommendationKind: string | null;
  suitableVacancyCount: number | null;
  hasRecommendations: boolean;
  actionsAvailable: string[];
  metrics: Array<{
    metricWindow: "week" | "new" | "all_time" | "current";
    impressions: number | null;
    views: number | null;
    invitationsPrimary: number | null;
    invitationsSecondary: number | null;
    suitableVacancies: number | null;
    rawDisplay: string | null;
  }>;
  evidenceRefs: string[];
};

export type CandidateCrmCandidateGraph = {
  profiles: CandidateCrmCandidateProfile[];
  resumes: CandidateCrmResume[];
};

export type CandidateCrmVacancyEvaluation = {
  evaluationId: string;
  accountSpaceId: string;
  sessionId: string;
  vacancyId: string;
  /** Provider/source discriminator captured with the vacancy snapshot. */
  sourceId?: string | null;
  /** When HH itself was scraped; distinct from when the workflow terminal was recorded. */
  vacancyObservedAt?: string | null;
  vacancyTitle: string | null;
  employerId: string | null;
  employerName: string | null;
  employerUrl: string | null;
  vacancyUrl: string;
  salary: string | null;
  experience: string | null;
  employment: string | null;
  hiringFormats: string | null;
  schedule: string | null;
  workingHours: string | null;
  workFormat: string | null;
  location: string | null;
  employerRating: string | null;
  employerReviewsCount: string | null;
  employerBadges: string[];
  route: "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD" | null;
  analysisReusable: boolean;
  workflowSettled: boolean;
  terminalKind: string;
  reasonCode: string;
  evaluatedAt: string;
  employerContacts: CandidateCrmEmployerContact[];
  directCompanyRepresentativeContacts: string | null;
  fitCapsule?: CandidateCrmVacancyReasoning | null;
  pay?: Stage1PayBlock | null;
  facts?: Stage1FactsBlock | null;
  fitDetail?: Stage1FitDetailBlock | null;
  fitContractDetail?: FitContractStage1Detail | null;
  contractRev?: number | null;
  derivedRoute?: "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD" | null;
  stage1Diagnostics?: Stage1Diagnostic[];
  vacancyTextHash?: string | null;
  evidenceRefs: string[];
};

export type CandidateCrmVacancyEvaluationCursor = {
  evaluatedAt: string;
  evaluationId: string;
};

export type CandidateCrmVacancyEvaluationPageQuery = {
  after?: CandidateCrmVacancyEvaluationCursor;
  limit?: number;
};

export type CandidateCrmVacancyEvaluationPage = {
  evaluations: CandidateCrmVacancyEvaluation[];
  nextCursor: CandidateCrmVacancyEvaluationCursor | null;
};

export type CandidateCrmCompanyEvaluationCursor = {
  evaluatedAt: string;
  evaluationId: string;
};

export type CandidateCrmCompanyEvaluationPageQuery = {
  after?: CandidateCrmCompanyEvaluationCursor;
  limit?: number;
};

export type CandidateCrmCompanyEvaluationPage = {
  companies: CandidateCrmCompany[];
  total: number;
  nextCursor: CandidateCrmCompanyEvaluationCursor | null;
};

export type CandidateCrmVacancyReasoning = {
  role: string | null;
  match: string | null;
  mismatch: string | null;
  salary: string | null;
  directCompanyRepresentativeContacts: string | null;
  diagnostic: string | null;
};

export type CandidateCrmSituationSummary = {
  source: "deterministic" | "ai";
  generatedAt: string;
  inputHash: string;
  headline: string;
  brief: string[];
  priorityActionIds: string[];
  risks: string[];
  evidenceRefs: string[];
};

export type CandidateCrmSummaryGeneration = {
  state: "idle" | "ready" | "queued" | "generating" | "waiting" | "failed";
  inputHash: string;
  generatedAt: string | null;
  lastAttemptAt: string | null;
  reason: "auto_apply_active" | "collection_active" | "autopilot_active" | "autopilot_paused" | "consent_required" | "deepseek_unavailable" | "browser_busy" | "invalid_response" | null;
};

export type CandidateCrmRequiredAction = {
  actionId: string;
  opportunityId: string;
  kind: Exclude<CandidateCrmActionKind, "none">;
  status: "open";
  waitingParty: CandidateCrmWaitingParty;
  deadline: string | null;
  confidence: "provider_fact" | "deterministic" | "inferred";
  evidenceRefs: string[];
};

export type CandidateCrmConversationProjection = {
  conversationId: string;
  chatId: string;
  opportunityId: string;
  mode: CandidateCrmConversationMode;
  waitingParty: CandidateCrmWaitingParty;
  unreadCount: number;
  lastMessageAt: string | null;
  lastHumanMessageAt: string | null;
  latestMessage: {
    actor: "candidate" | "recruiter" | "automation";
    text: string;
    at: string;
    evidenceRef: string;
  } | null;
  humanRecruiterMessages: number;
  candidateMessages: number;
  automationMessages: number;
  systemMessages: number;
  autopilotEnabled: boolean;
  evidenceRefs: string[];
};

export type CandidateCrmConversationMessage = {
  messageId: string;
  actor: "candidate" | "recruiter" | "automation" | "system";
  actorName: string | null;
  actorId: string | null;
  createdAt: string;
  messageType: string;
  text: string;
  automationKind: string | null;
  workflowState: string | null;
  workflowTransitionId: string | null;
  workflowTopicId: string | null;
  declinedByApplicant: boolean | null;
  canEdit: boolean | null;
  canDelete: boolean | null;
  onlyVisibleForMyType: boolean | null;
  hasContent: boolean | null;
  hidden: boolean | null;
  shouldCheckLinks: boolean | null;
  resourceIds: Record<string, string[]>;
  structuredResources: Array<{ kind: string; resourceId: string; attributes: Record<string, string | number | boolean | null>; truncated: boolean }>;
};

export type CandidateCrmConversationDetail = {
  schemaVersion: 1;
  conversationId: string;
  opportunityId: string;
  accountSpaceId: string;
  chatId: string;
  title: string | null;
  subtitle: string | null;
  sourceUrl: string;
  totalMessages: number;
  truncated: boolean;
  historyComplete: boolean;
  resourcesTruncated: boolean;
  state: {
    conversationType: string;
    applicantState: string | null;
    initialTopicType: string | null;
    currentTopicType: string | null;
    topicSource: string | null;
    availableTransitions: string[];
    videoInterviewState: string | null;
    applicantQuestionState: string | null;
    unreadCount: number;
    pinned: boolean | null;
    notificationEnabled: boolean | null;
    writeAllowed: boolean | null;
    writeDisabledReasons: string[];
    enabledOperations: string[];
    ownerViolatesRules: boolean | null;
    ownerEmployerId: string | null;
    ownerEmployerState: string | null;
    lastViewedByOpponentMessageId: string | null;
    lastViewedByCurrentUserMessageId: string | null;
    onlineUntilTime: string | null;
    lastActivityTime: string | null;
    callAvailable: boolean | null;
    responseReminderAllowed: boolean | null;
    sendFileAllowed: boolean | null;
    hasAutomationParticipant: boolean;
  };
  participants: Array<{
    participantId: string;
    name: string | null;
    type: string | null;
    isCurrentUser: boolean;
    isBot: boolean;
    externalId: string | null;
    key: string | null;
    employerManagerId: string | null;
    entityId: string | null;
    roleName: string | null;
    roleDisplay: string | null;
    lastActivityTime: string | null;
    onlineUntilTime: string | null;
  }>;
  missingResources: Record<string, string[]>;
  resumeHashById: Record<string, string>;
  resourceSnapshots: Array<{ kind: string; resourceId: string; attributes: Record<string, string | number | boolean | null>; truncated: boolean }>;
  negotiationTopics: Array<{
    negotiationTopicId: string;
    vacancyId: string | null;
    resumeId: string | null;
    initialTopicType: string | null;
    currentTopicType: string | null;
    initialApplicantState: string | null;
    currentApplicantState: string | null;
  }>;
  messages: CandidateCrmConversationMessage[];
};

export type CandidateCrmOpportunity = {
  opportunityId: string;
  accountSpaceId: string;
  negotiationTopicId: string | null;
  vacancyId: string | null;
  vacancyTitle: string | null;
  employerId: string | null;
  employerName: string | null;
  chatId: string | null;
  resumeId: string | null;
  hiringStage: CandidateCrmHiringStage;
  providerState: string | null;
  providerSubState: string | null;
  funnelStage: string | null;
  conversationMode: CandidateCrmConversationMode;
  waitingParty: CandidateCrmWaitingParty;
  requiredAction: { kind: CandidateCrmActionKind; status: "open" | "none"; deadline?: string | null };
  companyInterest: CandidateCrmCompanyInterest;
  isTerminal: boolean;
  autopilotEnabled: boolean;
  lastActivityAt: string | null;
  engagement: {
    resumeViews14d: number;
    distinctViewDays14d: number;
    viewedResumeCount14d: number;
    humanRecruiterMessages: number;
    candidateMessages: number;
    automationMessages: number;
    nonRejectionCompanyMessages?: number;
    unreadMessages: number;
  };
  evidenceRefs: string[];
};

export type CandidateCrmCompany = {
  companyId: string;
  accountSpaceId: string;
  employerId: string | null;
  employerName: string | null;
  employerUrl: string | null;
  siteUrl: string | null;
  descriptionText: string | null;
  /** Optional for archived schema-v1 snapshots; fresh projections always provide it. */
  detailsText?: string | null;
  logoUrl?: string | null;
  address?: string | null;
  industries?: string | null;
  category?: string | null;
  rating?: string | null;
  reviewCount?: string | null;
  recommendation?: string | null;
  vacancyCount?: number | null;
  badges?: string[];
  companyInterest: CandidateCrmCompanyInterest;
  opportunityCount: number;
  activeOpportunityCount: number;
  evaluatedVacancyCount: number;
  resumeViews14d: number;
  distinctViewDays14d: number;
  viewedResumeCount14d: number;
  humanRecruiterMessages: number;
  automationMessages: number;
  openActionCount: number;
  lastActivityAt: string | null;
  representatives: CandidateCrmCompanyRepresentative[];
  intelligence: CandidateCrmCompanyIntelligence;
  evidenceRefs: string[];
};

export type CandidateCrmCompanyRepresentative = {
  representativeId: string;
  name: string;
  role: string | null;
  contacts: string | null;
  source: "manual";
  updatedAt: string;
};

export type CandidateCrmCompanyIntelligenceTrigger = "resume_views_over_two" | "non_rejection_company_message" | "interview_or_call";

export type CandidateCrmCompanyResearchReport = {
  generatedAt: string;
  headline: string;
  summary: string[];
  strengths: string[];
  risks: string[];
  interviewQuestions: string[];
  sources: Array<{ title: string; url: string }>;
};

export type CandidateCrmCompanyIntelligence = {
  currentLevel: 1 | 2 | 3;
  level2: {
    eligible: boolean;
    triggerReasons: Array<Extract<CandidateCrmCompanyIntelligenceTrigger, "resume_views_over_two" | "non_rejection_company_message">>;
    status: "locked" | "pending" | "ready" | "failed";
    autoWatch: boolean;
    snapshotCount: number;
    lastSnapshotAt: string | null;
    nextAutoRefreshAt: string | null;
    retryAt: string | null;
    errorCode: string | null;
    lastChangedAt: string | null;
    vacancies: Array<{
      vacancyId: string;
      title: string | null;
      vacancyUrl: string;
      address: string | null;
      company: string | null;
      employerUrl: string | null;
      responsibilitySnippet: string | null;
      requirementSnippet: string | null;
    }>;
    vacanciesTruncated: boolean;
  };
  level3: {
    eligible: boolean;
    triggerReasons: Array<Extract<CandidateCrmCompanyIntelligenceTrigger, "interview_or_call">>;
    status: "available" | "running" | "ready" | "failed";
    requiresConfirmation: true;
    requestedAt: string | null;
    completedAt: string | null;
    errorCode: string | null;
    report: CandidateCrmCompanyResearchReport | null;
  };
};

export type CandidateCrmActivityEvent = {
  eventId: string;
  accountSpaceId: string;
  companyId: string;
  employerId: string | null;
  employerName: string | null;
  vacancyId: string | null;
  opportunityId: string | null;
  chatId: string | null;
  occurredAt: string;
  kind: "application" | "invitation" | "stage" | "resume_view" | "candidate_message" | "recruiter_message" | "automation_message" | "system_message";
  stage: CandidateCrmHiringStage | null;
  text: string | null;
  count: number | null;
};

export type CandidateCrmActivityCursor = {
  occurredAt: string;
  eventId: string;
};

export type CandidateCrmCompanyActivityQuery = {
  companyId: string;
  after?: CandidateCrmActivityCursor;
  limit?: number;
};

export type CandidateCrmCompanyActivityPage = {
  events: CandidateCrmActivityEvent[];
  total: number;
  nextCursor: CandidateCrmActivityCursor | null;
};

export type CandidateCrmSnapshot = {
  schemaVersion: 1;
  generatedAt: string;
  sourceUpdatedAt: string;
  lastCollectionAt: string | null;
  sourceCompleteness: CandidateCrmSourceCompleteness;
  sourceErrors: string[];
  /** Durable result of the latest collection, including successful zero-row surfaces. */
  sourceOutcomes?: CandidateCrmSourceOutcome[];
  lookbackDays: 14;
  freshness: "empty" | "fresh" | "stale";
  totals: {
    opportunities: number;
    activeOpportunities: number;
    companies: number;
    conversations: number;
    openActions: number;
    unreadMessages: number;
    evaluatedVacancies: number;
  };
  /** Additive in transport schema v1 so archived snapshots remain readable. */
  candidate?: CandidateCrmCandidateGraph;
  opportunities: CandidateCrmOpportunity[];
  companies: CandidateCrmCompany[];
  conversations: CandidateCrmConversationProjection[];
  actions: CandidateCrmRequiredAction[];
  vacancyEvaluations: CandidateCrmVacancyEvaluation[];
  /** One deduplicated fact stream; UI may reuse company-only resume views in each related vacancy without changing aggregates. */
  activityEvents?: CandidateCrmActivityEvent[];
  /**
   * Cursor for the next encrypted SQLite page. It is optional so archived
   * schema-v1 snapshots and pure domain projections remain readable.
   */
  vacancyEvaluationNextCursor?: CandidateCrmVacancyEvaluationCursor | null;
  /** Evaluation-only companies are independently paged so a snapshot never mounts the lifetime company corpus. */
  companyEvaluationTotal?: number;
  companyEvaluationNextCursor?: CandidateCrmCompanyEvaluationCursor | null;
};

export type CandidateCrmCollectionState = {
  status: "idle" | "scheduled" | "running" | "interrupted";
  currentRunKind: "activity" | "full" | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  nextScheduledAt: string | null;
  activityIntervalMinutes: 15;
  fullIntervalMinutes: 60;
  progress: CandidateCrmCollectionProgress | null;
  blockedReason: "auto_apply_active" | "no_hh_accounts" | "hh_identity_unavailable" | "hh_accounts_partial" | "hh_subject_conflict" | null;
  /** True until every provider chat has been opened and its available history has been imported once. */
  initialChatSyncRequired?: boolean;
};

export type CandidateCrmCollectionProgress = {
  runId: string;
  updatedAt: string;
  collectionKind: "activity" | "full";
  accountIndex: number;
  accountCount: number;
  stage: "starting" | "profile" | "resumes" | "resume_history" | "negotiations" | "chat_index" | "chat_history" | "enrichment" | "committing";
  completedUnits: number;
  totalUnits: number;
  observedEntities: number;
  errorCount: number;
  detail?: string | null;
  currentItem?: string | null;
  discoveredChats?: number;
  visitedChats?: number;
  messagesRead?: number;
};

export type CandidateCrmBackendSnapshot = {
  collection: CandidateCrmCollectionState;
  crm: CandidateCrmSnapshot;
  autopilot: CandidateCrmAutopilotSnapshot;
  summary: CandidateCrmSituationSummary;
  summaryGeneration: CandidateCrmSummaryGeneration;
};
import type { Stage1Diagnostic, Stage1FactsBlock, Stage1FitDetailBlock, Stage1PayBlock } from "../ai/RouteOutcome";
import type { FitContractStage1Detail } from "../fit-contract/FitContract";
