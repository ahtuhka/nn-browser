import type { DeepSeekPrepareFreshChatCommand, DeepSeekProviderCommand, DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import type { BoundStableAnswer, DeepSeekFreshChatSetupObservation } from "../../adapters/deepseek/contracts/deepseekObservations";
import type { AdapterDiagnostics } from "../contracts/AdapterCommandResult";
import type { BridgeJobEnvelope } from "../contracts/BridgeJobEnvelope";
import type { DeepSeekTabActionPort } from "../ports/DeepSeekTabActionPort";
import type { AiProviderPort } from "../ports/AiProviderPort";
import { bridgeJobAdapterCommandResult } from "../bridge/bridgeJobAdapterCommandResult";

export function createBridgeBackedAiProviderPort(port: DeepSeekTabActionPort, tabId: number): AiProviderPort {
  return {
    async prepareFreshChat(command) {
      const result = await port.runDeepSeekBridgeJob(createBridgeJobEnvelope(command, tabId));
      return bridgeJobAdapterCommandResult<DeepSeekFreshChatSetupObservation>(result, diagnostics(command));
    },
    async runStage(command) {
      const result = await port.runDeepSeekBridgeJob(createBridgeJobEnvelope(command, tabId));
      return bridgeJobAdapterCommandResult<BoundStableAnswer>(result, diagnostics(command));
    },
  };
}

function createBridgeJobEnvelope(command: DeepSeekProviderCommand, tabId: number): BridgeJobEnvelope<DeepSeekProviderCommand> {
  const attemptNumber = "attemptNumber" in command ? command.attemptNumber : 1;
  return {
    bridgeJobId: `bridge_${command.operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId,
    executionWorld: "isolated",
    frameMetadata: { tabId, executionWorld: "isolated" },
    timeoutMs: command.timeoutMs,
    cancellation: { cancellationKey: command.operationId },
    attempt: attemptNumber,
    diagnostics: { target: "deepseek", aiTaskId: command.aiTaskId, stage: "stage" in command ? command.stage : "fresh_chat_setup" },
    payload: command,
    createdAt: new Date().toISOString(),
  };
}

function diagnostics(command: DeepSeekPrepareFreshChatCommand | DeepSeekRunStageCommand): AdapterDiagnostics {
  return { operationId: command.operationId, commandId: command.commandId, confidence: "low", attemptNumber: "attemptNumber" in command ? command.attemptNumber : 1 };
}
