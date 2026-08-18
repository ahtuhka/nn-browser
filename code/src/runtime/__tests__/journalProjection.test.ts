import { describe, expect, it } from "vitest";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { buildJournalProjection } from "../journal/buildJournalProjection";
import { createInitialRuntimeState } from "../state/RuntimeState";
import type { RuntimeEventRecord } from "../contracts/RuntimeEventRecord";

const createdAt = "2026-01-01T00:00:00.000Z";

describe("journal projection", () => {
  it("explains full-vacancy local filter terminal decisions", () => {
    const base = createInitialRuntimeState("session_journal_filter", createdAt);
    const terminalRecord = {
      terminalRecordId: "terminal_local_filter_42",
      sessionId: base.sessionId,
      vacancyId: "42",
      terminalKind: "terminal_before_ai",
      reasonCode: "locally_filtered",
      conditionEvidenceRefs: ["filter:keyword:descriptionText"],
      recordedAt: createdAt,
    };
    const state = {
      ...base,
      queue: [{ vacancyId: "42", title: "Sales Lead", company: "Acme", url: "https://example.test/vacancy/42" }],
      events: [
        event(base, RUNTIME_EVENT_TYPES.vacancyObservationReady, 1, {
          vacancy: { vacancyId: "42", title: "Sales Lead", company: "Acme", url: "https://example.test/vacancy/42" },
          vacancyObservation: { observationName: "ordinary_response_path_present", responseState: "ordinary_response_path_present" },
          decision: {
            kind: "terminal",
            terminalKind: "terminal_before_ai",
            reasonCode: "locally_filtered",
            diagnostics: ["keyword:descriptionText:office-only"],
            evidenceRefs: ["filter:keyword:descriptionText"],
          },
          terminalRecord,
        }),
      ],
    };

    const record = buildJournalProjection(state as never)[0];

    expect(record.title).toBe("Вакансия отсеяна");
    expect(record.message).toContain("reason=locally_filtered");
    expect(record.message).toContain("локальный фильтр: keyword:descriptionText:office-only");
    expect(record.reasonCode).toBe("locally_filtered");
    expect(record.terminalKind).toBe("terminal_before_ai");
    expect(record.evidenceRefs).toContain("filter:keyword:descriptionText");
  });

  it("does not call failed post-session reports ready", () => {
    const base = createInitialRuntimeState("session_failed_reports", createdAt);
    const state = {
      ...base,
      events: [
        event(base, RUNTIME_EVENT_TYPES.marketIntelligenceReportAccepted, 1, {
          report: { status: "failed", failureReason: "market_parser_failed" },
        }),
        event(base, RUNTIME_EVENT_TYPES.companionFinalSessionReportAccepted, 2, {
          report: { status: "failed", failureReason: "expected_exactly_one_session_health_detailed_block" },
        }),
      ],
    };

    const records = buildJournalProjection(state as never);

    expect(records[0]).toMatchObject({
      title: "Market Intelligence не создан",
      message: "status=failed; fitCapsules=0; reason=market_parser_failed",
    });
    expect(records[1]).toMatchObject({
      title: "Финальный отчет не создан",
      message: "status=failed; reason=expected_exactly_one_session_health_detailed_block",
    });
  });

  it("does not present a pre-submit failure as a completed vacancy", () => {
    const base = createInitialRuntimeState("session_failed_before_submit", createdAt);
    const records = buildJournalProjection({
      ...base,
      events: [event(base, RUNTIME_EVENT_TYPES.hhVacancyTerminalRecorded, 1, {
        record: {
          terminalRecordId: "terminal_failed_before_submit",
          sessionId: base.sessionId,
          vacancyId: "42",
          terminalKind: "local_error_before_submit",
          reasonCode: "cover_letter_unverified_candidate_fact",
          recordedAt: createdAt,
          evidenceRefs: [],
        },
      })],
    });

    expect(records[0]).toMatchObject({ title: "Отклик не отправлен", terminalKind: "local_error_before_submit" });
  });

  it("indexes bridge results, vacancies, and legacy event positions instead of rescanning arrays", () => {
    const base = createInitialRuntimeState("session_journal_indexes", createdAt);
    const bridgeRecords = [{ bridgeJobId: "bridge-1", status: "succeeded", finishedAt: createdAt, evidenceRefs: [] }];
    const queue = [{ vacancyId: "42", title: "Indexed role", company: "Acme", url: "https://example.test/vacancy/42" }];
    const events = [event(base, RUNTIME_EVENT_TYPES.hhVacancyUnitStarted, undefined as never, { vacancyId: "42" })];
    Object.defineProperty(bridgeRecords, "find", { value: () => { throw new Error("bridge_results_rescanned"); } });
    Object.defineProperty(queue, "find", { value: () => { throw new Error("vacancy_queue_rescanned"); } });
    Object.defineProperty(events, "indexOf", { value: () => { throw new Error("event_positions_rescanned"); } });

    const records = buildJournalProjection({
      ...base,
      queue,
      events,
      bridgeJobLedger: {
        envelopes: [{
          bridgeJobId: "bridge-1",
          sessionId: base.sessionId,
          commandId: "hh.scrape_vacancy",
          diagnostics: { workflowEffectType: "HH_SCRAPE_VACANCY" },
          createdAt,
        }],
        records: bridgeRecords,
      },
    } as never);

    expect(records).toEqual(expect.arrayContaining([
      expect.objectContaining({ journalId: "journal_bridge_bridge-1" }),
      expect.objectContaining({ vacancyId: "42", vacancyTitle: "Indexed role", eventSeq: 1 }),
    ]));
  });
});

function event(base: ReturnType<typeof createInitialRuntimeState>, type: string, eventSeq: number, payload: Record<string, unknown>): RuntimeEventRecord {
  return {
    eventId: `${type}_${eventSeq}`,
    eventSeq,
    sessionId: base.sessionId,
    correlationId: base.correlationId,
    type,
    occurredAt: createdAt,
    payload,
  };
}
