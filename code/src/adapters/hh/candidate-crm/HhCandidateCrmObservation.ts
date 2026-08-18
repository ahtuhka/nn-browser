export type HhCandidateCrmSurface = "profile" | "resumes" | "negotiations" | "resume_history" | "employer" | "employer_vacancies" | "chat_index" | "chat";
export type HhCandidateCrmStatus = "ready" | "login_required" | "captcha" | "unavailable" | "parse_failed";
export type HhCandidateCrmCompleteness = "complete" | "partial" | "empty_confirmed";
export type HhConversationActorKind = "candidate" | "recruiter" | "automation" | "system";
export type HhAutomationKind = "hh_ai_assistant" | "hh_platform_bot" | "employer_robot" | "unknown_automation";

type BaseObservation = {
  schemaVersion: 2;
  observationName: "candidate_crm_observed";
  surface: HhCandidateCrmSurface;
  status: HhCandidateCrmStatus;
  completeness: HhCandidateCrmCompleteness;
  observedAt: string;
  url: string;
  diagnostics: string[];
};

export type HhResumeMetricSnapshot = {
  fieldPresence?: Record<string, boolean>;
  metricWindow: "week" | "new" | "all_time" | "current";
  impressions: number | null;
  views: number | null;
  invitationsPrimary: number | null;
  invitationsSecondary: number | null;
  suitableVacancies: number | null;
  rawDisplay: string | null;
};

export type HhResumeSummary = {
  fieldPresence?: Record<string, boolean>;
  /** Inventory presence only; it does not claim employer visibility or response usability. */
  providerPresence: "listed";
  resumeHash: string;
  numericId: string | null;
  title: string;
  url: string;
  historyUrl: string | null;
  viewsText: string | null;
  invitationsText: string | null;
  upkeepText: string | null;
  detailsText: string | null;
  detailParts: string[];
  employmentTypes: string[];
  desiredSalaryAmount: number | null;
  desiredSalaryCurrency: string | null;
  desiredAreaText: string | null;
  recommendationText: string | null;
  recommendationKind: string | null;
  suitableVacancyCount: number | null;
  hasRecommendations: boolean;
  actionsAvailable: string[];
  metrics: HhResumeMetricSnapshot[];
};

export type HhCandidateProfileObservation = BaseObservation & {
  surface: "profile";
  profile: {
    fieldPresence?: Record<string, boolean>;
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
    artifacts: Array<{
      artifactId: string;
      state: string | null;
      type: string | null;
      artifactType: string | null;
      bigUrl: string | null;
      largeUrl: string | null;
      previewUrl: string | null;
      avatarUrl: string | null;
      createdAt: string | null;
    }>;
  };
  resumes: HhResumeSummary[];
};

export type HhResumesObservation = BaseObservation & {
  surface: "resumes";
  resumes: HhResumeSummary[];
};

export type HhNegotiationsObservation = BaseObservation & {
  surface: "negotiations";
  filter: string | null;
  providerStateFilter: string | null;
  listRootFound: boolean;
  emptyStateText: string | null;
  tabs: Array<{
    key: string;
    label: string;
    count: number | null;
    selected: boolean;
    url: string | null;
  }>;
  page: number;
  pageCount: number;
  nextPageUrl: string | null;
  items: Array<{
    fieldPresence?: Record<string, boolean>;
    negotiationTopicId: string | null;
    vacancyId: string;
    vacancyTitle: string;
    vacancyUrl: string;
    employerId: string | null;
    employerName: string | null;
    employerUrl: string | null;
    chatId: string | null;
    resumeId: string | null;
    state: string | null;
    providerState: string | null;
    providerSubState: string | null;
    funnelStage: string | null;
    initialTopicType: string | null;
    currentTopicType: string | null;
    topicSource: string | null;
    availableTransitions: string[];
    videoInterviewState: string | null;
    applicantQuestionState: string | null;
    createdAt: string | null;
    activityAt: string | null;
    activityLabel: string | null;
    employerActivityText: string | null;
    responseRatePercent: number | null;
    hasChat: boolean;
    hasText: boolean | null;
    hasNewMessages: boolean | null;
    viewedByOpponent: boolean | null;
    hasResponseLetter: boolean | null;
    archived: boolean | null;
    deleted: boolean | null;
    responseSummary: string | null;
    actionsAvailable: string[];
    conversationMessagesCount: number | null;
  }>;
};

