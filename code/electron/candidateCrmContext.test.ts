import { describe, expect, it, vi } from "vitest";
import type { BrowserHost } from "./browserHost";
import { buildCandidateCrmAiContext } from "./candidateCrmContext";
import type { CandidateCrmEntityInput, CandidateCrmStore } from "./candidateCrmStore";
import { confirmedCandidateFactsFromEntities } from "./candidateCrmRuntimeIntegration";

describe("Candidate CRM rich AI context", () => {
  it("joins the candidate profile, full vacancy, company, and chat history", async () => {
    const observedAt = new Date().toISOString();
    const store = new MemoryStore([
      entity("hh-1", "profile", "hh-1:profile:me", { name: "Иван", experience: ["B2B sales"] }, observedAt),
      entity("hh-1", "resume", "hh-1:resume:r-1", { resumeHash: "r-1", title: "Sales manager" }, observedAt),
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", vacancyId: "v-1", negotiationTopicId: "n-1" }, observedAt),
      entity("hh-1", "negotiation", "hh-1:negotiation:n-1", { negotiationTopicId: "n-1", vacancyId: "v-1", employerId: "e-1", vacancyTitle: "Key account manager", employerName: "Acme" }, observedAt),
      entity("hh-1", "vacancy_detail", "hh-1:vacancy_detail:v-1", { vacancyId: "v-1", descriptionText: "VACANCY_FULL_TEXT", keySkills: ["Sales"] }, observedAt),
      entity("hh-1", "employer_detail", "hh-1:employer_detail:e-1", { employerId: "e-1", name: "Acme", descriptionText: "COMPANY_FULL_TEXT" }, observedAt),
      entity("hh-1", "message", "hh-1:message:chat-1:m-1", { chatId: "chat-1", messageId: "m-1", actorKind: "recruiter", createdAt: observedAt, text: "CHAT_HISTORY_TEXT" }, observedAt),
      entity("global", "candidate_memory", "global:candidate_memory:salary", candidateMemory("Salary", "200000", observedAt), observedAt),
    ]);
    const browser = {
      readSavedCandidateProfile: vi.fn(async () => ({ candidateProfileId: "saved", marketOffer: "CANDIDATE_PROFILE_TEXT" })),
      runBridge: vi.fn(),
    } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-1", controlEpoch: 3 });

    expect(JSON.stringify(context.candidate)).toContain("CANDIDATE_PROFILE_TEXT");
    expect(JSON.stringify(context.candidate)).toContain("B2B sales");
    expect(JSON.stringify(context.candidate)).toContain("200000");
    expect(JSON.stringify(context.candidateEvidence)).toContain("CANDIDATE_PROFILE_TEXT");
    expect(JSON.stringify(context.candidateEvidence)).toContain("B2B sales");
    expect(JSON.stringify(context.candidateEvidence)).toContain("200000");
    expect(context.candidateEvidence.every((item) => item.evidenceId && item.text)).toBe(true);
    expect(context.vacancy).toMatchObject({ vacancyId: "v-1", descriptionText: "VACANCY_FULL_TEXT" });
    expect(context.company).toMatchObject({ employerId: "e-1", descriptionText: "COMPANY_FULL_TEXT" });
    expect(context.messages).toEqual([expect.objectContaining({ messageId: "m-1", text: "CHAT_HISTORY_TEXT" })]);
    expect(browser.runBridge).not.toHaveBeenCalled();
    expect(store.readCount).toBe(1);
  });

  it("refreshes vacancy and company serially through the single HH execution lane", async () => {
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", vacancyId: "v-1", negotiationTopicId: "n-1" }, NOW),
      entity("hh-1", "negotiation", "hh-1:negotiation:n-1", { negotiationTopicId: "n-1", vacancyId: "v-1", employerId: "e-1" }, NOW),
    ]);
    let active = 0;
    let maxActive = 0;
    const runBridge = vi.fn(async (_kind: string, _url: string | null, envelope: { payload: { commandId: string } }) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active -= 1;
      const observation = envelope.payload.commandId === "hh.scrape_vacancy"
        ? { vacancy: { vacancyId: "v-1", descriptionText: "VACANCY_REFRESHED" } }
        : { surface: "employer", employerId: "e-1", name: "Acme", descriptionText: "COMPANY_REFRESHED", detailsText: "", siteUrl: null };
      return { status: "succeeded", frameMetadata: { tabId: 101 }, adapterCommandResult: { kind: "success", observation } };
    });
    const browser = { readSavedCandidateProfile: vi.fn(async () => null), runBridge, runVisibleBridge: runBridge } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-1", controlEpoch: 3 });

    expect(runBridge).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(1);
    expect(context.vacancy).toMatchObject({ descriptionText: "VACANCY_REFRESHED" });
    expect(context.company).toMatchObject({ descriptionText: "COMPANY_REFRESHED" });
  });

  it("does not continue to employer context after Pause cancels the vacancy read", async () => {
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", vacancyId: "v-1", negotiationTopicId: "n-1" }, NOW),
      entity("hh-1", "negotiation", "hh-1:negotiation:n-1", { negotiationTopicId: "n-1", vacancyId: "v-1", employerId: "e-1" }, NOW),
    ]);
    const runBridge = vi.fn(async () => { throw new Error("page_agent_pause_session"); });
    const browser = { readSavedCandidateProfile: vi.fn(async () => null), runVisibleBridge: runBridge } as unknown as BrowserHost;

    await expect(buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, {
      accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-1", controlEpoch: 3,
    })).rejects.toThrow("page_agent_pause_session");
    expect(runBridge).toHaveBeenCalledTimes(1);
  });

  it("falls back to archived auto-apply facts when a closed vacancy can no longer be scraped", async () => {
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", vacancyId: "v-closed", negotiationTopicId: "n-closed" }, NOW),
      entity("hh-1", "negotiation", "hh-1:negotiation:n-closed", { negotiationTopicId: "n-closed", vacancyId: "v-closed", employerId: "e-closed", employerName: "Archived Co" }, NOW),
      entity("hh-1", "vacancy_evaluation", "hh-1:vacancy_evaluation:v-closed", { vacancyId: "v-closed", route: "ROUTE_GOOD", terminalKind: "sent_confirmed", selectedResumeId: "resume-1", coverLetterText: "ARCHIVED_LETTER", fitCapsule: { match: "B2B" }, vacancySnapshot: { vacancyId: "v-closed", employerId: "e-closed", title: "Archived role", descriptionText: "ARCHIVED_VACANCY_TEXT" } }, NOW),
      entity("hh-1", "employer_detail", "hh-1:employer_detail:e-closed", { employerId: "e-closed", name: "Archived Co", descriptionText: "ARCHIVED_COMPANY_TEXT" }, new Date().toISOString()),
    ]);
    const runVisibleBridge = vi.fn(async () => ({ status: "failed" }));
    const browser = { readSavedCandidateProfile: vi.fn(async () => null), runVisibleBridge } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-closed", controlEpoch: 1 });

    expect(context.vacancy).toMatchObject({ vacancyId: "v-closed", descriptionText: "ARCHIVED_VACANCY_TEXT" });
    expect(context.priorAutoApply).toMatchObject({ route: "ROUTE_GOOD", selectedResumeId: "resume-1", coverLetterText: "ARCHIVED_LETTER", fitCapsule: { match: "B2B" } });
    expect(context.company).toMatchObject({ descriptionText: "ARCHIVED_COMPANY_TEXT" });
    expect(runVisibleBridge).toHaveBeenCalledTimes(1);
  });

  it("uses the freshest configured candidate profile instead of an older active-session copy", async () => {
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1" }, NOW),
    ]);
    const browser = { readSavedCandidateProfile: vi.fn(async () => ({ candidateProfileId: "saved", marketOffer: "NEW_PROFILE", updatedAt: "2026-07-13T12:00:00.000Z" })) } as unknown as BrowserHost;
    const runtimeStore = {
      readActiveSessionId: vi.fn(async () => "session-old"),
      readSession: vi.fn(async () => ({ sessionSnapshot: { candidateProfile: { candidateProfileId: "runtime", marketOffer: "OLD_PROFILE", updatedAt: "2026-07-12T12:00:00.000Z" } } })),
    };

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-1", controlEpoch: 0 }, runtimeStore as never);

    expect(context.candidate.configuredProfile).toMatchObject({ candidateProfileId: "saved", marketOffer: "NEW_PROFILE" });
  });

  it("includes user-approved candidate data in AI context without heuristic filtering", async () => {
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1" }, NOW),
      entity("hh-1", "message", "hh-1:message:chat-1:m-1", { chatId: "chat-1", messageId: "m-1", actorKind: "candidate", createdAt: NOW, text: "Мой диагноз: SENSITIVE_CHAT_MARKER" }, NOW),
      entity("global", "candidate_memory", "global:candidate_memory:health", candidateMemory("Состояние здоровья", "SENSITIVE_MEMORY_MARKER", NOW), NOW),
    ]);
    const browser = { readSavedCandidateProfile: vi.fn(async () => ({ candidateProfileId: "saved", marketOffer: "SAFE_PROFILE_MARKER", stopFactors: "Религиозные соображения: SENSITIVE_PROFILE_MARKER" })) } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-sensitive", controlEpoch: 0 });
    const serialized = JSON.stringify(context);

    expect(serialized).toContain("SAFE_PROFILE_MARKER");
    expect(serialized).toContain("SENSITIVE_CHAT_MARKER");
    expect(serialized).toContain("SENSITIVE_MEMORY_MARKER");
    expect(serialized).toContain("SENSITIVE_PROFILE_MARKER");
  });

  it("pseudonymizes participants and removes resource identifiers from AI history", async () => {
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", vacancyId: "v-1", participants: [{ name: "PRIVATE_PARTICIPANT" }] }, NOW),
      entity("hh-1", "message", "hh-1:message:chat-1:m-1", {
        chatId: "chat-1",
        messageId: "m-1",
        actorKind: "recruiter",
        actorName: "PRIVATE_RECRUITER_NAME",
        createdAt: NOW,
        text: "Здравствуйте",
        resourceIds: { FILE: ["PRIVATE_RESOURCE_ID"] },
        structuredResources: [{ kind: "ACTION", resourceId: "PRIVATE_ACTION_ID", attributes: { url: "https://private.example/secret" } }],
      }, NOW),
    ]);
    const browser = { readSavedCandidateProfile: vi.fn(async () => null) } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-private", controlEpoch: 0 });
    const serialized = JSON.stringify(context);

    expect(context.messages).toEqual([expect.objectContaining({ actorName: "Рекрутер", resourceKinds: ["file", "action"] })]);
    expect(serialized).not.toContain("PRIVATE_RECRUITER_NAME");
    expect(serialized).not.toContain("PRIVATE_PARTICIPANT");
    expect(serialized).not.toContain("PRIVATE_RESOURCE_ID");
    expect(serialized).not.toContain("PRIVATE_ACTION_ID");
    expect(serialized).not.toContain("private.example");
  });

  it("pins the task source message before filling the bounded recent-message budget", async () => {
    const messages = Array.from({ length: 65 }, (_, index) => {
      const number = index + 1;
      return entity("hh-1", "message", `hh-1:message:chat-1:m-${number}`, { chatId: "chat-1", messageId: `m-${number}`, actorKind: "recruiter", createdAt: new Date(Date.parse(NOW) + number * 1_000).toISOString(), text: `MESSAGE_${number}` }, NOW);
    });
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1" }, NOW),
      ...messages,
    ]);
    const browser = { readSavedCandidateProfile: vi.fn(async () => null) } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, {
      accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-1", controlEpoch: 0, sourceMessageId: "m-1", evidenceRefs: ["hh-1:message:chat-1:m-2"],
    });

    expect(context.messages).toHaveLength(60);
    expect(context.messages.map((message) => message.messageId)).toEqual(expect.arrayContaining(["m-1", "m-2", "m-65"]));
  });

  it("packs oversized context by bytes without dropping candidate facts or pinned messages", async () => {
    const observedAt = new Date().toISOString();
    const messages = Array.from({ length: 65 }, (_, index) => entity("hh-1", "message", `hh-1:message:chat-1:m-${index + 1}`, {
      chatId: "chat-1",
      messageId: `m-${index + 1}`,
      actorKind: "recruiter",
      createdAt: new Date(Date.parse(observedAt) + index * 1_000).toISOString(),
      text: `${index === 0 ? "PINNED_SOURCE " : ""}${"м".repeat(8_000)}`,
    }, observedAt));
    const store = new MemoryStore([
      entity("hh-1", "conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", vacancyId: "v-1", negotiationTopicId: "n-1" }, observedAt),
      entity("hh-1", "negotiation", "hh-1:negotiation:n-1", { negotiationTopicId: "n-1", vacancyId: "v-1", employerId: "e-1" }, observedAt),
      entity("hh-1", "vacancy_detail", "hh-1:vacancy_detail:v-1", { vacancyId: "v-1", descriptionText: `VACANCY_MARKER ${"v".repeat(150_000)}` }, observedAt),
      entity("hh-1", "employer_detail", "hh-1:employer_detail:e-1", { employerId: "e-1", descriptionText: `COMPANY_MARKER ${"c".repeat(100_000)}` }, observedAt),
      entity("global", "candidate_memory", "global:candidate_memory:must-stay", candidateMemory("Important", "MEMORY_MUST_STAY", observedAt), observedAt),
      ...messages,
    ]);
    const browser = { readSavedCandidateProfile: vi.fn(async () => ({ candidateProfileId: "saved", marketOffer: `PROFILE_MUST_STAY ${"p".repeat(150_000)}`, updatedAt: observedAt })) } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, {
      accountSpaceId: "hh-1", chatId: "chat-1", taskId: "task-large", controlEpoch: 0, sourceMessageId: "m-1",
    });
    const serialized = JSON.stringify(context);

    expect(Buffer.byteLength(serialized, "utf8")).toBeLessThanOrEqual(256 * 1024);
    expect(serialized).toContain("PROFILE_MUST_STAY");
    expect(serialized).toContain("MEMORY_MUST_STAY");
    expect(context.messages.map((message) => message.messageId)).toEqual(expect.arrayContaining(["m-1", "m-65"]));
    expect(context.messages.find((message) => message.messageId === "m-1")?.text).toContain("PINNED_SOURCE");
  });

  it("uses the same newest 100 Candidate Knowledge facts as auto-apply", async () => {
    const memories = Array.from({ length: 101 }, (_, index) => entity("global", "candidate_memory", `global:candidate_memory:${index.toString().padStart(3, "0")}`,
      candidateMemory(`Question ${index}`, `Answer ${index}`, new Date(Date.parse(NOW) + (100 - index) * 1_000).toISOString()), NOW)).reverse();
    const store = new MemoryStore(memories);
    const browser = { readSavedCandidateProfile: vi.fn(async () => null) } as unknown as BrowserHost;

    const context = await buildCandidateCrmAiContext(browser, store as unknown as CandidateCrmStore, { accountSpaceId: "hh-1", chatId: "missing-chat", taskId: "task-knowledge", controlEpoch: 0 });

    expect((context.candidate as { confirmedQuestionnaireAnswers: unknown[] }).confirmedQuestionnaireAnswers).toEqual(confirmedCandidateFactsFromEntities(memories));
  });
});

