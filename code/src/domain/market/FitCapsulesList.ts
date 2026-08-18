import type { FitCapsule } from "../ai/RouteOutcome";
import type { RouteOutcome } from "../ai/RouteOutcome";

export type FitCapsulesListItem = {
  vacancyId: string;
  route?: RouteOutcome;
  fitCapsule: FitCapsule;
  sourceRef?: string;
  acceptedAiAttemptId?: string;
};

export type FitCapsulesList = {
  sessionId: string;
  items: FitCapsulesListItem[];
  builtAt: string;
  sourceOfTruthEventSeq: number;
};
