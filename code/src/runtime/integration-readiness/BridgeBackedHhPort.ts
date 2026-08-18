import type { HhCollectSearchPageCommand, HhCollectSearchPaginationCommand, HhInspectCurrentContextCommand, HhScanResumesCommand, HhScrapeVacancyCommand, HhSubmitResponseAttemptCommand } from "../../adapters/hh/contracts/hhCommands";
import type { HhCurrentContextObservation, HhResumeInventoryObservation, HhSearchPageObservation, HhVacancyObservation } from "../../adapters/hh/contracts/hhObservations";
import type { HhSubmitAttemptObservation } from "../../adapters/hh/submit/HhSubmitAttemptObservation";
import type { AdapterDiagnostics } from "../contracts/AdapterCommandResult";
import type { BridgeJobEnvelope } from "../contracts/BridgeJobEnvelope";
import type { HhContentActionPort } from "../ports/HhContentActionPort";
import type { HhPort } from "../ports/HhPort";
import { bridgeJobAdapterCommandResult } from "../bridge/bridgeJobAdapterCommandResult";

export function createBridgeBackedHhPort(port: HhContentActionPort, tabId: number): HhPort {
  return {
    async inspectCurrentContext(command) {
      return runHhBridgeJob<HhCurrentContextObservation>(port, tabId, command);
    },
    async collectSearchPage(command) {
      return runHhBridgeJob<HhSearchPageObservation>(port, tabId, command);
    },
    async collectSearchPagination(command) {
      return runHhBridgeJob<HhSearchPageObservation>(port, tabId, command);
    },
    async scanResumes(command) {
      return runHhBridgeJob<HhResumeInventoryObservation>(port, tabId, command);
    },
    async scrapeVacancy(command) {
      return runHhBridgeJob<HhVacancyObservation>(port, tabId, command);
    },
    async submitResponseAttempt(command) {
      return runHhBridgeJob<HhSubmitAttemptObservation>(port, tabId, command);
    },
  };
}

type BridgeHhCommand = HhInspectCurrentContextCommand | HhCollectSearchPageCommand | HhCollectSearchPaginationCommand | HhScanResumesCommand | HhScrapeVacancyCommand | HhSubmitResponseAttemptCommand;

async function runHhBridgeJob<TObservation>(
  port: HhContentActionPort,
  tabId: number,
  command: BridgeHhCommand,
) {
  const result = await port.runHhBridgeJob(createBridgeJobEnvelope(command, tabId));
  return bridgeJobAdapterCommandResult<TObservation>(result, diagnostics(command));
}

function createBridgeJobEnvelope(
  command: BridgeHhCommand,
  tabId: number,
): BridgeJobEnvelope<typeof command> {
  return {
    bridgeJobId: `bridge_${command.operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated" },
    timeoutMs: 30000,
    cancellation: { cancellationKey: command.operationId },
    attempt: 1,
    diagnostics: { target: "hh" },
    payload: command,
    createdAt: new Date().toISOString(),
  };
}

function diagnostics(command: BridgeHhCommand): AdapterDiagnostics {
  return { operationId: command.operationId, commandId: command.commandId, confidence: "low", attemptNumber: 1 };
}
