import type { BridgeJobEnvelope } from "../contracts/BridgeJobEnvelope";
import type { BridgeJobResultRecord } from "../contracts/BridgeJobResultRecord";

export interface HhContentActionPort {
  runHhBridgeJob(envelope: BridgeJobEnvelope): Promise<BridgeJobResultRecord>;
}
