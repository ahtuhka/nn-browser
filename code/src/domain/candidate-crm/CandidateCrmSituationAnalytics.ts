import type { Stage1Diagnostic } from "../ai/RouteOutcome";
import type { FitContractMeasurement, FitContractVerdict } from "../fit-contract/FitContract";

export type CandidateCrmSituationPreset = "7d" | "30d" | "90d" | "all";
export type CandidateCrmSalaryScope = "good" | "good_and_meh";
export type CandidateCrmFunnelMode = "cohort" | "events";

export type CandidateCrmSituationQuery = {
  range: { kind: "preset"; preset: CandidateCrmSituationPreset } | { kind: "custom"; from: string; to: string };
  salaryScope: CandidateCrmSalaryScope;
  timeZone: string;
  companyOffset?: number;
  companyLimit?: number;
  funnelMode?: CandidateCrmFunnelMode;
};

export type CandidateCrmResumeViewTimelineCursor = {
  occurredAt: string;
  eventKey: string;
};

export type CandidateCrmResumeViewTimelineQuery = {
  from: string;
  to: string;
  after?: CandidateCrmResumeViewTimelineCursor;
  limit?: number;
};

export type CandidateCrmResumeViewTimelinePage = {
  rows: Array<{
    occurredAt: string;
    viewCount: number;
    approximate: boolean;
    resumeKey: string;
    companyKey: string;
    employerId: string | null;
  }>;
  nextCursor: CandidateCrmResumeViewTimelineCursor | null;
};

export type CandidateCrmFunnelStageId =
  | "taken_into_work"
  | "eligible"
  | "applied"
  | "seen"
  | "replied"
  | "interest"
  | "negotiations"
  | "offer";

export type CandidateCrmOpportunityStageEvidenceSource = "user" | "ai";
export type CandidateCrmOpportunityStageEvidence = "negotiations" | "offer";
export type CandidateCrmOpportunityStageEvidenceMutationInput = {
  accountSpaceId: string;
  vacancyId: string;
  stage: CandidateCrmOpportunityStageEvidence;
  source: CandidateCrmOpportunityStageEvidenceSource;
  action: "set" | "clear";
  occurredAt?: string;
  evidenceRefs?: string[];
  classifier?: {
    model: string;
    promptVersion: string;
    taxonomyVersion: string;
  };
};

