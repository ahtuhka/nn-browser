export type CompanionContextSnippet = {
  companionContextSnippetId: string;
  sessionId: string;
  pipelineGlossary: string[];
  groupedMetrics: Record<string, unknown>;
  structuredDigestJson: Record<string, unknown>;
  timingBlockerContext: Record<string, unknown>;
  taskInstructions: string[];
  sourceOfTruthEventSeq: number;
  createdAt: string;
};
