import type { BridgeJobEnvelope } from "../contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../contracts/BridgeJobResultRecord";

export interface DeepSeekTabActionPort {
  runDeepSeekBridgeJob(envelope: BridgeJobEnvelope): Promise<BridgeJobResultRecord>;
}
