import { createHash } from "node:crypto";
import type { CandidateCrmSituationAnalytics } from "../src/domain/candidate-crm/CandidateCrmSituationAnalytics";
import type { RuntimeState } from "../src/runtime/state/RuntimeState";
import type { DeepSeekSettings } from "../src/domain/settings/DeepSeekSettings";
import { renderAuthorApprovedPrompt } from "../src/prompts/renderPrompt";
import { parseCandidateCrmSituationAnalysis } from "../src/prompts/parsers/candidateCrmSituationAnalysisParser";
import type { BrowserHost } from "./browserHost";
import { runCandidateCrmAi } from "./candidateCrmAi";
import type { CandidateCrmEntityInput } from "./candidateCrmStore";
import { assertCandidateCrmPromptSafe } from "./candidateCrmPromptSafety";

const MAX_SESSIONS = 60;
const CACHE_PREFIX = "global:crm_summary:situation:";
const FAILURE_SUFFIX = ":failure";
const MARKET_ARCHIVE_PREFIX = "crm_summary:situation_market_session:";

type MarketSessionSource = {
  archiveId: `sha256:${string}`;
  hhSubjectKey: string;
  startedAt: string;
  shortPreview: string | null;
  analysis: string | null;
  recommendations: string[];
};

/*
  Требования кандидата в том же виде, в каком он видит их на дашборде. Без
  этого сводка пишется про рынок вообще, а человеку нужен рынок относительно
  его собственных условий: что именно отсекает большую часть вакансий и чем
  готовы платить те, кто проходит.
*/
type PersonalFitFact = {
  требование: string;
  фраза: string | null;
  жёсткость: "обязательное" | "желательное";
  вакансийУчтено: number;
  проходятПроцент: number | null;
  непроходятПроцент: number | null;
  молчатПроцент: number | null;
  ступени?: Array<{ ступень: string; процент: number | null }>;
  серединаЧисла?: { значение: number; единица: string | null };
  области?: Array<{ область: string; процент: number | null }>;
};

function personalFitFacts(analytics: CandidateCrmSituationAnalytics): PersonalFitFact[] {
  const percent = (share: { weightedShare: number | null }) => share.weightedShare === null ? null : Math.round(share.weightedShare * 100);
  return (analytics.marketCapsules?.personal.checkStats ?? []).map((stat) => ({
    требование: stat.label,
    фраза: stat.phrase,
    жёсткость: stat.kind === "HARD" ? "обязательное" : "желательное",
    вакансийУчтено: stat.applicableCount,
    проходятПроцент: percent(stat.met),
    непроходятПроцент: percent(stat.missed),
    молчатПроцент: percent(stat.silent),
    ...(stat.bands.length ? { ступени: stat.bands.map((row) => ({ ступень: row.band, процент: percent(row.share) })) } : {}),
    ...(stat.numbers?.p50 === null || stat.numbers?.p50 === undefined ? {} : { серединаЧисла: { значение: stat.numbers.p50, единица: stat.numbers.unit } }),
    ...(stat.tags.length ? { области: stat.tags.slice(0, 3).map((row) => ({ область: row.tag, процент: percent(row.share) })) } : {}),
  }));
}

export type CandidateCrmSituationAnalysisPacket = {
  schemaVersion: 1;
  analysisKind: "candidate_crm_situation_analysis";
  inputHash: `sha256:${string}`;
  range: CandidateCrmSituationAnalytics["range"];
  coverage: Pick<CandidateCrmSituationAnalytics["coverage"], "startedAt" | "runtimeSessionCount" | "crmCollectionCount" | "limitations">;
  deterministicAnalytics: {
    funnel: CandidateCrmSituationAnalytics["funnel"];
    salary: Omit<CandidateCrmSituationAnalytics["salary"], "bins"> & { bins: CandidateCrmSituationAnalytics["salary"]["bins"] };
    routeTrend: CandidateCrmSituationAnalytics["routeTrend"];
    actorDynamics: CandidateCrmSituationAnalytics["actorDynamics"];
    portfolio: CandidateCrmSituationAnalytics["portfolio"];
    personalFit: PersonalFitFact[];
  };
  marketSessions: Array<{ sessionRef: string; startedAt: string; shortPreview: string | null; analysis: string | null; recommendations: string[] }>;
  sessionCount: number;
  includedSessionCount: number;
  detailedSessionCount: number;
  excludedSessionCount: number;
};

