import type { CandidateCrmConversationTriageCapsule } from "../domain/candidate-crm/projectCandidateCrm";
import { renderAuthorApprovedPrompt, type PromptRenderResult } from "./renderPrompt";
import type { GoogleFormsQuestion } from "../adapters/google-forms/googleFormsPage";
import type { CandidateCrmSituationPacketV1 } from "../domain/candidate-crm/CandidateCrmSituationPacket";

export function renderCandidateCrmConversationTriagePrompt(capsule: CandidateCrmConversationTriageCapsule): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("crm.conversation_triage.v1", { capsule_json: JSON.stringify(capsule) });
}

export type CandidateCrmQuestionnaireAutopilotCapsule = {
  taskId: string;
  formTitle: string | null;
  formInstructions: string[];
  questions: GoogleFormsQuestion[];
  candidateContext: Record<string, unknown>;
  candidateEvidence: Array<{ evidenceId: string; text: string }>;
  vacancyContext: Record<string, unknown> | null;
  companyContext: Record<string, unknown> | null;
  conversationContext: Array<Record<string, unknown>>;
  priorAutoApplyContext: Record<string, unknown> | null;
  userClarifications: Record<string, string>;
};

export function renderCandidateCrmQuestionnaireAutopilotPrompt(capsule: CandidateCrmQuestionnaireAutopilotCapsule): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("crm.questionnaire_autopilot.v1", { capsule_json: JSON.stringify(capsule) });
}

export function renderCandidateCrmReplyPrompt(capsule: Record<string, unknown>): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("crm.reply_draft.v1", { capsule_json: JSON.stringify(capsule) });
}

export function renderCandidateCrmDailyDigestPrompt(packet: CandidateCrmSituationPacketV1): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("crm.daily_digest.v1", {
    capsule_json: JSON.stringify(packet),
    response_schema_json: JSON.stringify({
      schemaVersion: 1,
      analysisKind: "crm_daily_digest",
      inputHash: packet.inputHash,
      headline: "Короткий заголовок",
      brief: ["От одной до четырёх строк"],
      priorityActionIds: ["Только actionId из входа, максимум пять"],
      risks: ["До пяти проверяемых рисков"],
      evidenceRefs: ["Только evidenceRefs из входа, максимум двадцать"],
    }),
  });
}

export function renderCandidateCrmCompanyResearchPrompt(packet: Record<string, unknown>): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt("crm.company_research.v1", {
    capsule_json: JSON.stringify(packet),
    response_schema_json: JSON.stringify({
      schemaVersion: 1,
      analysisKind: "candidate_crm_company_research",
      companyId: packet.companyId,
      inputHash: packet.inputHash,
      headline: "Один проверяемый вывод",
      summary: ["От двух до шести коротких пунктов"],
      strengths: ["До шести сильных сигналов"],
      risks: ["До шести рисков или неизвестностей"],
      interviewQuestions: ["До восьми вопросов кандидата работодателю"],
      sources: [{ title: "Название источника", url: "https://..." }],
    }),
  });
}
