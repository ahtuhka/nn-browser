import { DeepSeekAdapter } from "../../adapters/deepseek/adapter/DeepSeekAdapter";
import type { DeepSeekAdapterOptions } from "../../adapters/deepseek/adapter/DeepSeekAdapter";
import type { DeepSeekPrepareFreshChatCommand, DeepSeekProviderCommand, DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import { DEEPSEEK_COMMAND_IDS } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import type { BridgeJobEnvelope } from "../../runtime/contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../../runtime/contracts/BridgeJobResultRecord";
type BridgeCancellationToken = {
  isCancelled(): boolean;
  throwIfCancelled(): void;
};

class BridgeJobCancelledError extends Error {
  constructor(readonly reason = "bridge_job_cancelled") {
    super(reason);
  }
}

export async function runDeepSeekContentBridgeJob(
  envelope: BridgeJobEnvelope<DeepSeekProviderCommand>,
  documentRef: Document = globalThis.document,
  adapterOptions?: DeepSeekAdapterOptions,
): Promise<BridgeJobResultRecord> {
  const startedAt = new Date().toISOString();
  const token = createCancellationToken(envelope);
  const adapter = new DeepSeekAdapter(() => documentRef, { ...adapterOptions, isCancelled: token.isCancelled, throwIfCancelled: token.throwIfCancelled });
  try {
    token.throwIfCancelled();
    const command = envelope.payload;
    const adapterCommandResult = isDeepSeekPrepareFreshChatCommand(command)
      ? await adapter.prepareFreshChat(command as DeepSeekPrepareFreshChatCommand)
      : await adapter.runStage(command as DeepSeekRunStageCommand);
    token.throwIfCancelled();
    return {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "deepseek",
      status: "succeeded",
      startedAt,
      finishedAt: new Date().toISOString(),
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: evidenceRefsFromAdapterResult(adapterCommandResult),
      adapterCommandResult,
      diagnostics: { pageAgentJob: "deepseek" },
    };
  } catch (error) {
    if (isBridgeJobCancelledError(error)) return cancelledResult(envelope, startedAt, error.reason);
    return {
      bridgeJobId: envelope.bridgeJobId,
      sessionId: envelope.sessionId,
      correlationId: envelope.correlationId,
      commandId: envelope.commandId,
      target: "deepseek",
      status: "failed",
      startedAt,
      finishedAt: new Date().toISOString(),
      timeoutMs: envelope.timeoutMs,
      attempt: envelope.attempt,
      frameMetadata: envelope.frameMetadata,
      evidenceRefs: [],
      diagnostics: {
        pageAgentJob: "deepseek",
        failureReason: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

function createCancellationToken(envelope: BridgeJobEnvelope<DeepSeekProviderCommand>): BridgeCancellationToken {
  return {
    isCancelled: () => isEnvelopeCancelled(envelope),
    throwIfCancelled: () => {
      if (isEnvelopeCancelled(envelope)) throw new BridgeJobCancelledError("user_control_cancelled_bridge_job");
    },
  };
}

function isEnvelopeCancelled(envelope: BridgeJobEnvelope<DeepSeekProviderCommand>): boolean {
  return Boolean(envelope.cancellation.cancelledAt);
}

function cancelledResult(envelope: BridgeJobEnvelope<DeepSeekProviderCommand>, startedAt: string, reason: string): BridgeJobResultRecord {
  return {
    bridgeJobId: envelope.bridgeJobId,
    sessionId: envelope.sessionId,
    correlationId: envelope.correlationId,
    commandId: envelope.commandId,
    target: "deepseek",
    status: "cancelled",
    startedAt,
    finishedAt: new Date().toISOString(),
    timeoutMs: envelope.timeoutMs,
    attempt: envelope.attempt,
    frameMetadata: envelope.frameMetadata,
    evidenceRefs: [],
    diagnostics: { pageAgentJob: "deepseek", failureReason: reason, controlEpoch: envelope.controlEpoch },
  };
}

function isBridgeJobCancelledError(error: unknown): error is BridgeJobCancelledError {
  return error instanceof BridgeJobCancelledError;
}

function evidenceRefsFromAdapterResult(result: NonNullable<BridgeJobResultRecord["adapterCommandResult"]>): string[] {
  if ("diagnostics" in result) return result.diagnostics.evidenceRefs ?? [];
  if ("confidenceEvidence" in result) return result.confidenceEvidence.evidenceRefs ?? [];
  return [];
}

function isDeepSeekPrepareFreshChatCommand(command: DeepSeekProviderCommand): command is DeepSeekPrepareFreshChatCommand {
  return command.commandId === DEEPSEEK_COMMAND_IDS.createFreshChat || command.commandId === DEEPSEEK_COMMAND_IDS.resetWithFreshChat;
}
