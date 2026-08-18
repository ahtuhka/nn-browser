import type { WorkflowEffect } from "../workflow/effectTypes";

export type AdapterCommandDispatchTarget = "hh" | "deepseek";

export type AdapterCommandDispatch = {
  adapterCommandDispatchId: string;
  sessionId: string;
  correlationId: string;
  controlEpoch?: number;
  target: AdapterCommandDispatchTarget;
  commandId: string;
  workflowEffectType: WorkflowEffect["type"];
  bridgeJobId?: string;
  durableUnitId?: string;
  createdAt: string;
  diagnostics: Record<string, unknown>;
};
