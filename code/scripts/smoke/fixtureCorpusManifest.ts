import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { parseHTML } from "linkedom";
import { resolveSavedFixtureRoot } from "../workspaceRoot";
import { captureHhPageSurfaceSnapshot } from "../../src/adapters/hh/page-recognition/live-dom/captureHhPageSurfaceSnapshot";
import { readHhSearchPageTypedObservation } from "../../src/adapters/hh/page-recognition/search/readHhSearchPage";
import { readHhResponseMatrix } from "../../src/adapters/hh/page-recognition/response/readHhResponseMatrix";
import { readHhNativeTest } from "../../src/adapters/hh/page-recognition/response-fill/readHhNativeTest";
import { readDeepSeekPageObservation } from "../../src/adapters/deepseek";
import type { DeepSeekRunStageCommand } from "../../src/adapters/deepseek/contracts/deepseekCommands";

export type FixtureCorpusDomain = "hh" | "deepseek" | "unknown";
export type FixtureCorpusProofSurface = "saved_fixture_evidence" | "not_acceptance_evidence";

export type FixtureAcceptanceLink = {
  evidenceId: string;
  proofSurface: FixtureCorpusProofSurface | "adapter_contract_evidence";
  validationRuleId: string;
  scenarioId: string;
  releaseGateId?: string;
};

export type FixturePageClassification = {
  file: string;
  provider: FixtureCorpusDomain;
  classification: string;
  diagnostics: string[];
};

export type FixtureCorpusManifestRow = {
  folder: string;
  required: boolean;
  domain: FixtureCorpusDomain;
  proofSurface: FixtureCorpusProofSurface;
  descriptionPresent: boolean;
  expectedState: string | null;
  source: "saved_page_html" | "missing_saved_page_html";
  freshness: "not_recorded";
  newestArtifactModifiedAt: string | null;
  htmlFileCount: number;
  actualClassifications: string[];
  pages: FixturePageClassification[];
  acceptanceLinks: FixtureAcceptanceLink[];
  expectationStatus: "matches" | "disagrees" | "metadata_only_unchecked";
  blockingReasons: string[];
};

export type FixtureCorpusManifest = {
  fixtureRoot: string;
  generatedAt: string;
  foldersScanned: number;
  requiredFolders: number;
  htmlFilesScanned: number;
  rows: FixtureCorpusManifestRow[];
  blockingRows: Array<Pick<FixtureCorpusManifestRow, "folder" | "blockingReasons" | "expectedState" | "actualClassifications" | "acceptanceLinks">>;
};

type ManifestOptions = {
  fixtureRoot?: string;
  generatedAt?: string;
  folderFilter?: (folder: string) => boolean;
};

export function buildFixtureCorpusManifest(options: ManifestOptions = {}): FixtureCorpusManifest {
  const fixtureRoot = options.fixtureRoot ?? resolveSavedFixtureRoot();
  if (!existsSync(fixtureRoot)) throw new Error(`fixtures root missing: ${fixtureRoot}. Set NN_FIXTURE_ROOT to saved fixture corpus root.`);
  const rows = readdirSync(fixtureRoot)
    .filter((name) => statSync(join(fixtureRoot, name)).isDirectory())
    .filter((name) => options.folderFilter?.(name) ?? true)
    .sort((left, right) => left.localeCompare(right))
    .map((folder) => buildRow(fixtureRoot, folder));
  return {
    fixtureRoot,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    foldersScanned: rows.length,
    requiredFolders: rows.filter((row) => row.required).length,
    htmlFilesScanned: rows.reduce((sum, row) => sum + row.htmlFileCount, 0),
    rows,
    blockingRows: rows
      .filter((row) => row.blockingReasons.length > 0)
      .map(({ folder, blockingReasons, expectedState, actualClassifications, acceptanceLinks }) => ({
        folder,
        blockingReasons,
        expectedState,
        actualClassifications,
        acceptanceLinks,
      })),
  };
}

export function assertFixtureCorpusManifest(manifest: FixtureCorpusManifest, domain?: FixtureCorpusDomain): void {
  const rows = domain ? manifest.rows.filter((row) => row.domain === domain) : manifest.rows;
  const blockingRows = rows.filter((row) => row.blockingReasons.length > 0);
  if (blockingRows.length > 0) {
    throw new Error(`fixture corpus manifest has blocking rows: ${blockingRows.map((row) => `${row.folder}(${row.blockingReasons.join(",")})`).join("; ")}`);
  }
}

