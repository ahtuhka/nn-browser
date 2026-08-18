import { DEEPSEEK_COMMAND_IDS, type DeepSeekCommandId } from "./deepseekCommandIds";
import type { AiStage } from "../../../domain/ai/AiStage";
import type { DeepSeekSettings } from "../../../domain/settings/DeepSeekSettings";

export type DeepSeekCommandBase = {
  commandId: DeepSeekCommandId;
  operationId: string;
  sessionId: string;
  correlationId: string;
  controlEpoch?: number;
  aiTaskId: string;
  deepSeekSpaceId?: string;
};

export type DeepSeekPrepareFreshChatCommand = DeepSeekCommandBase & {
  commandId: typeof DEEPSEEK_COMMAND_IDS.createFreshChat | typeof DEEPSEEK_COMMAND_IDS.resetWithFreshChat;
  settings: DeepSeekSettings;
  timeoutMs: number;
};

export type DeepSeekRunStageCommand = DeepSeekCommandBase & {
  stage: AiStage;
  promptText: string;
  promptHash: string;
  settings?: DeepSeekSettings;
  timeoutMs: number;
  attemptNumber: number;
  preSubmitAssistantCount?: number;
  preSubmitLatestAssistantHash?: string;
  preSubmitProviderInterruptionCount?: number;
  preSubmitLatestProviderInterruptionHash?: string;
  resumeWaitingOnly?: boolean;
};

export type DeepSeekProviderCommand = DeepSeekPrepareFreshChatCommand | DeepSeekRunStageCommand;
