import type { RunMode } from "../../domain/product/runModes";
import type { SessionState } from "../../domain/session/SessionState";
import type { VacancyRef } from "../../domain/vacancy/VacancyRef";
import type { PlannedHhResponseAction } from "../../domain/response/PlannedHhResponseAction";
import type { CapabilityFlagState } from "../capability/CapabilityFlagState";
import type { ResponseLedgerRecord } from "../ledgers/ResponseLedger";
import type { MarketLedgerRecord } from "../ledgers/MarketLedger";
import type { JournalProjectionRecord } from "../journal/JournalProjectionRecord";
import type { ResultsProjectionRecord } from "../results/ResultsProjectionRecord";
import type {
  RuntimeTruthAnalytics,
  RuntimeTruthCollection,
  RuntimeTruthCollectionDiagnostics,
  RuntimeTruthControls,
  RuntimeTruthIdentity,
  RuntimeTruthLedgers,
  RuntimeTruthReadiness,
  RuntimeTruthReportCompanion,
  RuntimeTruthResponseSafety,
  RuntimeTruthResponses,
  RuntimeTruthSourceSummary,
  RuntimeTruthStatus,
  RuntimeTruthTiming,
  RuntimeTruthDeepSeekPool,
} from "./RuntimeTruthProjectionSections";
import type {
  RuntimeTruthCompanion,
  RuntimeTruthCounters,
  RuntimeTruthExportReadiness,
  RuntimeTruthMarketIntelligence,
  RuntimeTruthResumeUpkeep,
} from "./RuntimeTruthProjectionOwnershipSections";

export type RuntimeTruthProjection = {
  identity: RuntimeTruthIdentity & { mode: RunMode };
  sourceSummary: RuntimeTruthSourceSummary;
  collection: RuntimeTruthCollection;
  collectionDiagnostics: RuntimeTruthCollectionDiagnostics;
  analytics: RuntimeTruthAnalytics;
  responses: RuntimeTruthResponses;
  ledgers: RuntimeTruthLedgers;
  responseSafety: RuntimeTruthResponseSafety;
  statusDetails: RuntimeTruthStatus;
  timing: RuntimeTruthTiming;
  reportCompanion: RuntimeTruthReportCompanion;
  marketIntelligence: RuntimeTruthMarketIntelligence;
  companion: RuntimeTruthCompanion;
  resumeUpkeep: RuntimeTruthResumeUpkeep;
  readiness: RuntimeTruthReadiness;
  controls: RuntimeTruthControls;
  exportReadiness: RuntimeTruthExportReadiness;
  status: SessionState;
  queue: { cursor: number; items: readonly VacancyRef[] };
  counters: RuntimeTruthCounters;
  plannedActions: PlannedHhResponseAction[];
  responseLedger: ResponseLedgerRecord[];
  marketLedger: MarketLedgerRecord[];
  journalEvents: JournalProjectionRecord[];
  resultRows: ResultsProjectionRecord[];
  manualResponseRows: ResultsProjectionRecord[];
  capabilityFlags: CapabilityFlagState[];
  deepSeekPool: RuntimeTruthDeepSeekPool;
};