function buildRow(fixtureRoot: string, folder: string): FixtureCorpusManifestRow {
  const folderPath = join(fixtureRoot, folder);
  const domain = domainForFolder(folder);
  const descriptionPath = join(folderPath, "description.txt");
  const description = existsSync(descriptionPath) ? readFileSync(descriptionPath, "utf8") : "";
  const required = domain !== "unknown" && Boolean(description);
  const htmlFiles = walkHtml(folderPath);
  const pages = htmlFiles.map((file) => classifyPage(fixtureRoot, folder, file));
  const actualClassifications = [...new Set(pages.map((page) => `${page.provider}:${page.classification}`))].sort();
  const acceptanceLinks = acceptanceLinksFor(folder, domain);
  const expectationStatus = expectedMatches(folder, domain, actualClassifications);
  const blockingReasons = [
    required && !description && "description_missing",
    required && htmlFiles.length === 0 && "html_saved_page_missing",
    required && pages.length > 0 && pages.every((page) => page.provider === "unknown") && "dom_classification_missing",
    required && expectationStatus === "disagrees" && "expected_actual_disagreement",
    required && acceptanceLinks.length === 0 && "acceptance_linkage_missing",
  ].filter(Boolean) as string[];
  return {
    folder,
    required,
    domain,
    proofSurface: required ? "saved_fixture_evidence" : "not_acceptance_evidence",
    descriptionPresent: Boolean(description),
    expectedState: extractExpectedState(description),
    source: htmlFiles.length > 0 ? "saved_page_html" : "missing_saved_page_html",
    freshness: "not_recorded",
    newestArtifactModifiedAt: newestModifiedAt([descriptionPath, ...htmlFiles]),
    htmlFileCount: htmlFiles.length,
    actualClassifications,
    pages,
    acceptanceLinks,
    expectationStatus,
    blockingReasons,
  };
}

function classifyPage(fixtureRoot: string, folder: string, file: string): FixturePageClassification {
  const html = readFileSync(file, "utf8");
  const { document } = parseHTML(html);
  const relativeFile = relative(fixtureRoot, file);
  if (isHhPage(html, folder)) {
    const surface = captureHhPageSurfaceSnapshot(document);
    const search = surface.pageKind === "search"
      ? readHhSearchPageTypedObservation(document, { evidenceRef: relativeFile, observedAt: "2026-01-01T00:00:00.000Z" }).observation
      : null;
    const response = surface.pageKind === "response_form"
      ? readHhResponseMatrix(document, { observedAt: "2026-01-01T00:00:00.000Z" }).observation
      : null;
    const nativeTest = surface.pageKind === "response_form"
      ? readHhNativeTest(document, "fixture")
      : null;
    return {
      file: relativeFile,
      provider: "hh",
      classification: nativeTest && nativeTest.support !== "absent"
        ? `native_test_${nativeTest.support}:${nativeTest.questions.map((question) => question.fieldType).sort().join(",") || "no_questions"}`
        : response ? `${surface.pageKind}:${response.phase}` : surface.pageKind,
      diagnostics: search?.diagnostics ?? nativeTest?.diagnostics ?? response?.diagnostics ?? [],
    };
  }
  if (isDeepSeekPage(html, folder)) {
    const { observation } = readDeepSeekPageObservation(document, deepSeekFixtureCommand(folder));
    return {
      file: relativeFile,
      provider: "deepseek",
      classification: observation.observationName,
      diagnostics: observation.diagnostics,
    };
  }
  return { file: relativeFile, provider: "unknown", classification: "unknown", diagnostics: ["unrecognized_saved_page"] };
}

function deepSeekFixtureCommand(folder: string): DeepSeekRunStageCommand | undefined {
  if (!/generation_started|reasoning_in_progress|streaming/.test(folder)) return undefined;
  return {
    commandId: "deepseek.submit_prompt",
    operationId: `op_fixture_manifest_${folder}`,
    sessionId: "session_fixture_manifest",
    correlationId: `corr_fixture_manifest_${folder}`,
    aiTaskId: `ai_fixture_manifest_${folder}`,
    stage: folder.includes("streaming") ? "stage3_cover_letter" : "stage1_route_fit_capsule",
    promptText: "fixture manifest prompt baseline",
    promptHash: "fixture_manifest_prompt_hash",
    timeoutMs: 300000,
    attemptNumber: 1,
    preSubmitAssistantCount: folder.includes("streaming") ? 1 : 0,
  };
}