class MemoryStore {
  readCount = 0;
  constructor(readonly entities: CandidateCrmEntityInput[]) {}
  async readEntities(entityType?: CandidateCrmEntityInput["entityType"], accountSpaceIds?: ReadonlySet<string>) {
    this.readCount += 1;
    return this.entities.filter((item) => (!entityType || item.entityType === entityType) && (!accountSpaceIds || item.accountSpaceId === "global" || accountSpaceIds.has(item.accountSpaceId)));
  }
  async upsertEntities(items: CandidateCrmEntityInput[]) {
    for (const item of items) {
      const index = this.entities.findIndex((candidate) => candidate.entityKey === item.entityKey);
      if (index >= 0) this.entities[index] = item;
      else this.entities.push(item);
    }
  }
}

function candidateMemory(questionTitle: string, answer: string, updatedAt: string): Record<string, unknown> {
  return { schemaVersion: 2, scope: "candidate_owner", questionTitle, answer, authoredBy: "candidate", stability: "stable", confirmedAt: updatedAt, updatedAt };
}

const NOW = "2026-07-13T12:00:00.000Z";

function entity(accountSpaceId: string, entityType: CandidateCrmEntityInput["entityType"], entityKey: string, payload: Record<string, unknown>, observedAt: string): CandidateCrmEntityInput {
  return { accountSpaceId, entityType, entityKey, payload, observedAt };
}
