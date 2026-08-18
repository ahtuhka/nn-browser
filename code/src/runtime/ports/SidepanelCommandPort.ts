import type { RuntimeCommandEnvelope } from "../contracts/RuntimeCommandEnvelope";
import type { RuntimeResultEnvelope } from "../contracts/RuntimeResultEnvelope";
import type { RuntimeErrorEnvelope } from "../contracts/RuntimeErrorEnvelope";

export interface SidepanelCommandPort {
  sendRuntimeCommand(command: RuntimeCommandEnvelope): Promise<RuntimeResultEnvelope | RuntimeErrorEnvelope>;
}
