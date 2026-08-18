import type { SourceInputType, SourceResolutionBranch } from "../../../domain/source/SourceInput";

export type HhSourceValidationResult = {
  ok: boolean;
  type: SourceInputType | null;
  normalizedUrl: string | null;
  vacancyId: string | null;
  sourceResolutionBranch?: SourceResolutionBranch;
  diagnostics: string[];
};
