import type { ResponseLedger } from "../ledgers/ResponseLedger";
import type { ResponseSafetyLedger } from "../response-safety/ResponseSafetyLedger";

export type HhResponseSubmissionHistoryRecord = {
  responseLedgerRecordId: string;
  sessionId: string;
  vacancyId: string;
  effectiveAt: string;
  confirmed: boolean;
  conservativeAmbiguityCount: boolean;
};

export type HhResponseSubmissionHistory = {
  source: "response_ledger";
  records: readonly HhResponseSubmissionHistoryRecord[];
};

export function buildHhResponseSubmissionHistory(state: {
  responseLedger: ResponseLedger;
  responseSafetyLedger: ResponseSafetyLedger;
  responseSubmissionHistory?: HhResponseSubmissionHistory;
}): HhResponseSubmissionHistory {
  const currentRecords = state.responseLedger.records
    .filter((record) => record.countsTowardRolling24h || record.conservativeAmbiguityCount)
    .map((record) => {
      const confirmed = record.countsTowardRolling24h && hasPassedSubmitEvidenceGate(state.responseSafetyLedger, record.responseGateRecordId, record.vacancyId);
      const conservativeAmbiguityCount = record.conservativeAmbiguityCount || (record.countsTowardRolling24h && !confirmed);
      return {
        responseLedgerRecordId: record.responseLedgerRecordId,
        sessionId: record.sessionId,
        vacancyId: record.vacancyId,
        effectiveAt: conservativeAmbiguityCount ? record.recordedAt : record.submittedAt ?? record.recordedAt,
        confirmed,
        conservativeAmbiguityCount,
      };
    });
  return {
    source: "response_ledger",
    records: [...new Map(
      [...(state.responseSubmissionHistory?.records ?? []), ...currentRecords]
        .map((record) => [record.responseLedgerRecordId, record] as const),
    ).values()]
      .sort((a, b) => Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt)),
  };
}

function hasPassedSubmitEvidenceGate(responseSafetyLedger: ResponseSafetyLedger, responseGateRecordId: string | undefined, vacancyId: string): boolean {
  return responseSafetyLedger.responseGateRecords.some((gate) =>
    gate.responseGateRecordId === responseGateRecordId &&
    gate.vacancyId === vacancyId &&
    gate.submitEvidenceGateRecord?.passed === true,
  );
}
