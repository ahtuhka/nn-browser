import type { HhPort } from "../../runtime/ports/HhPort";
import type { HhQueueCandidate } from "../../adapters/hh/queue/HhQueueCandidate";
import { hhOrdinaryResponsePath, hhSearchVacancyUrl, hhVacancyUrl } from "../providerDomTestFixtures";

export function createFakeHhPort(): HhPort {
  return {
    async inspectCurrentContext(command) {
      return {
        kind: "success",
        observation: {
          observationName: "ordinary_response_path_present",
          resolution: "active_hh_tab",
          sourceType: "hh_search",
          sourceBatchId: "source_batch_fake_1",
          url: hhSearchVacancyUrl(),
          diagnostics: { unusableActiveTab: false, inspectedOpenSearchTabs: 0, inspectedOpenVacancyTabs: 0 },
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", url: hhSearchVacancyUrl() },
      };
    },
    async collectSearchPage(command) {
      return {
        kind: "success",
        observation: {
          observationName: "ordinary_response_path_present",
          candidates: [{ vacancyId: "hh:fake-1", sourceId: command.sourceId, sourceAttributionKey: "fake-search", url: hhVacancyUrl("fake-1"), title: "Chrome Extension Developer", company: "Forest Ltd" }],
          ignoredCandidates: [{ vacancyId: "hh:fake-2", reason: "already_applied" }, { vacancyId: "hh:fake-3", reason: "chat_or_contacts_only" }],
          queueCandidates: [
            queueCandidate(command.sourceId, "hh:fake-1", "ordinary_apply", "ai_eligible"),
            queueCandidate(command.sourceId, "hh:fake-2", "already_applied", "diagnostic_only"),
            queueCandidate(command.sourceId, "hh:fake-3", "chat_or_contacts_only", "diagnostic_only"),
          ],
          normalizedPageUrl: command.url,
          hydrationReadiness: "hydrated",
          pagination: { currentVisiblePageNumber: 1, currentPageParam: 0, nextPageUrl: null, paginationPathMode: "final_page" },
          diagnostics: [],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", url: command.url },
      };
    },
    async collectSearchPagination(command) {
      return {
        kind: "success",
        observation: {
          observationName: "ordinary_response_path_absent",
          candidates: [],
          ignoredCandidates: [],
          queueCandidates: [],
          normalizedPageUrl: command.url,
          hydrationReadiness: "empty_verified",
          pagination: { currentVisiblePageNumber: null, currentPageParam: null, nextPageUrl: null, paginationPathMode: "final_page" },
          diagnostics: [],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", url: command.url },
      };
    },
    async scrapeVacancy(command) {
      return {
        kind: "success",
        observation: {
          observationName: "ordinary_response_path_present",
          responseAvailable: true,
          ordinaryResponsePath: hhOrdinaryResponsePath(command.vacancy.vacancyId),
          hasNativeTest: false,
          pageSurface: "ordinary_vacancy",
          responseState: "ordinary_response_path_present",
          queueAdmission: "ai_route_eligible",
          terminalReason: null,
          diagnostics: [],
          vacancy: { vacancyId: command.vacancy.vacancyId, sourceId: command.vacancy.sourceId, url: command.vacancy.url, title: command.vacancy.title ?? "Chrome Extension Developer", company: command.vacancy.company, employerId: "42", employerUrl: "https://hh.ru/employer/42", descriptionText: "Build Chrome MV3 automation with TypeScript.", observedAt: new Date().toISOString() },
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high", normalizedVacancyId: command.vacancy.vacancyId },
      };
    },
    async collectCompany(command) {
      return {
        kind: "success",
        observation: {
          schemaVersion: 2,
          observationName: "candidate_crm_observed",
          surface: "employer",
          status: "ready",
          completeness: "complete",
          observedAt: new Date().toISOString(),
          url: `https://hh.ru/employer/${command.employerId}`,
          diagnostics: [],
          employerId: command.employerId ?? "42",
          name: "Forest Ltd",
          descriptionFound: true,
          descriptionText: "We build reliable browser automation products.",
          detailsFound: true,
          detailsText: "Technology company",
          siteUrl: "https://forest.example/",
          logoUrl: null,
          address: "Remote",
          industries: "Software",
          category: "IT company",
          rating: "4.8",
          reviewCount: "120",
          recommendation: "92%",
          vacancyCount: 3,
          badges: ["accredited-it"],
        },
        diagnostics: { operationId: command.operationId, commandId: command.commandId, confidence: "high" },
      };
    },
  };
}

function queueCandidate(sourceId: string, vacancyId: string, actionState: HhQueueCandidate["actionState"], queueAdmission: HhQueueCandidate["queueAdmission"]): HhQueueCandidate {
  return { sourceId, sourceAttributionKey: "fake-search", vacancyId, canonicalUrl: hhVacancyUrl(vacancyId), title: "Chrome Extension Developer", company: "Forest Ltd", actionState, queueAdmission, diagnostics: [] };
}