export function buildCandidateCrmSituationAnalysisPacket(
  analytics: CandidateCrmSituationAnalytics,
  states: readonly RuntimeState[],
  allowedSubjectKeys?: ReadonlySet<string>,
  archivedEntities: readonly CandidateCrmEntityInput[] = [],
): CandidateCrmSituationAnalysisPacket {
  const from = Date.parse(analytics.range.from); const to = Date.parse(analytics.range.to);
  const byArchiveId = new Map<string, MarketSessionSource>();
  for (const entity of archivedEntities) {
    const source = marketSessionSourceFromArchive(entity);
    if (source) byArchiveId.set(source.archiveId, source);
  }
  for (const state of states) {
    const source = marketSessionSourceFromRuntime(state);
    if (source) byArchiveId.set(source.archiveId, source);
  }
  const matching = [...byArchiveId.values()].filter((source) => {
    const at = Date.parse(source.startedAt);
    return (!allowedSubjectKeys || allowedSubjectKeys.has(source.hhSubjectKey)) && Number.isFinite(at) && at >= from && at < to;
  }).sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt) || right.archiveId.localeCompare(left.archiveId));
  const safeMatching = matching.filter((source) => marketSessionIsPromptSafe(source));
  const sessions = safeMatching.slice(0, MAX_SESSIONS).map((source, index) => {
    return {
      sessionRef: `session_${index + 1}_${source.archiveId.slice(-8)}`,
      startedAt: source.startedAt,
      shortPreview: bounded(source.shortPreview ?? undefined, 1_000),
      analysis: index < 12 ? bounded(source.analysis ?? undefined, 4_000) : null,
      recommendations: source.recommendations.map((item) => item.slice(0, 600)).slice(0, 6),
    };
  });
  const withoutHash = {
    schemaVersion: 1 as const,
    analysisKind: "candidate_crm_situation_analysis" as const,
    range: analytics.range,
    coverage: { startedAt: analytics.coverage.startedAt, runtimeSessionCount: analytics.coverage.runtimeSessionCount, crmCollectionCount: analytics.coverage.crmCollectionCount, limitations: analytics.coverage.limitations },
    deterministicAnalytics: { funnel: analytics.funnel, salary: analytics.salary, routeTrend: analytics.routeTrend, actorDynamics: analytics.actorDynamics, portfolio: analytics.portfolio, personalFit: personalFitFacts(analytics) },
    marketSessions: sessions,
    sessionCount: matching.length,
    includedSessionCount: sessions.length,
    detailedSessionCount: Math.min(12, sessions.length),
    excludedSessionCount: matching.length - safeMatching.length,
  };
  const funnel = withoutHash.deterministicAnalytics.funnel;
  const semanticFunnel = {
    mode: funnel.mode,
    basis: funnel.basis,
    cohortSize: funnel.cohortSize,
    stages: funnel.stages,
    biggestLoss: funnel.biggestLoss,
    outcomes: funnel.outcomes,
    timings: funnel.timings,
  };
  const semanticInput = {
    schemaVersion: withoutHash.schemaVersion,
    analysisKind: withoutHash.analysisKind,
    range: analytics.range.preset ? { preset: analytics.range.preset } : { from: analytics.range.from, to: analytics.range.to },
    deterministicAnalytics: { ...withoutHash.deterministicAnalytics, funnel: semanticFunnel },
    marketSessions: withoutHash.marketSessions,
    sessionCount: withoutHash.sessionCount,
    includedSessionCount: withoutHash.includedSessionCount,
    detailedSessionCount: withoutHash.detailedSessionCount,
    excludedSessionCount: withoutHash.excludedSessionCount,
  };
  return { ...withoutHash, inputHash: hash(semanticInput) };
}

export function candidateCrmSituationMarketSessionArchiveEntity(state: RuntimeState): CandidateCrmEntityInput | null {
  const source = marketSessionSourceFromRuntime(state);
  const accountSpaceId = state.sessionSnapshot?.hhSpaceId;
  if (!source || !accountSpaceId) return null;
  const report = state.marketIntelligenceState.report!;
  return {
    entityKey: `${accountSpaceId}:${MARKET_ARCHIVE_PREFIX}${source.archiveId.slice(7)}`,
    entityType: "crm_summary",
    accountSpaceId,
    observedAt: report.updatedAt,
    payload: {
      schemaVersion: 1,
      analysisKind: "candidate_crm_market_session_archive",
      status: "ready",
      archiveId: source.archiveId,
      hhSubjectKey: source.hhSubjectKey,
      startedAt: source.startedAt,
      shortPreview: archiveText(source.shortPreview, 2_000),
      analysis: archiveText(source.analysis, 12_000),
      recommendations: source.recommendations.map((item) => item.slice(0, 1_000)).slice(0, 8),
    },
  };
}

