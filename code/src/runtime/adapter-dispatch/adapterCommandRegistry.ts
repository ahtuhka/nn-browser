import { DEEPSEEK_COMMAND_IDS, type DeepSeekCommandId } from "../../adapters/deepseek/contracts/deepseekCommandIds";
import { HH_COMMAND_IDS, HH_COMMAND_ID_VALUES, type HhCommandId } from "../../adapters/hh/contracts/hhCommandIds";
import type { BridgeExecutionWorld } from "../contracts/BridgeJobEnvelope";
import type { AdapterCommandDispatchTarget } from "./AdapterCommandDispatch";

export type AdapterCommandId = HhCommandId | DeepSeekCommandId;

export type AdapterCommandMetadata = {
  target: AdapterCommandDispatchTarget;
  timeoutMs: number;
  executionWorld: BridgeExecutionWorld;
};

const ADAPTER_TARGET_TIMEOUT_MS = {
  hh: 30000,
  deepseek: 300000,
} as const satisfies Record<AdapterCommandDispatchTarget, number>;

const HH_COMMAND_METADATA = Object.fromEntries(
  HH_COMMAND_ID_VALUES.map((commandId) => [commandId, metadata("hh", hhCommandTimeoutMs(commandId))]),
) as Record<HhCommandId, AdapterCommandMetadata>;

const DEEPSEEK_COMMAND_METADATA = Object.fromEntries(
  (Object.values(DEEPSEEK_COMMAND_IDS) as DeepSeekCommandId[]).map((commandId) => [commandId, metadata("deepseek")]),
) as Record<DeepSeekCommandId, AdapterCommandMetadata>;

export const ADAPTER_COMMAND_REGISTRY: Record<AdapterCommandId, AdapterCommandMetadata> = {
  ...HH_COMMAND_METADATA,
  ...DEEPSEEK_COMMAND_METADATA,
};

export function adapterCommandMetadataFor(commandId: string): AdapterCommandMetadata | undefined {
  return ADAPTER_COMMAND_REGISTRY[commandId as AdapterCommandId];
}

export function requireAdapterCommandMetadata(commandId: string): AdapterCommandMetadata {
  const commandMetadata = adapterCommandMetadataFor(commandId);
  if (!commandMetadata) throw new Error(`Unknown adapter command id: ${commandId}`);
  return commandMetadata;
}

function metadata(target: AdapterCommandDispatchTarget, timeoutMs: number = ADAPTER_TARGET_TIMEOUT_MS[target]): AdapterCommandMetadata {
  return { target, timeoutMs, executionWorld: "isolated" };
}

function hhCommandTimeoutMs(commandId: HhCommandId): number {
  if (commandId === HH_COMMAND_IDS.collectSearchPage || commandId === HH_COMMAND_IDS.collectSearchPagination) return 90000;
  return ADAPTER_TARGET_TIMEOUT_MS.hh;
}
