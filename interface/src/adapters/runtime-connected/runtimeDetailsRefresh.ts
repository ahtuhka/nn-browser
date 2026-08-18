import type { CockpitController } from "../../ports/cockpitController"
import type { RuntimeTruthProjection } from "../../ports/runtimeTruthProjection"
import type { RuntimeConnectedCockpitPort, RuntimeDetailSnapshot } from "./runtimeConnectedCockpitPort"

export async function readRuntimeDetailsWithOneRefresh(
  runtimePort: RuntimeConnectedCockpitPort,
  kind: Parameters<CockpitController["loadRuntimeDetails"]>[0],
  snapshotId: string,
): Promise<{ details: RuntimeDetailSnapshot; refreshedTruth?: RuntimeTruthProjection }> {
  try {
    return { details: await runtimePort.details.read(kind, snapshotId) }
  } catch (error) {
    if (!(error instanceof Error)
      || ((error as Error & { code?: unknown }).code !== "runtime_projection_stale"
        && !error.message.includes("runtime_projection_stale"))) throw error
    const refreshedTruth = await runtimePort.projections.read()
    return {
      details: await runtimePort.details.read(kind, refreshedTruth.identity.snapshotId),
      refreshedTruth,
    }
  }
}
