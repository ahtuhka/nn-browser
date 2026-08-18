import type { AdapterCommandResult, AdapterDiagnostics } from "../contracts/AdapterCommandResult";
import type { BridgeJobResultRecord } from "../contracts/BridgeJobResultRecord";

export function bridgeJobAdapterCommandResult<TObservation>(
  result: BridgeJobResultRecord,
  fallbackDiagnostics: AdapterDiagnostics,
): AdapterCommandResult<TObservation> {
  if (result.adapterCommandResult) return result.adapterCommandResult as AdapterCommandResult<TObservation>;
  if (result.status === "timed_out") return { kind: "timeout", operation: result.commandId, diagnostics: fallbackDiagnostics };
  if (result.status === "cancelled") return { kind: "retryable_infrastructure_error", reason: "bridge_job_cancelled", diagnostics: fallbackDiagnostics };
  return { kind: "provider_or_runtime_error", reason: "bridge_job_failed_without_adapter_result", diagnostics: fallbackDiagnostics };
}
