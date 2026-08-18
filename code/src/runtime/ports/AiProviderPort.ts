import type { AdapterCommandResult } from "../contracts/AdapterCommandResult";
import type { DeepSeekPrepareFreshChatCommand, DeepSeekRunStageCommand } from "../../adapters/deepseek/contracts/deepseekCommands";
import type { BoundStableAnswer, DeepSeekFreshChatSetupObservation } from "../../adapters/deepseek/contracts/deepseekObservations";

export interface AiProviderPort {
  prepareFreshChat(command: DeepSeekPrepareFreshChatCommand): Promise<AdapterCommandResult<DeepSeekFreshChatSetupObservation>>;
  runStage(command: DeepSeekRunStageCommand): Promise<AdapterCommandResult<BoundStableAnswer>>;
}
