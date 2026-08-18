export type RuntimeTraceHealth =
  | { status: "healthy" }
  | { status: "degraded"; reason: string; since: string };

export type RuntimeSupportDiagnostics = {
  generatedAt: string;
  traceHealth: RuntimeTraceHealth;
  runtimeTraceTail: Record<string, unknown>[];
  errorLogTail: string[];
};