export type CandidateCrmSituationAnalytics = {
  schemaVersion: 1;
  generatedAt: string;
  timeZone: string;
  range: {
    kind: CandidateCrmSituationQuery["range"]["kind"];
    preset: CandidateCrmSituationPreset | null;
    from: string;
    to: string;
    comparisonFrom: string;
    comparisonTo: string;
  };
  coverage: {
    startedAt: string | null;
    runtimeStartedAt: string | null;
    crmFactStartedAt: string | null;
    lastArchivedAt: string | null;
    runtimeSessionCount: number;
    crmCollectionCount: number;
    stageTiming: "exact" | "first_observed_15m" | "mixed" | "unavailable";
    limitations: string[];
  };
  marketBrief: {
    state: "waiting" | "queued" | "generating" | "ready" | "stale" | "failed";
    generatedAt: string | null;
    inputHash: string | null;
    headline: string;
    bullets: string[];
    sessionCount: number;
    includedSessionCount: number;
    detailedSessionCount: number;
    excludedSessionCount: number;
    source: "deepseek" | "deterministic";
  };
  marketCapsules?: CandidateCrmMarketCapsuleAnalytics;
  fitContractTimeline?: CandidateCrmFitContractTimeline;
  funnel: {
    mode: CandidateCrmFunnelMode;
    basis: "vacancy_taken_into_work_in_period";
    asOf: string;
    cohortSize: number;
    stages: Array<{
      stage: CandidateCrmFunnelStageId;
      count: number;
      previousCount: number;
      conversionFromPrevious: number | null;
      changeVsPreviousPeriod: number | null;
      unknownCount: number;
    }>;
    biggestLoss: { from: CandidateCrmFunnelStageId; to: CandidateCrmFunnelStageId; lost: number; lossRate: number | null } | null;
    outcomes: {
      rejected: number;
      withdrawn: number;
      archived: number;
    };
    routeDistribution: {
      good: number;
      meh: number;
      bad: number;
      errors: number;
    };
    messageDistribution: {
      people: number;
      bots: number;
    };
    timings: Array<{
      from: CandidateCrmFunnelStageId;
      to: CandidateCrmFunnelStageId;
      averageHours: number | null;
      medianHours: number | null;
      sampleSize: number;
      precision: "exact" | "first_observed_15m" | "mixed";
    }>;
  };
  salary: {
    scope: CandidateCrmSalaryScope;
    currency: "RUB";
    basis: "monthly_midpoint";
    knownCount: number;
    unknownCount: number;
    median: number | null;
    bins: Array<{ from: number; to: number; count: number }>;
    coverage: {
      grossCount: number;
      netCount: number;
      taxUnspecifiedCount: number;
      openBoundCount: number;
      foreignCurrencyCount: number;
      nonMonthlyCount: number;
    };
  };
  routeTrend: Array<{ date: string; good: number; meh: number; bad: number }>;
  resumePerformance: Array<{
    resumeKey: string;
    label: string;
    views: number;
    applications: number;
    externalContacts: number;
    interviews: number;
    offers: number;
    mappingCoverage: "views_only" | "complete";
  }>;
  unmappedResumeOutcomes: {
    applications: number;
    externalContacts: number;
    interviews: number;
    offers: number;
    reason: "resume_id_hash_alias_unverified";
  };
  activityPatterns: {
    byHour: Array<{ hour: number; views: number; replies: number }>;
    byWeekday: Array<{ weekday: number; views: number; replies: number }>;
    approximateViewCount: number;
  };
  actorDynamics: Array<{ date: string; humanTouched: number; botOnly: number; handoff: number; humanShare: number | null; goodShare: number | null }>;
  portfolio: {
    activeCompanyCount: number;
    topCompanyShare: number | null;
    hhi: number | null;
    effectiveCompanyCount: number | null;
    remainingIfLeaderLeaves: number;
    assessment: "empty" | "fragile" | "concentrated" | "diversified";
  };
  companyRanking: {
    total: number;
    offset: number;
    limit: number;
    rows: Array<{
      rank: number;
      companyKey: string;
      companyId: string | null;
      employerId: string | null;
      label: string;
      bestStage: string;
      currentStage: string;
      isActive: boolean;
      views: number;
      humanMessages: number;
      botMessages: number;
      activeOpportunities: number;
      scoreBand: "priority" | "strong" | "promising" | "watch";
      reason: string;
      lastSignalAt: string | null;
    }>;
  };
};

export type CandidateCrmFunnelStageQuery = {
  from: string;
  to: string;
  stage: CandidateCrmFunnelStageId;
  mode: CandidateCrmFunnelMode;
  limit?: number;
};

export type CandidateCrmFunnelStageRow = {
  vacancyKey: string;
  origin: "autoapply" | "provider_observed";
  route: string | null;
  collectedAt: string;
  evaluatedAt: string | null;
  appliedAt: string | null;
  seenAt: string | null;
  repliedAt: string | null;
  interestAt: string | null;
  negotiationsAt: string | null;
  offerAt: string | null;
  vacancyId: string | null;
  vacancyTitle: string | null;
  vacancyUrl: string | null;
  employerName: string | null;
  companyId: string | null;
  hiringStage: string | null;
};

export type CandidateCrmFunnelStagePage = {
  stage: CandidateCrmFunnelStageId;
  mode: CandidateCrmFunnelMode;
  total: number;
  rows: CandidateCrmFunnelStageRow[];
};

export type CandidateCrmSituationTimelineQuery = {
  from: string;
  to: string;
  bucketMinutes?: number;
};

export type CandidateCrmSituationTimeline = {
  from: string;
  to: string;
  bucketMinutes: number;
  buckets: Array<{
    bucketStart: string;
    applications: number;
    resumeViews: number;
    approximateResumeViews: number;
    responses: number;
    interests: number;
  }>;
  sessions: Array<{
    startedAt: string;
    endedAt: string | null;
    sessionState: string;
    mode: string;
  }>;
};

export type CandidateCrmMarketCapsuleQuery = {
  from: string;
  to: string;
};