export async function runCandidateCrmSituationAnalysis(browser: BrowserHost, packet: CandidateCrmSituationAnalysisPacket, settings: DeepSeekSettings, controlEpoch: number, shouldContinue: () => boolean) {
  assertCandidateCrmPromptSafe(packet);
  const prompt = await renderAuthorApprovedPrompt("crm.situation_analysis.v1", {
    capsule_json: JSON.stringify(packet),
    response_schema_json: JSON.stringify({ schemaVersion: 1, analysisKind: packet.analysisKind, inputHash: packet.inputHash, headline: "Короткий вывод", bullets: ["От двух до пяти проверяемых выводов"] }),
  });
  if (prompt.disabledReason) throw new Error("candidate_crm_situation_analysis_prompt_disabled");
  const taskId = candidateCrmSituationAnalysisTaskId(packet);
  const ai = await runCandidateCrmAi(browser, taskId, "candidate_crm_situation_analysis", prompt.text, prompt.promptHash, settings, controlEpoch, shouldContinue);
  if (!await shouldContinue()) throw new Error("page_agent_pause_session");
  const brief = parseCandidateCrmSituationAnalysis(ai.text, packet.inputHash, packet.sessionCount, packet.includedSessionCount, packet.detailedSessionCount, packet.excludedSessionCount);
  return { brief, promptHash: prompt.promptHash, ai };
}

export function candidateCrmSituationAnalysisTaskId(packet: CandidateCrmSituationAnalysisPacket): string { return `crm_situation_${packet.inputHash.slice(-24)}`; }

export function candidateCrmSituationAnalysisCacheEntity(rangeKey: string, packet: CandidateCrmSituationAnalysisPacket, brief: CandidateCrmSituationAnalytics["marketBrief"], promptHash: string, ai: { answerHash: string; deepSeekSpaceId: string }): CandidateCrmEntityInput {
  return { entityKey: `${CACHE_PREFIX}${rangeKey}`, entityType: "crm_summary", accountSpaceId: "global", observedAt: brief.generatedAt ?? new Date().toISOString(), payload: { schemaVersion: 1, analysisKind: packet.analysisKind, rangeKey, ...brief, promptHash, answerHash: ai.answerHash, deepSeekSpaceId: ai.deepSeekSpaceId } };
}

export function candidateCrmSituationAnalysisFromCache(entities: readonly CandidateCrmEntityInput[], rangeKey: string, packet: CandidateCrmSituationAnalysisPacket): CandidateCrmSituationAnalytics["marketBrief"] | null {
  const entity = entities.find((candidate) => candidate.entityType === "crm_summary" && candidate.entityKey === `${CACHE_PREFIX}${rangeKey}`);
  const payload = entity?.payload;
  if (!payload || payload.schemaVersion !== 1 || payload.analysisKind !== packet.analysisKind || payload.inputHash !== packet.inputHash || payload.state !== "ready" || typeof payload.generatedAt !== "string" || typeof payload.headline !== "string" || !Array.isArray(payload.bullets)) return null;
  try { return parseCandidateCrmSituationAnalysis(JSON.stringify({ schemaVersion: 1, analysisKind: packet.analysisKind, inputHash: packet.inputHash, headline: payload.headline, bullets: payload.bullets }), packet.inputHash, packet.sessionCount, packet.includedSessionCount, packet.detailedSessionCount, packet.excludedSessionCount, payload.generatedAt); } catch { return null; }
}

export function candidateCrmSituationAnalysisFailureEntity(rangeKey: string, packet: CandidateCrmSituationAnalysisPacket, failedAt = new Date().toISOString()): CandidateCrmEntityInput {
  return { entityKey: `${CACHE_PREFIX}${rangeKey}${FAILURE_SUFFIX}`, entityType: "crm_summary", accountSpaceId: "global", observedAt: failedAt, payload: { schemaVersion: 1, analysisKind: packet.analysisKind, rangeKey, inputHash: packet.inputHash, status: "failed", failedAt } };
}

