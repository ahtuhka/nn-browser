import type { BridgeJobResultRecord } from "../../runtime/contracts/BridgeJobResultRecord";
import { adapterCommandMetadataFor } from "../../runtime/adapter-dispatch/adapterCommandRegistry";
import { HH_COMMAND_IDS } from "../../adapters/hh/contracts/hhCommandIds";
import type { HhContentActionPort } from "../../runtime/ports/HhContentActionPort";
import type { DeepSeekTabActionPort } from "../../runtime/ports/DeepSeekTabActionPort";
import { hhOrdinaryResponsePath, hhSearchVacancyUrl, hhVacancyUrl } from "../providerDomTestFixtures";

export function createFakeHhContentActionPort(): HhContentActionPort {
  return {
    async runHhBridgeJob(envelope) {
      return success(envelope, adapterCommandResultForHhCommand(envelope.commandId, envelope.payload));
    },
  };
}

export function createFakeDeepSeekTabActionPort(): DeepSeekTabActionPort {
  return {
    async runDeepSeekBridgeJob(envelope) {
      return success(envelope, {
        kind: "retryable_infrastructure_error",
        reason: "synthetic_harness_evidence_required_before_provider_transfer",
        diagnostics: { operationId: String(operationIdFromPayload(envelope.payload)), commandId: envelope.commandId, confidence: "high" },
      });
    },
  };
}

function adapterCommandResultForHhCommand(commandId: string, payload: unknown): BridgeJobResultRecord["adapterCommandResult"] {
  if (commandId === HH_COMMAND_IDS.collectSearchPage) {
    return {
      kind: "success",
      observation: {
        observationName: "ordinary_response_path_present",
        candidates: [{ vacancyId: "hh:bridge-1", sourceId: sourceIdFromPayload(payload), sourceAttributionKey: "bridge-search", url: hhVacancyUrl("bridge-1"), title: "Chrome Extension Developer", company: "Forest Ltd" }],
        ignoredCandidates: [],
      },
      diagnostics: { operationId: String(operationIdFromPayload(payload)), commandId, confidence: "high" },
    };
  }
  if (commandId === HH_COMMAND_IDS.scrapeVacancy) {
    return {
      kind: "success",
      observation: {
        observationName: "ordinary_response_path_present",
        responseAvailable: true,
        ordinaryResponsePath: hhOrdinaryResponsePath("bridge-1"),
        hasNativeTest: false,
        pageSurface: "ordinary_vacancy",
        responseState: "ordinary_response_path_present",
        queueAdmission: "ai_route_eligible",
        terminalReason: null,
        diagnostics: [],
        vacancy: { vacancyId: "hh:bridge-1", sourceId: sourceIdFromPayload(payload), url: hhVacancyUrl("bridge-1"), title: "Chrome Extension Developer", company: "Forest Ltd", descriptionText: "Build Chrome MV3 automation with TypeScript.", observedAt: "2026-01-01T00:00:00.000Z" },
      },
      diagnostics: { operationId: String(operationIdFromPayload(payload)), commandId, confidence: "high", normalizedVacancyId: "hh:bridge-1" },
    };
  }
  return {
    kind: "success",
    observation: {
      observationName: "ordinary_response_path_present",
      resolution: "fallback_open_search_tabs",
      sourceType: "hh_search",
      sourceBatchId: "source_batch_bridge_1",
      url: hhSearchVacancyUrl(),
      diagnostics: { unusableActiveTab: true, inspectedOpenSearchTabs: 1, inspectedOpenVacancyTabs: 0 },
    },
    diagnostics: { operationId: String(operationIdFromPayload(payload)), commandId, confidence: "high" },
  };
}

function success(envelope: { bridgeJobId: string; sessionId: string; correlationId: string; commandId: string; timeoutMs: number; attempt: number; frameMetadata: BridgeJobResultRecord["frameMetadata"] }, adapterCommandResult: BridgeJobResultRecord["adapterCommandResult"]): BridgeJobResultRecord {
  return {
    bridgeJobId: envelope.bridgeJobId,
    sessionId: envelope.sessionId,
    correlationId: envelope.correlationId,
    commandId: envelope.commandId,
    target: adapterCommandMetadataFor(envelope.commandId)?.target,
    status: "succeeded",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    timeoutMs: envelope.timeoutMs,
    attempt: envelope.attempt,
    frameMetadata: envelope.frameMetadata,
    evidenceRefs: ["evidence_bridge_job_fixture"],
    adapterCommandResult,
    diagnostics: {},
  };
}

function operationIdFromPayload(payload: unknown): string {
  return typeof payload === "object" && payload !== null && "operationId" in payload ? String((payload as { operationId: unknown }).operationId) : "unknown_operation";
}

function sourceIdFromPayload(payload: unknown): string {
  return typeof payload === "object" && payload !== null && "sourceId" in payload ? String((payload as { sourceId: unknown }).sourceId) : "source_batch_bridge_1";
}
