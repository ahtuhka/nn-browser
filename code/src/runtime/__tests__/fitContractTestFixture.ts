import type { SessionFitContract } from "../../domain/fit-contract/FitContract";
import type { SessionSnapshot } from "../../domain/session/SessionSnapshot";

export function testFitContract(): SessionFitContract {
  return {
    contractRev: 1,
    candidateProfileId: "candidate_test",
    profileSha256: `sha256:${"a".repeat(64)}`,
    checks: [{ slug: "work_format_fit", kind: "HARD", label: "Формат", criterion: "Подходит формат работы." }],
    params: {},
  };
}

export function testAiSessionSnapshot(sessionId: string, mode: Exclude<SessionSnapshot["mode"], "collect">, createdAt: string): SessionSnapshot {
  return {
    sessionSnapshotId: `snapshot_${sessionId}`,
    sessionId,
    mode,
    sessionPlan: {
      planId: `plan_${sessionId}`,
      name: "Test plan",
      launchKind: "planned_sources",
      sources: [],
      validationSummary: {},
      sourceStats: {},
      createdAt,
      updatedAt: createdAt,
    },
    candidateProfile: {
      candidateProfileId: "candidate_test",
      searchStrategy: "Strategy",
      marketOffer: "Offer",
      desiredPrice: "Price",
      stopFactors: "Stops",
      contacts: "Contacts",
      coverLetterStylePreferences: null,
      updatedAt: createdAt,
    },
    fitContract: testFitContract(),
    createdAt,
    sourceOfTruthEventSeq: 1,
    aiDataTransferConsentAccepted: true,
    finalSelectedSettingsPreviewAccepted: true,
  };
}