export type HhResumeHistoryObservation = BaseObservation & {
  surface: "resume_history";
  resumeHash: string;
  resumeTitle: string | null;
  newViews: number | null;
  totalViews: number | null;
  page: number;
  pageCount: number;
  nextPageUrl: string | null;
  days: Array<{
    date: string | null;
    dateLabel: string;
    views: Array<{
      employerId: string | null;
      employerName: string;
      employerUrl: string | null;
      count: number;
      time: string | null;
      times: string[];
      timeRaw: string | null;
    }>;
  }>;
};

export type HhChatIndexItem = {
  chatId: string;
  conversationType: string;
  currentParticipantId: string;
  title: string | null;
  subtitle: string | null;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessageText: string | null;
  vacancyId: string | null;
  resumeId: string | null;
  negotiationTopicId: string | null;
  hasAutomationSignal: boolean;
};

export type HhEmployerObservation = BaseObservation & {
  surface: "employer";
  employerId: string;
  name: string | null;
  descriptionFound?: boolean;
  descriptionText: string;
  detailsFound?: boolean;
  detailsText: string;
  siteUrl: string | null;
  logoUrl: string | null;
  address: string | null;
  industries: string | null;
  category: string | null;
  rating: string | null;
  reviewCount: string | null;
  recommendation: string | null;
  vacancyCount: number | null;
  badges: string[];
};

export type HhEmployerVacanciesObservation = BaseObservation & {
  surface: "employer_vacancies";
  employerId: string;
  availabilityState: "available" | "empty" | "hidden_by_applicant" | "unknown";
  page: number;
  pageCount: number;
  hasNextPage: boolean;
  vacancies: Array<{
    vacancyId: string;
    title: string | null;
    company: string | null;
    employerUrl: string | null;
    address: string | null;
    responsibilitySnippet: string | null;
    requirementSnippet: string | null;
    vacancyUrl: string;
  }>;
};

export type HhChatIndexObservation = BaseObservation & {
  surface: "chat_index";
  page: number;
  pageCount: number;
  total: number | null;
  hasNextPage: boolean;
  chats: HhChatIndexItem[];
};

export type HhConversationMessage = {
  messageId: string;
  chatId: string;
  createdAt: string;
  messageType: string;
  text: string;
  actorKind: HhConversationActorKind;
  actorName: string | null;
  actorId: string | null;
  automationKind: HhAutomationKind | null;
  classificationSignal: string;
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
  structuredResources: Array<{
    kind: string;
    resourceId: string;
    attributes: Record<string, string | number | boolean | null>;
    truncated?: boolean;
  }>;
  resourcesTruncated?: boolean;
};

export type HhChatObservation = BaseObservation & {
  surface: "chat";
  fieldPresence?: Record<string, boolean>;
  chatId: string;
  conversationType: string;
  currentParticipantId: string;
  vacancyId: string | null;
  resumeId: string | null;
  negotiationTopicId: string | null;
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
  missingResources: Record<string, string[]>;
  resumeHashById: Record<string, string>;
  resourceSnapshots: Array<{
    kind: string;
    resourceId: string;
    attributes: Record<string, string | number | boolean | null>;
    truncated?: boolean;
  }>;
  resourcesTruncated?: boolean;
  historyComplete?: boolean;
  hasAutomationParticipant: boolean;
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
  negotiationTopics: Array<{
    negotiationTopicId: string;
    vacancyId: string | null;
    resumeId: string | null;
    initialTopicType: string | null;
    currentTopicType: string | null;
    initialApplicantState: string | null;
    currentApplicantState: string | null;
  }>;
  messages: HhConversationMessage[];
};

export type HhCandidateCrmObservation =
  | HhCandidateProfileObservation
  | HhResumesObservation
  | HhNegotiationsObservation
  | HhResumeHistoryObservation
  | HhEmployerObservation
  | HhEmployerVacanciesObservation
  | HhChatIndexObservation
  | HhChatObservation;