export function candidateCrmSituationAnalysisRetryEntity(rangeKey: string, packet: CandidateCrmSituationAnalysisPacket, requestedAt = new Date().toISOString()): CandidateCrmEntityInput {
  return { entityKey: `${CACHE_PREFIX}${rangeKey}${FAILURE_SUFFIX}`, entityType: "crm_summary", accountSpaceId: "global", observedAt: requestedAt, payload: { schemaVersion: 1, analysisKind: packet.analysisKind, rangeKey, inputHash: packet.inputHash, status: "retry_requested", requestedAt } };
}

export function candidateCrmSituationAnalysisFailedForInput(entities: readonly CandidateCrmEntityInput[], rangeKey: string, packet: CandidateCrmSituationAnalysisPacket): boolean {
  return entities.some((entity) => entity.entityType === "crm_summary" && entity.entityKey === `${CACHE_PREFIX}${rangeKey}${FAILURE_SUFFIX}` && entity.payload.inputHash === packet.inputHash && entity.payload.status === "failed");
}

export function candidateCrmSituationRangeKey(analytics: CandidateCrmSituationAnalytics): string {
  const range = analytics.range.preset ?? `${analytics.range.from.slice(0, 10)}_${analytics.range.to.slice(0, 10)}`;
  return `${range}:${analytics.salary.scope}:${hash(analytics.timeZone).slice(-12)}`;
}

function bounded(value: string | undefined, max: number): string | null { const result = value?.trim(); return result ? result.slice(0, max) : null; }
function archiveText(value: string | null, max: number): string | null { const result = value?.trim(); return result ? result.slice(0, max) : null; }

function marketSessionIsPromptSafe(source: MarketSessionSource): boolean {
  try {
    assertCandidateCrmPromptSafe({ shortPreview: source.shortPreview, analysis: source.analysis, recommendations: source.recommendations });
    return true;
  } catch {
    return false;
  }
}

function marketSessionSourceFromRuntime(state: RuntimeState): MarketSessionSource | null {
  const report = state.marketIntelligenceState.report;
  const hhSubjectKey = state.sessionSnapshot?.hhSubjectKey;
  const startedAt = state.sessionSnapshot?.createdAt ?? state.events[0]?.occurredAt ?? report?.createdAt;
  if (report?.status !== "ready" || !hhSubjectKey || !/^hh_subject_v2_[a-f0-9]{64}$/u.test(hhSubjectKey) || !startedAt || !Number.isFinite(Date.parse(startedAt))) return null;
  const shortPreview = bounded(report.marketShortPreview, 500_000);
  const analysis = bounded(report.marketDetailedAnalysis, 500_000);
  const recommendations = (report.profileVsMarketRecommendations ?? []).filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 10_000)).slice(0, 20);
  return marketSessionSource(hhSubjectKey, startedAt, shortPreview, analysis, recommendations);
}

function marketSessionSourceFromArchive(entity: CandidateCrmEntityInput): MarketSessionSource | null {
  const payload = entity.payload;
  if (entity.entityType !== "crm_summary" || payload.schemaVersion !== 1 || payload.analysisKind !== "candidate_crm_market_session_archive" || payload.status !== "ready") return null;
  const hhSubjectKey = typeof payload.hhSubjectKey === "string" ? payload.hhSubjectKey : "";
  const startedAt = typeof payload.startedAt === "string" ? payload.startedAt : "";
  if (!/^hh_subject_v2_[a-f0-9]{64}$/u.test(hhSubjectKey) || !Number.isFinite(Date.parse(startedAt))) return null;
  const shortPreview = typeof payload.shortPreview === "string" ? payload.shortPreview : null;
  const analysis = typeof payload.analysis === "string" ? payload.analysis : null;
  const recommendations = Array.isArray(payload.recommendations) ? payload.recommendations.filter((item): item is string => typeof item === "string").slice(0, 20) : [];
  const source = marketSessionSource(hhSubjectKey, startedAt, shortPreview, analysis, recommendations);
  return payload.archiveId === source.archiveId ? source : null;
}

function marketSessionSource(hhSubjectKey: string, startedAt: string, shortPreview: string | null, analysis: string | null, recommendations: string[]): MarketSessionSource {
  const archiveId = hash({ hhSubjectKey, startedAt, shortPreview, analysis, recommendations });
  return { archiveId, hhSubjectKey, startedAt, shortPreview, analysis, recommendations };
}

function hash(value: unknown): `sha256:${string}` { return `sha256:${createHash("sha256").update(typeof value === "string" ? value : canonical(value)).digest("hex")}`; }
function canonical(value: unknown): string { if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`; if (value && typeof value === "object") { const record = value as Record<string, unknown>; return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`; } return JSON.stringify(value) ?? "null"; }
