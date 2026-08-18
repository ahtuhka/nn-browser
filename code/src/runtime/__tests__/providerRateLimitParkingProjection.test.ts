import { describe, expect, it } from "vitest";
import { RUNTIME_EVENT_TYPES } from "../events/eventTypes";
import { buildJournalProjection } from "../journal/buildJournalProjection";
import { createInitialRuntimeState } from "../state/RuntimeState";
import { buildRuntimeTruthStatus } from "../truth/buildRuntimeTruthStatusSections";
import { WAKE_REASON_ID_MAP } from "../contracts/wakeReasons";
import { RUNTIME_COMMAND_ID_MAP } from "../commands/runtimeCommandIds";

describe("provider rate-limit parking projection", () => {
  it("keeps the provider rate-limit reason and wake path visible in truth and journal", () => {
    const parkedAt = "2026-01-01T00:00:00.000Z";
    const base = createInitialRuntimeState("session_rate_limit_projection", parkedAt);
    const state = {
      ...base,
      sessionState: "provider_blocked" as const,
      currentVacancy: {
        vacancyId: "134231751",
        sourceId: "src",
        url: "https://hh.ru/vacancy/134231751",
        title: "Role",
        descriptionText: "Description",
        observedAt: parkedAt,
      },
      parkingResumeLedger: {
        records: [{
          parkingResumeRecordId: "parking_provider_rate_limit",
          sessionId: base.sessionId,
          kind: "provider_blocked" as const,
          parkedSessionState: "provider_blocked" as const,
          queueCursor: 2,
          wakeReasonId: WAKE_REASON_ID_MAP.providerWaitContinue,
          conditionEvidenceRefs: ["provider_health_rate_limit"],
          parkedAt,
          diagnostics: {
            provider: "deepseek_web",
            providerHealthStatus: "provider_blocked",
            strikeCount: 1,
            immediatePark: true,
            reason: "provider_rate_limited_too_frequent",
          },
        }],
      },
      events: [{
        eventId: "SessionParked_1",
        eventSeq: 1,
        sessionId: base.sessionId,
        correlationId: base.correlationId,
        type: RUNTIME_EVENT_TYPES.sessionParked,
        occurredAt: parkedAt,
        payload: {
          providerHealthObservation: {
            providerHealthObservationRecordId: "provider_health_rate_limit",
            provider: "deepseek_web",
            status: "provider_blocked",
            observedAt: parkedAt,
            evidenceRefs: ["deepseek_text:Messages too frequent. Try again later.", "provider_rate_limited_too_frequent"],
          },
          record: {
            kind: "provider_blocked",
            conditionEvidenceRefs: ["provider_health_rate_limit"],
            diagnostics: {
              providerHealthStatus: "provider_blocked",
              strikeCount: 1,
              immediatePark: true,
              reason: "provider_rate_limited_too_frequent",
            },
          },
        },
      }],
    };

    const status = buildRuntimeTruthStatus(state);
    const journal = buildJournalProjection(state);

    expect(status.waitProblemCause).toBe("provider_rate_limited_too_frequent");
    expect(status.waitProblemCategory).toBe("deepseek_rate_limit");
    expect(status.nextWakeReasonId).toBe(WAKE_REASON_ID_MAP.providerWaitContinue);
    expect(journal.at(-1)?.message).toContain("DeepSeek ограничил частоту сообщений");
    expect(journal.at(-1)?.message).toContain(WAKE_REASON_ID_MAP.providerWaitContinue);
    expect(journal.at(-1)?.evidenceRefs).toContain("provider_health_rate_limit");
    expect(journal.at(-1)?.evidenceRefs).toContain("deepseek_text:Messages too frequent. Try again later.");
  });

  it("shows the DeepSeek opener command as a human-facing action", () => {
    const base = createInitialRuntimeState("session_open_deepseek_projection", "2026-01-01T00:00:00.000Z");
    const state = {
      ...base,
      events: [{
        eventId: "RUNTIME_COMMAND_ACKNOWLEDGED_1",
        eventSeq: 1,
        sessionId: base.sessionId,
        correlationId: base.correlationId,
        type: RUNTIME_EVENT_TYPES.runtimeCommandAcknowledged,
        occurredAt: "2026-01-01T00:00:00.000Z",
        payload: { commandId: RUNTIME_COMMAND_ID_MAP.openDeepSeekSurface },
      }],
    };

    const journal = buildJournalProjection(state);

    expect(journal.at(-1)?.message).toBe("Команда: открыть или сфокусировать вкладку DeepSeek");
  });
});