export type CandidateCrmMarketFloorBucket = "STATED" | "ZERO" | "SILENT";
export type CandidateCrmMarketArchetypeSignature = {
  buyPrimary: "TIME" | "ROLE" | "STANDBY" | "UNITS" | "WINS";
  floorBucket: CandidateCrmMarketFloorBucket;
  trust: "OPEN" | "VAGUE" | "HYPE";
};
export type CandidateCrmMarketShare = {
  count: number;
  denominator: number;
  weightedShare: number | null;
  presentation: "percent" | "count";
};
export type CandidateCrmMarketPercentileBand = {
  currency: string;
  sampleSize: number;
  minimumSampleSize: number;
  sufficient: boolean;
  p10: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
};
export type CandidateCrmMarketGatedMetric = {
  sampleSize: number;
  minimumSampleSize: number;
  sufficient: boolean;
  value: number | null;
};
/*
  Числовое наблюдение порога: то же, что и полоса по валютам, но подписью
  служит единица самой проверки — рубли, часы в неделю, дни в офисе.
*/
export type CandidateCrmMarketNumberBand = {
  unit: string | null;
  sampleSize: number;
  minimumSampleSize: number;
  sufficient: boolean;
  p10: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
};

/*
  Карточка персонального дашборда — по одной на каждую проверку контракта.

  Состав дашборда не зашит в код: сколько проверок человек подтвердил, столько
  карточек он и увидит, в том же порядке важности, в каком их выстроил
  компилятор. Тип измерения решает, чем карточка наполнена: у порога есть
  распределение чисел, у шкалы — доли ступеней, у категории — области, у
  бинарной — только доли вердиктов.

  Доли считаются от вакансий, где проверка применима: NA выведен из
  знаменателя, иначе «57% не учитывают пользу» окажется посчитанным от другого
  множества, чем то, о котором говорит сам заголовок.
*/
export type CandidateCrmMarketCheckStat = {
  slug: string;
  kind: "HARD" | "SOFT";
  measurement: FitContractMeasurement;
  label: string;
  /** Глагольная фраза контракта, из которой собирается заголовок карточки. */
  phrase: string | null;
  contractRev: number | null;
  applicableCount: number;
  verdicts: Array<{ verdict: FitContractVerdict; share: CandidateCrmMarketShare }>;
  met: CandidateCrmMarketShare;
  missed: CandidateCrmMarketShare;
  partial: CandidateCrmMarketShare;
  /** Вакансия про это молчит — отдельный сигнал, а не провал. */
  silent: CandidateCrmMarketShare;
  numbers: CandidateCrmMarketNumberBand | null;
  bands: Array<{ band: string; share: CandidateCrmMarketShare }>;
  tags: Array<{ tag: string; share: CandidateCrmMarketShare }>;
};

export type CandidateCrmMarketArchetype = {
  kind: "archetype" | "tail";
  key: string;
  signature: CandidateCrmMarketArchetypeSignature | null;
  name: string;
  share: CandidateCrmMarketShare;
  formats: Array<{ value: "REMOTE" | "HYBRID" | "ONSITE" | "FIELD" | "CHOICE" | "UNSTATED"; share: CandidateCrmMarketShare }>;
  strings: Array<{ value: "BOSS" | "TEAM" | "CROWD" | "TRAP" | "FUTURE"; share: CandidateCrmMarketShare }>;
  floorBands: CandidateCrmMarketPercentileBand[];
  dreamToFloor: CandidateCrmMarketGatedMetric;
  checkFailRates: Array<{
    check: string;
    contractRev: number | null;
    share: CandidateCrmMarketShare;
  }>;
  advertisedGap: Array<{ currency: string; metric: CandidateCrmMarketGatedMetric }>;
};
export type CandidateCrmMarketTargetBonus = "OPEN" | "REMOTE" | "CHOICE" | "STRONG_FLOOR" | "GOOD_ROUTE" | "LEVERAGE";
export type CandidateCrmMarketTarget = {
  lookupKey: string;
  score: number;
  bonuses: CandidateCrmMarketTargetBonus[];
  signature: CandidateCrmMarketArchetypeSignature;
  archetypeName: string;
  floor: number | null;
  currency: string | null;
  format: "REMOTE" | "HYBRID" | "ONSITE" | "FIELD" | "CHOICE" | "UNSTATED";
  vacancyTitle: string | null;
  employerName: string | null;
  vacancyUrl: string | null;
};

