import assert from "node:assert/strict";
import { mapCockpitUiCommandToRuntimeCommandEnvelope } from "../../../interface/src/adapters/runtime-connected/mapCockpitUiCommandToRuntimeCommandEnvelope";

const context = { sessionId: null, correlationId: "corr_interface_start_boundary", now: "2026-01-01T00:00:00.000Z" };

const currentContextEnvelope = mapCockpitUiCommandToRuntimeCommandEnvelope({
  type: "start_or_resume",
  snapshot: {
    runMode: "collect",
    sessionPlan: {
      planId: "start-current-context",
      name: "Current hh.ru context",
      createdAt: context.now,
      updatedAt: context.now,
      launchKind: "current_context",
      sources: [],
      draftSettingsRef: null,
      validationSummary: {},
      sourceStats: { sourcesTotal: 0, sourcesEnabled: 0, sourcesInvalid: 0, exactDuplicateSourceRows: 0 },
      uploadedFileName: null,
      sourceResolutionBranch: "active_hh_tab",
    },
    savedFilterSettings: {},
    finalSelectedSettingsPreviewAccepted: true,
  } as any,
}, context);

assert(currentContextEnvelope);
assert.equal(currentContextEnvelope.commandId, "start_or_resume");
assert.equal(currentContextEnvelope.payload.mode, "collect");
assert.equal(currentContextEnvelope.payload.sourceBatch, undefined);
assert.equal((currentContextEnvelope.payload.sessionSnapshot as any).sessionPlan.launchKind, "current_context");
assert.equal("snapshot" in currentContextEnvelope.payload, false);

const vacancyEnvelope = mapCockpitUiCommandToRuntimeCommandEnvelope({
  type: "start_or_resume",
  snapshot: {
    runMode: "collect_plus_process_plus_respond",
    sessionPlan: {
      planId: "uploaded-vacancy-plan",
      name: "Uploaded vacancies",
      createdAt: context.now,
      updatedAt: context.now,
      launchKind: "uploaded_vacancy_table",
      sources: [{
        sourceId: "uploaded:1",
        type: "hh_vacancy_url",
        url: "https://hh.ru/vacancy/123",
        label: "Vacancy",
        enabled: true,
        notes: "",
        tags: [],
        importRowNumber: 2,
        validationState: "valid",
        sourceAttributionKey: "https://hh.ru/vacancy/123",
        originalUrl: "https://hh.ru/vacancy/123?from=table",
      }],
      draftSettingsRef: null,
      validationSummary: { validEnabled: 1 },
      sourceStats: { sourcesTotal: 1, sourcesEnabled: 1, sourcesInvalid: 0, exactDuplicateSourceRows: 0 },
      uploadedFileName: "vacancies.csv",
    },
    candidateProfile: {
      searchStrategy: "TypeScript browser workflow roles.",
      marketOffer: "React, TypeScript, MV3 automation.",
      desiredPrice: "Fair senior compensation.",
      stopFactors: "No full-office schedule.",
      contacts: "candidate@example.com",
      coverLetterStylePreferences: null,
    },
    savedFilterSettings: {},
    duplicateResponsePolicy: "one_representative_per_duplicate_group",
    routeResponsePolicy: "respond_good_and_meh",
    dailyResponseLimit: 20,
    schedulePolicy: { windowStartLocalTime: "00:00", windowEndLocalTime: "23:59", timezone: "Europe/Istanbul" },
    nativeTestAutomationPolicy: { mode: "manual_only" },
    resumePolicySnapshot: null,
    aiDataTransferConsentAccepted: true,
    finalSelectedSettingsPreviewAccepted: true,
  } as any,
}, context);

assert(vacancyEnvelope);
const vacancyPayload = vacancyEnvelope.payload as any;
assert.equal(vacancyPayload.mode, "collect_plus_process_plus_respond");
assert.equal(vacancyPayload.externalAiConsentAccepted, true);
assert.equal(vacancyPayload.candidateProfileContextAccepted, true);
assert.equal(vacancyPayload.routeResponsePolicy, "respond_good_and_meh");
assert.equal(vacancyPayload.sessionSnapshot.aiDataTransferConsentAccepted, true);
assert.equal(vacancyPayload.sourceBatch.sources[0].vacancyId, "123");
assert.equal(vacancyPayload.sourceBatch.sources[0].type, "hh_vacancy_url");
assert.equal("snapshot" in vacancyPayload, false);

console.log(JSON.stringify({
  smoke: "interface_start_boundary",
  currentContextSourceBatch: currentContextEnvelope.payload.sourceBatch ?? null,
  uploadedVacancyId: vacancyPayload.sourceBatch.sources[0].vacancyId,
  payloadShape: "core_start_or_resume_payload",
}));
