import type { RuntimeTruthProjection } from "../truth/RuntimeTruthProjection";

export interface ProjectionSubscriptionPort {
  publishRuntimeTruthProjection(projection: RuntimeTruthProjection): Promise<void>;
}
