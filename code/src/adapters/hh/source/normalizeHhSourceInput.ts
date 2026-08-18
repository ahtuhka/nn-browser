import type { SourceInput, SourceInputType, SourceResolutionBranch } from "../../../domain/source/SourceInput";
import { classifyHhUrl } from "../url/classifyHhUrl";
import type { HhSourceInputObservation } from "./HhSourceInputObservation";
import type { HhSourceValidationResult } from "./HhSourceValidationResult";
import { stableHash } from "../../../prompts/stableHash";

export type HhSourceInputDraft = {
  rawUrl: string;
  label?: string;
  enabled?: boolean;
  notes?: string;
  tags?: string[];
  importRowNumber?: number | null;
  sourceResolutionBranch?: SourceResolutionBranch;
};

export function normalizeHhSourceInput(draft: HhSourceInputDraft, index: number): HhSourceInputObservation {
  const validation = validateHhSourceInput(draft);
  const urlClassification = classifyHhUrl(draft.rawUrl);
  const type = validation.type ?? defaultTypeFromClassification(urlClassification.kind);
  const sourceId = buildSourceId(type, validation.normalizedUrl ?? draft.rawUrl, index);
  const validationState = validation.ok ? "valid" : "invalid";
  const sourceInput: SourceInput = {
    sourceId,
    type,
    url: validation.normalizedUrl ?? draft.rawUrl.trim(),
    label: draft.label?.trim() || defaultLabel(type, validation.normalizedUrl ?? draft.rawUrl.trim()),
    enabled: draft.enabled ?? validation.ok,
    notes: draft.notes ?? "",
    tags: draft.tags ?? [],
    importRowNumber: draft.importRowNumber ?? null,
    validationState,
    sourceAttributionKey: buildSourceAttributionKey(type, validation.normalizedUrl ?? draft.rawUrl.trim()),
    vacancyId: validation.vacancyId ?? undefined,
    originalUrl: draft.rawUrl,
    sourceResolutionBranch: validation.sourceResolutionBranch,
  };

  return {
    sourceInput,
    urlClassification,
    diagnostics: [...validation.diagnostics, ...urlClassification.diagnostics],
  };
}

export function validateHhSourceInput(draft: HhSourceInputDraft): HhSourceValidationResult {
  const classification = classifyHhUrl(draft.rawUrl);
  const branch = draft.sourceResolutionBranch;
  if (classification.kind === "hh_search_url" || classification.kind === "hh_vacancy_url") {
    return {
      ok: true,
      type: branch ? currentContextType(classification.kind, branch) : classification.kind,
      normalizedUrl: classification.normalizedUrl,
      vacancyId: classification.vacancyId,
      sourceResolutionBranch: branch,
      diagnostics: classification.diagnostics,
    };
  }

  return {
    ok: false,
    type: null,
    normalizedUrl: null,
    vacancyId: null,
    sourceResolutionBranch: branch,
    diagnostics: classification.diagnostics.length ? classification.diagnostics : [classification.kind],
  };
}

function currentContextType(type: "hh_search_url" | "hh_vacancy_url", branch: SourceResolutionBranch): SourceInputType {
  if (branch === "active_hh_tab" || branch === "fallback_open_search_tabs" || branch === "fallback_open_vacancy_tabs") {
    return type === "hh_search_url" ? "current_hh_search" : "current_hh_vacancy";
  }
  return type;
}

function defaultTypeFromClassification(kind: string): SourceInputType {
  return kind === "hh_vacancy_url" ? "hh_vacancy_url" : "hh_search_url";
}

function buildSourceId(type: SourceInputType, url: string, index: number): string {
  return `${type}:${index + 1}:${stableHash(url)}`;
}

function buildSourceAttributionKey(type: SourceInputType, url: string): string {
  return `source:${type}:${stableHash(url)}`;
}

function defaultLabel(type: SourceInputType, url: string): string {
  return `${type} ${url}`;
}
