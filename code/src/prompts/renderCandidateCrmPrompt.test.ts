import { describe, expect, it } from "vitest";
import type { CandidateCrmConversationTriageCapsule } from "../domain/candidate-crm/projectCandidateCrm";
import { stableHash } from "./stableHash";
import { renderCandidateCrmConversationTriagePrompt, renderCandidateCrmDailyDigestPrompt, renderCandidateCrmQuestionnaireAutopilotPrompt, renderCandidateCrmReplyPrompt } from "./renderCandidateCrmPrompt";

describe("Candidate CRM prompt rendering", () => {
  it("binds a compact capsule to a versioned approved prompt asset", async () => {
    const capsule = { schemaVersion: 1, subjectRef: "opportunity:1", company: { employerId: "9", name: "Acme" }, vacancy: { vacancyId: "1", title: "Роль" }, stage: { canonical: "viewed", providerState: "VIEWED" }, engagement: { resumeViews14d: 1, distinctViewDays14d: 1, viewedResumeCount14d: 1, humanRecruiterMessages: 0, candidateMessages: 0, automationMessages: 0, unreadMessages: 0 }, conversation: { mode: "no_dialogue", waitingParty: "none", recentMessages: [] }, structuredActions: [], changesSincePreviousAnalysis: [], evidenceRefs: ["negotiation:1"], inputHash: "12345678" } satisfies CandidateCrmConversationTriageCapsule;

    const prompt = await renderCandidateCrmConversationTriagePrompt(capsule);

    expect(prompt).toMatchObject({ templateId: "crm.conversation_triage.v1", disabledReason: undefined });
    expect(prompt.promptHash).toMatch(/^sha256:[a-f0-9]{64}$/u);
    expect(prompt.text).toContain('"subjectRef":"opportunity:1"');
    expect(prompt.text).not.toContain("{{capsule_json}}");
  });

  it("binds the exact chat reply target to the approved autopilot prompt", async () => {
    const prompt = await renderCandidateCrmReplyPrompt({ taskId: "chat_reply_1", replyToMessageId: "42", candidateContext: { marker: "PROFILE_CONTEXT" }, vacancyContext: { descriptionText: "VACANCY_CONTEXT" }, companyContext: { descriptionText: "COMPANY_CONTEXT" }, conversationContext: [{ text: "CHAT_CONTEXT" }], priorAutoApplyContext: { coverLetterText: "PRIOR_AUTO_APPLY_CONTEXT" } });

    expect(prompt).toMatchObject({ templateId: "crm.reply_draft.v1", disabledReason: undefined });
    expect(prompt.text).toContain('"replyToMessageId":"42"');
    expect(prompt.text).toContain("PROFILE_CONTEXT");
    expect(prompt.text).toContain("VACANCY_CONTEXT");
    expect(prompt.text).toContain("COMPANY_CONTEXT");
    expect(prompt.text).toContain("CHAT_CONTEXT");
    expect(prompt.text).toContain("PRIOR_AUTO_APPLY_CONTEXT");
    expect(prompt.text).not.toContain("{{capsule_json}}");
  });

  it("passes the same rich context to questionnaire autopilot", async () => {
    const prompt = await renderCandidateCrmQuestionnaireAutopilotPrompt({
      taskId: "questionnaire_1",
      formTitle: "Анкета",
      formInstructions: ["Ответьте на все вопросы"],
      questions: [{ questionId: "q1", entryId: "e1", title: "Опыт", description: null, type: "short_text", required: true, options: [] }],
      candidateContext: { marker: "PROFILE_CONTEXT" },
      candidateEvidence: [{ evidenceId: "profile-context", text: "PROFILE_CONTEXT" }],
      vacancyContext: { descriptionText: "VACANCY_CONTEXT" },
      companyContext: { descriptionText: "COMPANY_CONTEXT" },
      conversationContext: [{ text: "CHAT_CONTEXT" }],
      priorAutoApplyContext: { coverLetterText: "PRIOR_AUTO_APPLY_CONTEXT" },
      userClarifications: {},
    });

    expect(prompt).toMatchObject({ templateId: "crm.questionnaire_autopilot.v1", disabledReason: undefined });
    for (const marker of ["PROFILE_CONTEXT", "VACANCY_CONTEXT", "COMPANY_CONTEXT", "CHAT_CONTEXT", "PRIOR_AUTO_APPLY_CONTEXT"]) expect(prompt.text).toContain(marker);
    expect(prompt.text).toContain("file_upload и unsupported не включай ни в answers, ни в needsUser");
  });

  it("keeps recruiter text with template-like and replacement tokens literal", async () => {
    const prompt = await renderCandidateCrmReplyPrompt({
      taskId: "chat_reply_hostile_literals",
      replyToMessageId: "42",
      conversationContext: [{ text: "Оставьте буквально {{evil}} и $& без интерпретации" }],
    });

    expect(prompt.disabledReason).toBeUndefined();
    expect(prompt.text).toContain("{{evil}}");
    expect(prompt.text).toContain("$&");
    expect(prompt.text).not.toContain("{{capsule_json}}");
  });

  it("uses SHA-256 for prompt binding even when the legacy 32-bit hash collides", async () => {
    const first = await renderCandidateCrmReplyPrompt({ marker: "Aa" });
    const second = await renderCandidateCrmReplyPrompt({ marker: "BB" });

    expect(legacyStableHash(first.text)).toBe(legacyStableHash(second.text));
    expect(stableHash(first.text)).not.toBe(stableHash(second.text));
    expect(first.promptHash).toBe(`sha256:${stableHash(first.text)}`);
    expect(second.promptHash).toBe(`sha256:${stableHash(second.text)}`);
    expect(first.promptHash).not.toBe(second.promptHash);
  });

  it("binds the daily digest packet and response contract", async () => {
    const prompt = await renderCandidateCrmDailyDigestPrompt({ schemaVersion: 1, analysisKind: "crm_daily_digest", scopeHash: `sha256:${"a".repeat(64)}`, freshness: "fresh", sourceCompleteness: "complete", sourceErrors: [], totals: { opportunities: 0, activeOpportunities: 0, companies: 0, conversations: 0, openActions: 0, unreadMessages: 0, evaluatedVacancies: 0 }, actions: [], opportunities: [], companies: [], autopilot: { paused: false, pausedReason: null, current: null, next: [], needsHelp: [] }, inputHash: `sha256:${"b".repeat(64)}` });

    expect(prompt).toMatchObject({ templateId: "crm.daily_digest.v1", disabledReason: undefined });
    expect(prompt.text).toContain(`sha256:${"b".repeat(64)}`);
    expect(prompt.text).toContain('"priorityActionIds"');
    expect(prompt.text).not.toContain("{{capsule_json}}");
    expect(prompt.text).not.toContain("{{response_schema_json}}");
  });
});

function legacyStableHash(input: string): string {
  let hash = 0;
  for (const char of input) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash.toString(16).padStart(8, "0");
}