export type CandidateCrmMarketCapsuleAnalytics = {
  sampleSize: number;
  thresholds: {
    minPercentN: number;
    minPercentileN: number;
    minGapN: number;
  };
  health: {
    totalEvaluated: number;
    payRecognized: number;
    factsRecognized: number;
    fitDetailRecognized: number;
    diagnostics: Array<{ code: Stage1Diagnostic; count: number; share: CandidateCrmMarketShare }>;
  };
  portfolio: {
    eligibleCount: number;
    weightedTotal: number;
    coveredShare: number;
    groups: CandidateCrmMarketArchetype[];
  };
  transparency: {
    guaranteedPart: Array<{ value: CandidateCrmMarketFloorBucket; share: CandidateCrmMarketShare }>;
    trust: Array<{ value: "OPEN" | "VAGUE" | "HYPE"; share: CandidateCrmMarketShare }>;
  };
  guaranteedFloor: {
    bands: CandidateCrmMarketPercentileBand[];
    silentCount: number;
    zeroCount: number;
  };
  personal: {
    checkFailRates: CandidateCrmMarketArchetype["checkFailRates"];
    /** Дашборд по свежайшей ревизии контракта, у которой есть замеры в окне. */
    checkStats: CandidateCrmMarketCheckStat[];
    oddsVsRoute: Array<{ odds: "HIGH" | "MID" | "LOW" | "UNKNOWN"; route: "ROUTE_GOOD" | "ROUTE_MEH" | "ROUTE_BAD"; count: number }>;
    targets: CandidateCrmMarketTarget[];
  };
  trust: Array<{ value: "OPEN" | "VAGUE" | "HYPE" | "UNKNOWN"; count: number }>;
  floor: {
    knownCount: number;
    explicitZeroCount: number;
    unknownCount: number;
    percentiles: { p25: number | null; p50: number | null; p75: number | null; p90: number | null };
    byCurrency: Array<{
      currency: string;
      knownCount: number;
      explicitZeroCount: number;
      percentiles: { p25: number | null; p50: number | null; p75: number | null; p90: number | null };
    }>;
  };
  checkFailRates: Array<{ check: "remote" | "base_pay" | "no_pure_commission" | "halal" | "leverage" | "role_feasible" | "workload"; failCount: number; observedCount: number; failShare: number | null }>;
  reasons: Array<{ value: string; count: number }>;
  buyPrimary: Array<{ value: string; count: number }>;
  buyCombinations: Array<{ value: string; count: number }>;
  format: Array<{ value: string; count: number }>;
  oddsVsRoute: Array<{ odds: string; route: string; count: number }>;
  salaryGap: {
    sampleSize: number;
    positiveGapCount: number;
    positiveGapShare: number | null;
    medianAdvertisedMinimumMinusFloor: number | null;
    p90AdvertisedMinimumMinusFloor: number | null;
    byCurrency: Array<{
      currency: string;
      sampleSize: number;
      positiveGapCount: number;
      positiveGapShare: number | null;
      medianAdvertisedMinimumMinusFloor: number | null;
      p90AdvertisedMinimumMinusFloor: number | null;
    }>;
  };
};

export type CandidateCrmFitContractTimeline = {
  segments: Array<{
    contractRev: number;
    confirmedAt: string;
    endsAt: string | null;
    source: "compiled" | "compiled_edited" | "manual";
    checks: Array<{ slug: string; kind: "HARD" | "SOFT" }>;
    addedSlugs: string[];
    removedSlugs: string[];
    evaluatedCount: number;
    good: CandidateCrmMarketShare;
    mostFrequentFail: { slug: string; count: number } | null;
  }>;
};

export const DEFAULT_CANDIDATE_CRM_SITUATION_QUERY: CandidateCrmSituationQuery = {
  range: { kind: "preset", preset: "30d" },
  salaryScope: "good_and_meh",
  timeZone: "Europe/Moscow",
  companyOffset: 0,
  companyLimit: 100,
  funnelMode: "cohort",
};