function domainForFolder(folder: string): FixtureCorpusDomain {
  if (folder.startsWith("hh_")) return "hh";
  if (folder.startsWith("deepseek_")) return "deepseek";
  return "unknown";
}

function acceptanceLinksFor(folder: string, domain: FixtureCorpusDomain): FixtureAcceptanceLink[] {
  if (domain === "hh") {
    return [
      {
        evidenceId: "hh_collection_fixture_corpus_smoke",
        proofSurface: "saved_fixture_evidence",
        validationRuleId: "hh_fixture_corpus_smoke",
        scenarioId: "scenario_hh_collection_and_queue_freeze",
      },
      ...(folder.includes("native_test") ? [{
        evidenceId: "native_test_answering_saved_fixture_smoke",
        proofSurface: "saved_fixture_evidence" as const,
        validationRuleId: "hh_native_test_fixture_corpus_smoke",
        scenarioId: "scenario_native_test_answering_boundary",
        releaseGateId: "native_test_answering_boundary",
      }] : []),
      ...(folder.includes("resume_upkeep") ? [{
        evidenceId: "resume_upkeep_saved_fixture_corpus_smoke",
        proofSurface: "saved_fixture_evidence" as const,
        validationRuleId: "hh_fixture_corpus_smoke",
        scenarioId: "scenario_resume_upkeep_boundary",
        releaseGateId: "resume_upkeep_boundary",
      }] : []),
    ];
  }
  if (domain === "deepseek") {
    return [
      {
        evidenceId: "deepseek_binding_retry_saved_fixture_smoke",
        proofSurface: "saved_fixture_evidence",
        validationRuleId: "deepseek_fixture_corpus_smoke",
        scenarioId: "scenario_deepseek_consent_handoff_chronology",
        releaseGateId: "deepseek_bound_answer_and_same_chat_retry",
      },
      ...(folder.includes("exact_refusal") ? [{
        evidenceId: "deepseek_refusal_saved_fixture_smoke",
        proofSurface: "saved_fixture_evidence" as const,
        validationRuleId: "deepseek_fixture_corpus_smoke",
        scenarioId: "scenario_deepseek_consent_handoff_chronology",
        releaseGateId: "deepseek_refusal_and_provider_health",
      }] : []),
      ...(folder.includes("companion") ? [{
        evidenceId: "companion_ai_saved_fixture_contracts_smoke",
        proofSurface: "saved_fixture_evidence" as const,
        validationRuleId: "deepseek_companion_market_fixture_contracts_smoke",
        scenarioId: "scenario_companion_ai_boundary",
        releaseGateId: "companion_ai_boundary",
      }] : []),
      ...(folder.includes("market") ? [{
        evidenceId: "market_intelligence_saved_fixture_contracts_smoke",
        proofSurface: "saved_fixture_evidence" as const,
        validationRuleId: "deepseek_companion_market_fixture_contracts_smoke",
        scenarioId: "scenario_market_intelligence_boundary",
        releaseGateId: "market_intelligence_boundary",
      }] : []),
      ...(folder.includes("fresh_chat") ? [{
        evidenceId: "deepseek_fresh_chat_settings_adapter_fixture_smoke",
        proofSurface: "adapter_contract_evidence" as const,
        validationRuleId: "deepseek_fresh_chat_settings_fixture_smoke",
        scenarioId: "scenario_deepseek_consent_handoff_chronology",
        releaseGateId: "deepseek_fresh_chat_and_settings_verified",
      }] : []),
    ];
  }
  return [];
}

function expectedMatches(folder: string, domain: FixtureCorpusDomain, classifications: string[]): FixtureCorpusManifestRow["expectationStatus"] {
  if (domain === "unknown" || classifications.length === 0) return "metadata_only_unchecked";
  const joined = classifications.join(" ");
  if (domain === "hh") return hhExpectedMatches(folder, joined);
  return deepSeekExpectedMatches(folder, joined);
}

