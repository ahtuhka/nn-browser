import type { SourceInput } from "../../../domain/source/SourceInput";
import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import type { HhTerminality } from "../protocol/HhTerminality";
import type { HhSearchSourcePaginationObservation } from "./HhSearchPaginationState";
import type { HhSearchPreviewRecord } from "./HhSearchPreviewRecord";
import type { HhSearchSourceOutcome } from "./HhSearchSourceOutcome";

export type HhSearchSourceLifecycleState = "not_started" | "collecting_pages" | "terminal";

export type HhSearchSourcePageObservation = {
  sourceId: string;
  sourceAttributionKey: string;
  normalizedPageUrl: string;
  pageOrdinal: number;
  observedAt: string;
  previewRecords: HhSearchPreviewRecord[];
  reliableEmpty: boolean;
  pagination: HhSearchSourcePaginationObservation;
  diagnostics: HhDiagnosticCode[];
};

export type HhSearchSourceTerminalObservation = {
  outcome: HhSearchSourceOutcome;
  terminality: HhTerminality;
  diagnostics: HhDiagnosticCode[];
  completedAt: string;
};

export type HhSearchSourceState = {
  sourceInput: SourceInput;
  lifecycleState: HhSearchSourceLifecycleState;
  startedAt: string;
  pageObservations: HhSearchSourcePageObservation[];
  previewRecords: HhSearchPreviewRecord[];
  visitedNormalizedPageUrls: string[];
  terminalObservation: HhSearchSourceTerminalObservation | null;
  diagnostics: HhDiagnosticCode[];
};

export type HhSourceCollectionState = {
  sources: HhSearchSourceState[];
  allSourcesTerminal: boolean;
  queueFreezeAllowed: boolean;
  sessionParkingRequired: boolean;
  diagnostics: HhDiagnosticCode[];
};
