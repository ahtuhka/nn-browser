import type { HhDiagnosticCode } from "../contracts/HhDiagnosticCode";
import type { HhSearchPreviewActionState, HhSearchPreviewQueueAdmission, HhSearchPreviewRecord } from "../search/HhSearchPreviewRecord";

export type HhQueueCandidate = {
  sourceId: string;
  sourceAttributionKey: string;
  vacancyId: string;
  canonicalUrl: string;
  title: string | null;
  company: string | null;
  employerId?: string | null;
  employerUrl?: string | null;
  address?: string | null;
  responsibilitySnippet?: string | null;
  requirementSnippet?: string | null;
  sourcePageUrl?: string | null;
  actionState: HhSearchPreviewActionState;
  queueAdmission: HhSearchPreviewQueueAdmission;
  diagnostics: HhDiagnosticCode[];
};

export function hhQueueCandidateFromSearchPreview(record: HhSearchPreviewRecord): HhQueueCandidate {
  return {
    sourceId: record.sourceId,
    sourceAttributionKey: record.sourceAttributionKey,
    vacancyId: record.vacancyId,
    canonicalUrl: record.canonicalUrl,
    title: record.title,
    company: record.company,
    employerId: record.employerId,
    employerUrl: record.employerUrl,
    address: record.address,
    responsibilitySnippet: record.responsibilitySnippet,
    requirementSnippet: record.requirementSnippet,
    sourcePageUrl: record.sourcePageUrl,
    actionState: record.actionState,
    queueAdmission: record.queueAdmission,
    diagnostics: record.diagnostics,
  };
}