function hhExpectedMatches(folder: string, actual: string): FixtureCorpusManifestRow["expectationStatus"] {
  if (folder.includes("search_")) return actual.includes("hh:search") ? "matches" : "disagrees";
  if (folder.includes("global_captcha")) return actual.includes("hh:captcha") ? "matches" : "disagrees";
  if (folder.includes("global_login")) return actual.includes("hh:global_login") ? "matches" : "disagrees";
  if (folder.includes("resumes_inventory")) return actual.includes("hh:resume_inventory") ? "matches" : "disagrees";
  if (folder.includes("resume_upkeep") || folder.includes("resume_")) return actual.includes("hh:resume_inventory") || actual.includes("hh:vacancy") || actual.includes("hh:archived_deleted_unavailable") ? "matches" : "metadata_only_unchecked";
  if (folder.includes("native_test")) return actual.includes("hh:native_test_supported") ? "matches" : "disagrees";
  if (folder.includes("response_") || folder.includes("native_test")) return actual.includes("hh:response_form") || actual.includes("hh:already_applied_or_chat") || actual.includes("hh:vacancy") ? "matches" : "disagrees";
  if (folder.includes("vacancy_")) return actual.includes("hh:vacancy") || actual.includes("hh:already_applied_or_chat") || actual.includes("hh:archived_deleted_unavailable") || actual.includes("hh:vacancy_specific_permission_or_login") ? "matches" : "disagrees";
  return "metadata_only_unchecked";
}

function deepSeekExpectedMatches(folder: string, actual: string): FixtureCorpusManifestRow["expectationStatus"] {
  if (folder.includes("fresh_chat")) return actual.includes("deepseek:fresh_chat_ready") || actual.includes("deepseek:prompt_inserted") ? "matches" : "disagrees";
  if (folder.includes("prompt_inserted")) return actual.includes("deepseek:prompt_inserted") ? "matches" : "disagrees";
  if (folder.includes("generation_started") || folder.includes("streaming") || folder.includes("reasoning_in_progress")) return actual.includes("deepseek:generation_in_progress") ? "matches" : "disagrees";
  if (folder.includes("signin") || folder.includes("login")) return actual.includes("deepseek:login_gate") ? "matches" : "disagrees";
  if (folder.includes("technical_error")) return actual.includes("deepseek:technical_error") ? "matches" : "disagrees";
  if (folder.includes("quota") || folder.includes("rate") || folder.includes("policy_blocker")) return actual.includes("provider") || actual.includes("login_gate") ? "matches" : "disagrees";
  if (folder.includes("complete") || folder.includes("answer") || folder.includes("existing_chat") || folder.includes("refusal") || folder.includes("companion") || folder.includes("market")) {
    return actual.includes("deepseek:answer_unbound") || actual.includes("deepseek:bound_stable_answer") || actual.includes("deepseek:generation_in_progress") ? "matches" : "disagrees";
  }
  return "metadata_only_unchecked";
}

function extractExpectedState(description: string): string | null {
  if (!description) return null;
  const lines = description.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const stateIndex = lines.findIndex((line) => /^state:|^site state:|^sostoyanie saita:/i.test(transliterateHeader(line)));
  if (stateIndex >= 0 && lines[stateIndex + 1]) return lines[stateIndex + 1];
  const fixtureIndex = lines.findIndex((line) => /^fixture:/i.test(line));
  if (fixtureIndex >= 0 && lines[fixtureIndex + 1]) return lines[fixtureIndex + 1];
  return lines.slice(0, 3).join(" | ") || null;
}

function transliterateHeader(value: string): string {
  return value
    .replace(/\u0421\u043e\u0441\u0442\u043e\u044f\u043d\u0438\u0435 \u0441\u0430\u0439\u0442\u0430/g, "sostoyanie saita")
    .toLowerCase();
}

function newestModifiedAt(files: string[]): string | null {
  const times = files.filter((file) => existsSync(file)).map((file) => statSync(file).mtimeMs);
  if (times.length === 0) return null;
  return new Date(Math.max(...times)).toISOString();
}

function isHhPage(html: string, folder: string): boolean {
  return folder.startsWith("hh_") || /\bhh\.ru\b|data-qa="vacancy|data-qa="serp|account-captcha|HeadHunter/i.test(html);
}

function isDeepSeekPage(html: string, folder: string): boolean {
  return folder.startsWith("deepseek_") || /chat\.deepseek\.com|DeepSeek/i.test(html);
}

function walkHtml(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const stats = statSync(path);
    if (stats.isDirectory()) return name.endsWith("_files") ? [] : walkHtml(path);
    return [".html", ".htm"].includes(extname(path).toLowerCase()) ? [path] : [];
  }).sort((left, right) => left.localeCompare(right));
}
