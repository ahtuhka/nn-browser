import type { CompanionContextSnippet } from "../../domain/companion/CompanionContextSnippet";
import type { RuntimeTruthProjection } from "../truth/RuntimeTruthProjection";

export function buildCompanionContextSnippet(truth: RuntimeTruthProjection, createdAt = new Date().toISOString()): CompanionContextSnippet {
  return {
    companionContextSnippetId: `companion_context_snippet_${truth.identity.sessionId}_${truth.identity.lastEventSeq}`,
    sessionId: truth.identity.sessionId,
    pipelineGlossary: ["collect", "collect_plus_process", "collect_plus_process_plus_respond"],
    groupedMetrics: {
      collection: truth.collection,
      analytics: truth.analytics,
      responses: truth.responses,
      ledgers: truth.ledgers,
    },
    structuredDigestJson: {
      sessionId: truth.identity.sessionId,
      mode: truth.identity.mode,
      statusDetails: truth.statusDetails,
      readiness: truth.readiness,
    },
    timingBlockerContext: {
      waitProblemCause: truth.statusDetails.waitProblemCause,
      providerHealth: truth.statusDetails.providerHealth,
      hhHealth: truth.statusDetails.hhHealth,
      workspaceHealth: truth.statusDetails.workspaceHealth,
    },
    taskInstructions: [
      "distinguish normal product filtering from technical anomalies",
      "explain current state without creating product truth",
      "do not own workflow decisions, counters, blocker state, response success, manual queue membership, or market facts",
    ],
    sourceOfTruthEventSeq: truth.identity.lastEventSeq,
    createdAt,
  };
}
