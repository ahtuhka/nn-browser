import type { SourceResolutionBranch } from "../../../domain/source/SourceInput";
import { buildHhSourceBatch } from "../source/buildHhSourceBatch";
import { classifyHhUrl } from "../url/classifyHhUrl";
import type { HhUrlKind } from "../url/HhUrlClassification";
import { compareHhCurrentContextTabOrder, type HhCurrentContextTabSnapshot } from "./HhCurrentContextTabSnapshot";
import type { HhCurrentContextCandidate, HhCurrentContextResolutionObservation } from "./HhCurrentContextResolutionObservation";
import { buildHhCurrentContextTabPolicy } from "./currentContextTabPolicy";

export type HhCurrentContextResolverInput = {
  tabs: HhCurrentContextTabSnapshot[];
  sourceBatchId: string;
  createdAt: string;
};

export function resolveCurrentHhSource(input: HhCurrentContextResolverInput): HhCurrentContextResolutionObservation {
  const tabs = [...input.tabs].sort(compareHhCurrentContextTabOrder);
  const activeCandidate = candidateForBranch(tabs.filter((tab) => tab.active), "active_hh_tab", ["hh_search_url", "hh_vacancy_url"]);
  const fallbackSearchCandidates = candidatesForBranch(
    tabs.filter((tab) => !tab.active),
    "fallback_open_search_tabs",
    ["hh_search_url"],
  );
  const fallbackVacancyCandidates = candidatesForBranch(
    tabs.filter((tab) => !tab.active),
    "fallback_open_vacancy_tabs",
    ["hh_vacancy_url"],
  );
  const selectedCandidates = activeCandidate ? [activeCandidate] : fallbackSearchCandidates.length ? fallbackSearchCandidates : fallbackVacancyCandidates;
  const selectedCandidate = selectedCandidates[0] ?? null;
  const diagnostics = buildResolutionDiagnostics({ tabs, activeCandidate, fallbackSearchCandidate: fallbackSearchCandidates[0] ?? null, fallbackVacancyCandidate: fallbackVacancyCandidates[0] ?? null });

  if (!selectedCandidate) {
    const sourceBatch = buildHhSourceBatch({ sourceBatchId: input.sourceBatchId, drafts: [], createdAt: input.createdAt }).sourceBatch;
    return {
      status: "no_source_available",
      sourceResolutionBranch: "no_source_available",
      selectedCandidate: null,
      sourceInput: null,
      sourceBatch,
      sourceInputObservation: null,
      candidates: [],
      diagnostics: [...diagnostics, "no_source_available"],
    };
  }

  const drafts = selectedCandidates.map((candidate) => ({
    rawUrl: candidate.urlClassification.normalizedUrl ?? candidate.tab.url ?? "",
    label: `current browser context ${candidate.branch}`,
    sourceResolutionBranch: candidate.branch,
    tags: ["current_browser_context"],
  }));
  const built = buildHhSourceBatch({
    sourceBatchId: input.sourceBatchId,
    drafts,
    createdAt: input.createdAt,
  });
  const observation = built.observations[0];

  return {
    status: "resolved",
    sourceResolutionBranch: selectedCandidate.branch,
    selectedCandidate,
    sourceInput: observation?.sourceInput ?? null,
    sourceBatch: built.sourceBatch,
    sourceInputObservation: observation ?? null,
    candidates: selectedCandidates,
    diagnostics: [...diagnostics, ...selectedCandidates.flatMap((candidate) => candidate.diagnostics), ...built.diagnostics],
  };
}

function candidateForBranch(
  tabs: HhCurrentContextTabSnapshot[],
  branch: Exclude<SourceResolutionBranch, "no_source_available">,
  acceptedKinds: HhUrlKind[],
): HhCurrentContextCandidate | null {
  for (const tab of tabs) {
    if (!tab.url) continue;
    const urlClassification = classifyHhUrl(tab.url);
    if (!acceptedKinds.includes(urlClassification.kind)) continue;
    const policy = buildHhCurrentContextTabPolicy(branch);
    return {
      branch,
      tab,
      urlClassification,
      tabOwnership: policy.tabOwnership,
      sourceAcquisitionMode: policy.sourceAcquisitionMode,
      diagnostics: urlClassification.diagnostics,
    };
  }
  return null;
}

function candidatesForBranch(
  tabs: HhCurrentContextTabSnapshot[],
  branch: Exclude<SourceResolutionBranch, "no_source_available">,
  acceptedKinds: HhUrlKind[],
): HhCurrentContextCandidate[] {
  return tabs.flatMap((tab) => {
    if (!tab.url) return [];
    const urlClassification = classifyHhUrl(tab.url);
    if (!acceptedKinds.includes(urlClassification.kind)) return [];
    const policy = buildHhCurrentContextTabPolicy(branch);
    return [{ branch, tab, urlClassification, tabOwnership: policy.tabOwnership, sourceAcquisitionMode: policy.sourceAcquisitionMode, diagnostics: urlClassification.diagnostics }];
  });
}

function buildResolutionDiagnostics(input: {
  tabs: HhCurrentContextTabSnapshot[];
  activeCandidate: HhCurrentContextCandidate | null;
  fallbackSearchCandidate: HhCurrentContextCandidate | null;
  fallbackVacancyCandidate: HhCurrentContextCandidate | null;
}): string[] {
  const diagnostics: string[] = [];
  const activeTabs = input.tabs.filter((tab) => tab.active);
  if (activeTabs.length > 0 && !input.activeCandidate && (input.fallbackSearchCandidate || input.fallbackVacancyCandidate)) {
    diagnostics.push("active_tab_unusable_fallback_available");
  }
  if (activeTabs.length > 0 && !input.activeCandidate && !input.fallbackSearchCandidate && !input.fallbackVacancyCandidate) {
    diagnostics.push("active_tab_unusable");
  }
  return diagnostics;
}
