import type { SourceInput } from "../../../domain/source/SourceInput";
import type { HhUrlClassification } from "../url/HhUrlClassification";

export type HhSourceInputObservation = {
  sourceInput: SourceInput;
  urlClassification: HhUrlClassification;
  diagnostics: string[];
};
