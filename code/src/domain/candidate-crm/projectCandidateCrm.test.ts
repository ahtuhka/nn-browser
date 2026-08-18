import { describe, expect, it } from "vitest";
import type { CandidateCrmRequiredAction } from "./CandidateCrmSnapshot";
import { candidateCrmRecruiterPromiseDeadline, projectCandidateCrm, sortCandidateCrmActions, type CandidateCrmSourceEntity } from "./projectCandidateCrm";

const NOW = "2026-07-13T12:00:00.000Z";

describe("Candidate CRM projections", () => {
  it("projects the stored HH profile and current resume cards without mounting temporal metric history", () => {
    const snapshot = projectCandidateCrm([
      entity("profile", "hh-1:profile:current", {
        name: "Кандидат", avatarUrl: "https://hhcdn.ru/avatar.jpg", canChangeAvatar: true,
        jobSearchStatus: "Активно ищу", responseActivityText: "Серия 17", responseStreakCount: 17,
        residenceText: "Москва", searchAreaText: "Москва и удалённо",
        contacts: [{ kind: "email", value: "candidate@example.test", href: "mailto:candidate@example.test" }],
        experience: ["Acme · Head of Sales"], education: ["МГУ"], languages: ["English C1"],
        vehicle: ["B"], skillsMethods: ["Leadership"],
        artifacts: [{ artifactId: "9", artifactType: "PORTFOLIO", previewUrl: "https://hhcdn.ru/artifact.jpg", createdAt: NOW }],
      }),
      entity("resume", "hh-1:resume:hash-1", {
        resumeHash: "hash-1", numericId: "5", title: "Head of Sales", url: "https://hh.ru/resume/hash-1",
        historyUrl: "https://hh.ru/applicant/resumeview/history?resumeHash=hash-1", employmentTypes: ["Полная занятость"],
        desiredSalaryAmount: 250000, desiredSalaryCurrency: "RUB", desiredAreaText: "Москва",
        upkeepText: "Поднять завтра", recommendationText: "Добавьте достижения", recommendationKind: "editResume",
        suitableVacancyCount: 44, hasRecommendations: true, actionsAvailable: ["resume-button-edit-resume"],
        metrics: [{ metricWindow: "week", impressions: 1200, views: 86, invitationsPrimary: 5, invitationsSecondary: 2, suitableVacancies: 44, rawDisplay: "За неделю" }],
      }),
    ], NOW, NOW);

    expect(snapshot.candidate).toMatchObject({
      profiles: [{ accountSpaceId: "hh-1", name: "Кандидат", responseStreakCount: 17, vehicle: ["B"], artifacts: [{ artifactId: "9" }] }],
      resumes: [{ resumeHash: "hash-1", desiredSalaryAmount: 250000, manualRenewalText: "Поднять завтра", metrics: [{ metricWindow: "week", impressions: 1200, invitationsPrimary: 5, invitationsSecondary: 2 }] }],
    });
  });

  it("joins the numeric resume id exposed by passive chat resources to the HH resume hash", () => {
    const snapshot = projectCandidateCrm([
      entity("resume", "hh-1:resume:hash-1", {
        resumeHash: "hash-1", numericId: null, title: "Head of Sales", url: "https://hh.ru/resume/hash-1",
        historyUrl: null, detailParts: [], employmentTypes: [], desiredSalaryAmount: null, desiredSalaryCurrency: null,
        desiredAreaText: null, upkeepText: null, recommendationText: null, recommendationKind: null,
        suitableVacancyCount: null, hasRecommendations: false, actionsAvailable: [], metrics: [],
      }),
      entity("conversation", "hh-1:conversation:chat-1", { chatId: "chat-1", resumeHashById: { "507": "hash-1" } }),
    ], NOW, NOW);

    expect(snapshot.candidate?.resumes).toMatchObject([{
      resumeHash: "hash-1",
      numericId: "507",
      evidenceRefs: expect.arrayContaining(["hh-1:resume:hash-1", "hh-1:conversation:chat-1"]),
    }]);
  });

  it("does not project a resume tombstoned by an authoritative empty my-resumes refresh", () => {
    const snapshot = projectCandidateCrm([entity("resume", "hh-1:resume:removed", {
      resumeHash: "removed", title: "Удалённое резюме", url: "https://hh.ru/resume/removed", activeOnProvider: false,
    })], NOW, NOW);

    expect(snapshot.candidate?.resumes).toEqual([]);
  });

  it("does not expose a clickable conversation until its detail entity exists", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:historic", {
        negotiationTopicId: "historic",
        vacancyId: "historic-vacancy",
        chatId: "historic-chat",
        employerName: "Старая компания",
        providerState: "VIEWED",
      }),
      entity("chat_summary", "hh-1:chat_summary:historic-chat", {
        chatId: "historic-chat",
        title: "Старый диалог",
        unreadCount: 0,
      }),
    ], NOW, NOW);

    expect(snapshot.opportunities).toHaveLength(1);
    expect(snapshot.opportunities[0]?.chatId).toBe("historic-chat");
    expect(snapshot.conversations).toEqual([]);
  });

  it("merges the latest durable resume-history totals into the current resume projection", () => {
    const snapshot = projectCandidateCrm([
      entity("resume", "hh-1:resume:hash-1", { resumeHash: "hash-1", title: "Резюме", url: "https://hh.ru/resume/hash-1", metrics: [] }),
      entity("resume_metric_snapshot", "hh-1:resume_metric_snapshot:hash-1:history:2026-07-13", {
        resumeHash: "hash-1", capturedAt: NOW,
        metrics: [{ metricWindow: "new", views: 3 }, { metricWindow: "all_time", views: 90 }],
      }),
    ], NOW, NOW);

    expect(snapshot.candidate?.resumes[0]).toMatchObject({
      metrics: expect.arrayContaining([
        expect.objectContaining({ metricWindow: "new", views: 3 }),
        expect.objectContaining({ metricWindow: "all_time", views: 90 }),
      ]),
      evidenceRefs: expect.arrayContaining(["hh-1:resume_metric_snapshot:hash-1:history:2026-07-13"]),
    });
  });

  it("merges resume metrics chronologically per evidenced field", () => {
    const snapshot = projectCandidateCrm([
      entity("resume", "hh-1:resume:hash-1", { resumeHash: "hash-1", title: "Резюме", url: "https://hh.ru/resume/hash-1", metrics: [] }),
      entity("resume_metric_snapshot", "hh-1:resume_metric_snapshot:sparse", {
        resumeHash: "hash-1", capturedAt: "2026-07-13T11:00:00.000Z",
        metric: {
          fieldPresence: { impressions: false, views: true, invitationsPrimary: false, invitationsSecondary: false, suitableVacancies: false, rawDisplay: true },
          metricWindow: "week", impressions: null, views: 0, invitationsPrimary: null, invitationsSecondary: null, suitableVacancies: null, rawDisplay: "Мои резюме",
        },
      }),
      entity("resume_metric_snapshot", "hh-1:resume_metric_snapshot:rich", {
        resumeHash: "hash-1", capturedAt: "2026-07-13T10:00:00.000Z",
        metric: {
          fieldPresence: { impressions: true, views: true, invitationsPrimary: true, invitationsSecondary: true, suitableVacancies: true, rawDisplay: true },
          metricWindow: "week", impressions: 100, views: 20, invitationsPrimary: 3, invitationsSecondary: 1, suitableVacancies: 40, rawDisplay: "Профиль",
        },
      }),
      entity("resume_metric_snapshot", "hh-1:resume_metric_snapshot:legacy", {
        resumeHash: "hash-1", capturedAt: "2026-07-13T11:30:00.000Z",
        metric: { metricWindow: "week", suitableVacancies: 0 },
      }),
    ], NOW, NOW);

    expect(snapshot.candidate?.resumes[0]).toMatchObject({
      metrics: [{ metricWindow: "week", impressions: 100, views: 0, invitationsPrimary: 3, invitationsSecondary: 1, suitableVacancies: 0, rawDisplay: "Мои резюме" }],
      evidenceRefs: expect.arrayContaining([
        "hh-1:resume_metric_snapshot:sparse",
        "hh-1:resume_metric_snapshot:rich",
        "hh-1:resume_metric_snapshot:legacy",
      ]),
    });
  });

  it("rejects impossible or unbounded recruiter promise dates without throwing", () => {
    const createdAt = "2026-02-01T10:00:00.000Z";

    expect(candidateCrmRecruiterPromiseDeadline("within 2 weeks", createdAt)).toBe("2026-02-15T10:00:00.000Z");
    expect(candidateCrmRecruiterPromiseDeadline("до 29 февраля 2028", createdAt)).toBe("2028-02-29T23:59:59.999Z");
    expect(candidateCrmRecruiterPromiseDeadline("до 29 февраля 2026", createdAt)).toBeNull();
    expect(candidateCrmRecruiterPromiseDeadline("до 31 февраля 2026", createdAt)).toBeNull();
    expect(candidateCrmRecruiterPromiseDeadline("within 731 days", createdAt)).toBeNull();
    expect(() => candidateCrmRecruiterPromiseDeadline("within 999999999999999999999999999 days", createdAt)).not.toThrow();
    expect(candidateCrmRecruiterPromiseDeadline("within 999999999999999999999999999 days", createdAt)).toBeNull();
  });

  it("keeps stage, conversation, waiting party, action, and company interest as independent explainable projections", () => {
    const snapshot = projectCandidateCrm(sourceEntities(), NOW, NOW);

    expect(snapshot.opportunities).toHaveLength(2);
    expect(snapshot.opportunities[0]).toMatchObject({
      opportunityId: "hh-1:opportunity:vacancy-100",
      hiringStage: "human_contact",
      conversationMode: "bot_to_human_handoff",
      waitingParty: "candidate",
      requiredAction: { kind: "reply_to_human", status: "open" },
      companyInterest: "live_interest",
      engagement: { resumeViews14d: 0, distinctViewDays14d: 0, humanRecruiterMessages: 1, automationMessages: 1 },
    });
    expect(snapshot.opportunities[1]).toMatchObject({
      hiringStage: "rejected",
      companyInterest: "no_signal",
    });
    expect(snapshot.companies[0]).toMatchObject({
      employerId: "9",
      companyInterest: "live_interest",
      opportunityCount: 2,
      activeOpportunityCount: 1,
      resumeViews14d: 3,
      distinctViewDays14d: 2,
    });
    expect(snapshot.actions).toMatchObject([{ kind: "reply_to_human", opportunityId: "hh-1:opportunity:vacancy-100" }]);
    expect(snapshot.conversations[0]?.latestMessage).toEqual({ actor: "recruiter", text: "Когда удобно созвониться?", at: NOW, evidenceRef: "hh-1:message:42:3" });
  });

  it("gives the candidate the turn after employer automation and respects chat and opportunity opt-outs", () => {
    const base = [
      entity("negotiation", "hh-1:negotiation:topic-20", { negotiationTopicId: "topic-20", vacancyId: "200", employerId: "20", employerName: "Bot Co", chatId: "77", providerState: "VIEWED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:77", { chatId: "77", vacancyId: "200", negotiationTopicId: "topic-20" }),
      entity("message", "hh-1:message:77:1", { chatId: "77", messageId: "1", createdAt: NOW, actorKind: "automation", text: "Ответьте на вопрос" }),
    ];

    const enabled = projectCandidateCrm(base, NOW, NOW);
    expect(enabled.opportunities[0]).toMatchObject({ waitingParty: "candidate", requiredAction: { kind: "reply_to_bot" } });
    expect(enabled.conversations[0]?.autopilotEnabled).toBe(true);

    const disabled = projectCandidateCrm([...base, entity("conversation_autopilot", "hh-1:conversation_autopilot:77", { chatId: "77", enabled: false, updatedAt: NOW })], NOW, NOW);
    expect(disabled.conversations[0]?.autopilotEnabled).toBe(false);

    const opportunityId = "hh-1:opportunity:vacancy-200";
    const opportunityDisabled = projectCandidateCrm([...base, entity("opportunity_autopilot", `${opportunityId}:autopilot`, { opportunityId, enabled: false, revision: 1, updatedAt: NOW })], NOW, NOW);
    expect(opportunityDisabled.opportunities[0]).toMatchObject({ opportunityId, autopilotEnabled: false });
    expect(opportunityDisabled.conversations[0]?.autopilotEnabled).toBe(false);
  });

  it("does not invent a reply action when the recruiter promises to contact suitable candidates", () => {
    const base = [
      entity("negotiation", "hh-1:negotiation:passive", { negotiationTopicId: "passive", vacancyId: "passive-vacancy", employerName: "Quiet Co", chatId: "passive-chat", providerState: "VIEWED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:passive", { chatId: "passive-chat", vacancyId: "passive-vacancy", negotiationTopicId: "passive" }),
      entity("message", "hh-1:message:passive:1", { chatId: "passive-chat", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Рассмотрим ваше резюме. Если навыки и опыт подойдут, мы свяжемся с вами." }),
    ];

    const snapshot = projectCandidateCrm(base, NOW, NOW);

    expect(snapshot.opportunities[0]).toMatchObject({ waitingParty: "company", requiredAction: { kind: "none", status: "none" } });
    expect(snapshot.actions).toHaveLength(0);
  });

  it("does not let retained messages from inactive or missing chats create actions", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:inactive", { negotiationTopicId: "inactive", vacancyId: "inactive-vacancy", chatId: "inactive-chat", providerState: "VIEWED", activityAt: NOW }),
      entity("chat_summary", "hh-1:chat_summary:inactive", { chatId: "inactive-chat", activeOnProvider: false }),
      entity("conversation", "hh-1:conversation:inactive", { chatId: "inactive-chat", activeOnProvider: false }),
      entity("message", "hh-1:message:inactive:1", { chatId: "inactive-chat", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Когда сможете созвониться?" }),
      entity("negotiation", "hh-1:negotiation:missing", { negotiationTopicId: "missing", vacancyId: "missing-vacancy", chatId: "missing-chat", providerState: "VIEWED", activityAt: NOW }),
      entity("message", "hh-1:message:missing:1", { chatId: "missing-chat", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Ответьте на вопрос" }),
    ], NOW, NOW);

    expect(snapshot.opportunities).toMatchObject([
      { waitingParty: "none", requiredAction: { kind: "none" } },
      { waitingParty: "none", requiredAction: { kind: "none" } },
    ]);
    expect(snapshot.actions).toEqual([]);
  });

  it("treats an exact recruiter closure as terminal even before HH updates its structured state", () => {
    const base = [
      entity("negotiation", "hh-1:negotiation:closed-chat", { negotiationTopicId: "closed-chat", vacancyId: "closed-vacancy", employerName: "Closed Co", chatId: "closed-chat", providerState: "VIEWED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:closed-chat", { chatId: "closed-chat", vacancyId: "closed-vacancy", negotiationTopicId: "closed-chat" }),
      entity("message", "hh-1:message:closed-chat:1", { chatId: "closed-chat", messageId: "1", createdAt: "2026-07-13T11:59:00.000Z", actorKind: "recruiter", text: "К сожалению, мы не готовы продолжать общение." }),
      entity("message", "hh-1:message:closed-chat:2", { chatId: "closed-chat", messageId: "2", createdAt: NOW, actorKind: "recruiter", text: "Благодарим за интерес." }),
    ];

    const closed = projectCandidateCrm(base, NOW, NOW);
    expect(closed.opportunities[0]).toMatchObject({ hiringStage: "rejected", isTerminal: true, waitingParty: "none", requiredAction: { kind: "none" } });
    expect(closed.actions).toHaveLength(0);

    const reopened = projectCandidateCrm([...base, entity("message", "hh-1:message:closed-chat:3", { chatId: "closed-chat", messageId: "3", createdAt: "2026-07-13T12:01:00.000Z", actorKind: "recruiter", text: "Вакансия снова открыта. Подскажите, есть ли у вас опыт работы с SAP?" })], NOW, NOW);
    expect(reopened.opportunities[0]).toMatchObject({ hiringStage: "human_contact", isTerminal: false, waitingParty: "candidate" });
  });

  it("suggests one human-reviewed follow-up only after a substantive unanswered recruiter exchange", () => {
    const base = [
      entity("negotiation", "hh-1:negotiation:follow-up", { negotiationTopicId: "follow-up", vacancyId: "follow-up-vacancy", employerName: "Follow Up Co", chatId: "follow-up-chat", providerState: "VIEWED", activityAt: "2026-07-08T10:00:00.000Z" }),
      entity("conversation", "hh-1:conversation:follow-up", { chatId: "follow-up-chat", vacancyId: "follow-up-vacancy", negotiationTopicId: "follow-up" }),
      entity("message", "hh-1:message:follow-up:1", { chatId: "follow-up-chat", messageId: "1", createdAt: "2026-07-08T09:00:00.000Z", actorKind: "recruiter", text: "Расскажите подробнее о последнем проекте" }),
      entity("message", "hh-1:message:follow-up:2", { chatId: "follow-up-chat", messageId: "2", createdAt: "2026-07-08T10:00:00.000Z", actorKind: "candidate", text: "Я отвечал за запуск и сопровождение продукта." }),
    ];

    const beforeDue = projectCandidateCrm(base, "2026-07-10T10:00:00.000Z", "2026-07-10T10:00:00.000Z");
    expect(beforeDue.opportunities[0]).toMatchObject({ waitingParty: "company", requiredAction: { kind: "none" } });

    const due = projectCandidateCrm(base, NOW, NOW);
    expect(due.opportunities[0]).toMatchObject({ waitingParty: "company", requiredAction: { kind: "follow_up", status: "open" } });
    expect(due.actions[0]).toMatchObject({ kind: "follow_up", deadline: "2026-07-13T10:00:00.000Z" });

    const alreadyFollowedUp = projectCandidateCrm([...base, entity("message", "hh-1:message:follow-up:3", { chatId: "follow-up-chat", messageId: "3", createdAt: "2026-07-13T11:00:00.000Z", actorKind: "candidate", text: "Хотел уточнить, удалось ли посмотреть мой ответ?" })], NOW, "2026-07-17T12:00:00.000Z");
    expect(alreadyFollowedUp.opportunities[0]?.requiredAction.kind).toBe("none");
  });

  it("never suggests follow-up after a courtesy acknowledgement, a do-not-follow promise, or a bot turn", () => {
    const opportunity = (chatId: string, recruiterActor: "recruiter" | "automation", recruiterText: string, candidateText: string) => [
      entity("negotiation", `hh-1:negotiation:${chatId}`, { negotiationTopicId: chatId, vacancyId: chatId, employerName: "Quiet Co", chatId, providerState: "VIEWED", activityAt: "2026-07-08T10:00:00.000Z" }),
      entity("conversation", `hh-1:conversation:${chatId}`, { chatId, vacancyId: chatId, negotiationTopicId: chatId }),
      entity("message", `hh-1:message:${chatId}:1`, { chatId, messageId: "1", createdAt: "2026-07-08T09:00:00.000Z", actorKind: recruiterActor, text: recruiterText }),
      entity("message", `hh-1:message:${chatId}:2`, { chatId, messageId: "2", createdAt: "2026-07-08T10:00:00.000Z", actorKind: "candidate", text: candidateText }),
    ];
    const snapshot = projectCandidateCrm([
      ...opportunity("thanks", "recruiter", "Мы получили резюме", "Спасибо!"),
      ...opportunity("thanks-long", "recruiter", "Мы получили ваш ответ", "Спасибо большое за ответ!"),
      ...opportunity("candidate-closed", "recruiter", "Можем продолжить общение", "Вакансия мне больше не подходит"),
      ...opportunity("promise", "recruiter", "Если заинтересуемся, свяжемся сами", "Хорошо, буду ждать."),
      ...opportunity("relative-promise", "recruiter", "Ожидайте обратной связи в течение двух недель", "Хорошо, буду ждать."),
      ...opportunity("dated-promise", "recruiter", "Вернёмся с решением до 20 июля", "Хорошо, буду ждать."),
      ...opportunity("no-duplicates", "recruiter", "Не дублируйте сообщения, мы вернёмся сами", "Хорошо, буду ждать."),
      ...opportunity("bot", "automation", "Ответ принят", "Подтверждаю"),
    ], NOW, NOW);

    expect(snapshot.opportunities.every((item) => item.requiredAction.kind === "none")).toBe(true);
  });

  it("waits on an explicit recruiter promise and raises a follow-up when it expires", () => {
    const base = [
      entity("negotiation", "hh-1:negotiation:promise-due", { negotiationTopicId: "promise-due", vacancyId: "promise-vacancy", employerName: "Promise Co", chatId: "promise-chat", providerState: "VIEWED", activityAt: "2026-07-08T10:00:00.000Z" }),
      entity("conversation", "hh-1:conversation:promise-due", { chatId: "promise-chat", vacancyId: "promise-vacancy", negotiationTopicId: "promise-due" }),
      entity("message", "hh-1:message:promise:1", { chatId: "promise-chat", messageId: "1", createdAt: "2026-07-08T09:00:00.000Z", actorKind: "recruiter", text: "Вернёмся с решением до пятницы" }),
    ];

    const beforeDue = projectCandidateCrm(base, "2026-07-09T12:00:00.000Z", "2026-07-09T12:00:00.000Z");
    expect(beforeDue.opportunities[0]).toMatchObject({ waitingParty: "company", requiredAction: { kind: "none" } });

    const overdue = projectCandidateCrm(base, "2026-07-11T12:00:00.000Z", "2026-07-11T12:00:00.000Z");
    expect(overdue.opportunities[0]).toMatchObject({ waitingParty: "company", requiredAction: { kind: "follow_up", deadline: "2026-07-10T23:59:59.999Z" } });

    const courtesy = projectCandidateCrm([...base, entity("message", "hh-1:message:promise:2", { chatId: "promise-chat", messageId: "2", createdAt: "2026-07-08T10:00:00.000Z", actorKind: "candidate", text: "Спасибо!" })], "2026-07-11T12:00:00.000Z", "2026-07-11T12:00:00.000Z");
    expect(courtesy.opportunities[0]).toMatchObject({ waitingParty: "company", requiredAction: { kind: "follow_up", deadline: "2026-07-10T23:59:59.999Z" } });
  });

  it("joins a conversation by negotiation topic when the negotiation itself has no chat id", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:topic-21", { negotiationTopicId: "topic-21", vacancyId: "201", employerId: "21", employerName: "Chat Co", providerState: "VIEWED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:78", { chatId: "78", vacancyId: "201", negotiationTopicId: "topic-21" }),
      entity("message", "hh-1:message:78:1", { chatId: "78", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Когда созвонимся?" }),
    ], NOW, NOW);

    expect(snapshot.opportunities).toHaveLength(1);
    expect(snapshot.opportunities[0]).toMatchObject({ opportunityId: "hh-1:opportunity:vacancy-201", chatId: "78", waitingParty: "candidate", requiredAction: { kind: "reply_to_human" } });
    expect(snapshot.conversations).toHaveLength(1);
  });

  it("keeps negotiation opportunity identity vacancy-stable and falls back from stale topic to chat then vacancy", () => {
    const beforeTopicEnrichment = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:201", { negotiationTopicId: null, vacancyId: "201", providerState: "VIEWED" }),
    ], NOW, NOW).opportunities[0]?.opportunityId;
    const afterTopicEnrichment = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:201", { negotiationTopicId: "topic-201", vacancyId: "201", providerState: "VIEWED" }),
    ], NOW, NOW).opportunities[0]?.opportunityId;
    expect([beforeTopicEnrichment, afterTopicEnrichment]).toEqual(["hh-1:opportunity:vacancy-201", "hh-1:opportunity:vacancy-201"]);

    const byChat = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:202", { negotiationTopicId: "stale-topic", vacancyId: "202", chatId: "chat-202", providerState: "VIEWED" }),
      entity("conversation", "hh-1:conversation:chat-202", { chatId: "chat-202", vacancyId: "other-vacancy", negotiationTopicId: "current-topic" }),
    ], NOW, NOW);
    expect(byChat.opportunities).toMatchObject([{ opportunityId: "hh-1:opportunity:vacancy-202", chatId: "chat-202" }]);

    const byVacancy = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:203", { negotiationTopicId: "stale-topic", vacancyId: "203", chatId: "stale-chat", providerState: "VIEWED" }),
      entity("conversation", "hh-1:conversation:chat-203", { chatId: "chat-203", vacancyId: "203", negotiationTopicId: "current-topic" }),
    ], NOW, NOW);
    expect(byVacancy.opportunities).toMatchObject([{ opportunityId: "hh-1:opportunity:vacancy-203", chatId: "chat-203" }]);
  });

  it("uses the chat title for a conversation-only vacancy without naming service chats as vacancies", () => {
    const snapshot = projectCandidateCrm([
      entity("chat_summary", "hh-1:chat_summary:vacancy-chat", { chatId: "vacancy-chat", vacancyId: "vacancy-1", title: "Head of Sales", subtitle: "Acme" }),
      entity("conversation", "hh-1:conversation:vacancy-chat", { chatId: "vacancy-chat", vacancyId: "vacancy-1" }),
      entity("chat_summary", "hh-1:chat_summary:service-chat", { chatId: "service-chat", title: "HH helper bot", subtitle: "HH" }),
      entity("conversation", "hh-1:conversation:service-chat", { chatId: "service-chat" }),
    ], NOW, NOW);

    expect(snapshot.opportunities.find((item) => item.chatId === "vacancy-chat")?.vacancyTitle).toBe("Head of Sales");
    expect(snapshot.opportunities.find((item) => item.chatId === "service-chat")?.vacancyTitle).toBeNull();
  });

  it.each(["VIEWED", "SCREENING", "INTERVIEW", "OFFER", "HIRED"])("does not promote an application from the unreliable HH %s status", (providerState) => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", `hh-1:negotiation:${providerState}`, {
        negotiationTopicId: `topic-${providerState}`,
        vacancyId: `vacancy-${providerState}`,
        providerState,
        activityAt: NOW,
      }),
    ], NOW, NOW);

    expect(snapshot.opportunities[0]).toMatchObject({ hiringStage: "applied", isTerminal: false });
  });

  it("uses recruiter messages, not an HH offer label, as the positive stage signal", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:topic-offer", { negotiationTopicId: "topic-offer", vacancyId: "offer-1", employerName: "Offer Co", chatId: "offer-chat", providerState: "OFFER", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:offer-chat", { chatId: "offer-chat", vacancyId: "offer-1", negotiationTopicId: "topic-offer" }),
      entity("message", "hh-1:message:offer-chat:1", { chatId: "offer-chat", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Направили предложение, ждём вашего решения" }),
    ], NOW, NOW);

    expect(snapshot.opportunities[0]).toMatchObject({ hiringStage: "human_contact", waitingParty: "candidate" });
    expect(snapshot.actions).not.toMatchObject([{ kind: "review_offer" }]);
  });

  it("keeps a rejected opportunity in history but removes it from the live funnel and action queue", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:topic-22", { negotiationTopicId: "topic-22", vacancyId: "202", employerName: "Return Co", chatId: "79", providerState: "REJECTED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:79", { chatId: "79", vacancyId: "202", negotiationTopicId: "topic-22" }),
      entity("message", "hh-1:message:79:1", { chatId: "79", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Появилась другая роль, сможете созвониться?" }),
    ], NOW, NOW);

    expect(snapshot.opportunities[0]).toMatchObject({ hiringStage: "rejected", isTerminal: true, waitingParty: "none", requiredAction: { kind: "none", status: "none" } });
    expect(snapshot.actions).toEqual([]);
  });

  it("never revives a rejected opportunity because an old questionnaire is still attached", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:topic-23", { negotiationTopicId: "topic-23", vacancyId: "203", employerName: "Forms Co", chatId: "80", providerState: "REJECTED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:80", { chatId: "80", vacancyId: "203", negotiationTopicId: "topic-23" }),
      entity("message", "hh-1:message:80:1", { chatId: "80", messageId: "1", createdAt: NOW, actorKind: "automation", text: "Заполните анкету", resourceIds: { QUESTIONNAIRE: ["form-1"] } }),
    ], NOW, NOW);

    expect(snapshot.opportunities[0]).toMatchObject({ hiringStage: "rejected", isTerminal: true, waitingParty: "none", requiredAction: { kind: "none" } });
    expect(snapshot.actions).toEqual([]);
  });

  it("closes a questionnaire action after confirmed submission without inventing an opportunity for a rejected evaluation", () => {
    const entities: CandidateCrmSourceEntity[] = [
      entity("negotiation", "hh-1:negotiation:topic-30", { negotiationTopicId: "topic-30", vacancyId: "300", employerId: "30", employerName: "Forms Co", chatId: "88", providerState: "VIEWED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:88", { chatId: "88", vacancyId: "300", negotiationTopicId: "topic-30" }),
      entity("message", "hh-1:message:88:1", { chatId: "88", messageId: "1", createdAt: NOW, actorKind: "automation", text: "Заполните анкету", resourceIds: { QUESTIONNAIRE: ["form-1"] } }),
      entity("questionnaire", "hh-1:questionnaire:form-1", { chatId: "88", sourceMessageId: "1", status: "submitted", submittedAt: NOW }),
      entity("vacancy_evaluation", "hh-1:vacancy_evaluation:999", { sessionId: "session-1", vacancyId: "999", route: "ROUTE_BAD", terminalKind: "route_bad", reasonCode: "route_bad", recordedAt: NOW, vacancySnapshot: { vacancyId: "999", sourceId: "hh-search-main", observedAt: "2026-07-13T11:59:00.000Z", title: "Не подходит", company: "Other", url: "https://hh.ru/vacancy/999", salary: "150 000 ₽", experience: "3–6 лет", employment: "Полная занятость", hiringFormats: "Штат", schedule: "5/2", workingHours: "8 часов", workFormat: "Удалённо", location: "Москва", employerRating: "4.8", employerReviewsCount: "125", employerBadges: ["trusted"] }, fitCapsule: { role: "Продажи", match: "Есть опыт B2B", mismatch: "Нужен английский C1", diagnostic: "Недостаточно ключевого требования" }, pay: { buy: ["WINS"], floor: 0, typical: null, dream: 150000, currency: "RUB", net: null, trust: "HYPE", strings: [], perks: [], evidence: null }, facts: { format: "REMOTE", business: "B2B", sector: "IT", job: "Продажи", seller: "PRODUCT", load: [], evidence: null }, fitDetail: { remote: "PASS", basePay: "FAIL", noPureCommission: "FAIL", halal: "PASS", leverage: "WEAK", roleFeasible: "PASS", workload: "PASS", odds: "MID", reasons: ["NO_BASE"], why: "Нет оклада." }, derivedRoute: "ROUTE_BAD", stage1Diagnostics: ["route_checks_conflict"], vacancyTextHash: "a".repeat(64), evidenceRefs: ["terminal-999"] }),
    ];

    const snapshot = projectCandidateCrm(entities, NOW, NOW);

    expect(snapshot.actions).toEqual([]);
    expect(snapshot.opportunities).toHaveLength(1);
    expect(snapshot.vacancyEvaluations).toMatchObject([{
      vacancyId: "999",
      sourceId: "hh-search-main",
      vacancyObservedAt: "2026-07-13T11:59:00.000Z",
      route: "ROUTE_BAD",
      employerName: "Other",
      analysisReusable: true,
      workflowSettled: true,
      salary: "150 000 ₽",
      experience: "3–6 лет",
      employment: "Полная занятость",
      hiringFormats: "Штат",
      schedule: "5/2",
      workingHours: "8 часов",
      workFormat: "Удалённо",
      location: "Москва",
      employerRating: "4.8",
      employerReviewsCount: "125",
      employerBadges: ["trusted"],
      fitCapsule: { role: "Продажи", match: "Есть опыт B2B", mismatch: "Нужен английский C1", diagnostic: "Недостаточно ключевого требования" },
      pay: { buy: ["WINS"], floor: 0, typical: null },
      facts: { format: "REMOTE", business: "B2B" },
      fitDetail: { basePay: "FAIL", reasons: ["NO_BASE"] },
      derivedRoute: "ROUTE_BAD",
      stage1Diagnostics: ["route_checks_conflict"],
      vacancyTextHash: "a".repeat(64),
    }]);
    expect(snapshot.companies).toContainEqual(expect.objectContaining({
      employerName: "Other",
      opportunityCount: 0,
      evaluatedVacancyCount: 1,
      companyInterest: "no_signal",
    }));
    expect(snapshot.totals.evaluatedVacancies).toBe(1);
  });

  it("does not let an old or partially completed questionnaire erase the current form action", () => {
    const base: CandidateCrmSourceEntity[] = [
      entity("negotiation", "hh-1:negotiation:topic-31", { negotiationTopicId: "topic-31", vacancyId: "301", employerId: "31", employerName: "Forms Co", chatId: "89", providerState: "VIEWED", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:89", { chatId: "89", vacancyId: "301", negotiationTopicId: "topic-31" }),
      entity("message", "hh-1:message:89:2", { chatId: "89", messageId: "2", createdAt: NOW, actorKind: "automation", text: "Заполните две анкеты", resourceIds: { QUESTIONNAIRE: ["form-a", "form-b"] } }),
    ];
    const oldSubmitted = entity("questionnaire", "hh-1:questionnaire:old", { chatId: "89", sourceMessageId: "1", status: "submitted", submittedAt: NOW });
    const formA = entity("questionnaire", "hh-1:questionnaire:form-a", { chatId: "89", sourceMessageId: "2", status: "submitted", submittedAt: NOW });
    const formBPending = entity("questionnaire", "hh-1:questionnaire:form-b", { chatId: "89", sourceMessageId: "2", status: "detected" });
    const formBDone = entity("questionnaire", "hh-1:questionnaire:form-b", { chatId: "89", sourceMessageId: "2", status: "submitted", submittedAt: NOW });

    expect(projectCandidateCrm([...base, oldSubmitted], NOW, NOW).actions).toMatchObject([{ kind: "complete_questionnaire" }]);
    expect(projectCandidateCrm([...base, oldSubmitted, formA, formBPending], NOW, NOW).actions).toMatchObject([{ kind: "complete_questionnaire" }]);
    expect(projectCandidateCrm([...base, oldSubmitted, formA, formBDone], NOW, NOW).actions).toEqual([]);
  });

  it("keeps companies from older vacancy history even when the UI history window is bounded", () => {
    const evaluations = Array.from({ length: 251 }, (_, index) => entity("vacancy_evaluation", `hh-1:vacancy_evaluation:${index}`, {
      sessionId: "session-history",
      vacancyId: String(index),
      route: "ROUTE_BAD",
      terminalKind: "route_bad",
      reasonCode: "route_bad",
      recordedAt: new Date(Date.parse(NOW) - index * 1_000).toISOString(),
      vacancySnapshot: { vacancyId: String(index), title: `Role ${index}`, company: `Company ${index}`, employerId: String(index), url: `https://hh.ru/vacancy/${index}` },
      evidenceRefs: [`terminal-${index}`],
    }));

    const snapshot = projectCandidateCrm(evaluations, NOW, NOW);

    expect(snapshot.vacancyEvaluations).toHaveLength(250);
    expect(snapshot.totals.evaluatedVacancies).toBe(251);
    expect(snapshot.companies).toHaveLength(251);
  });

  it("projects exact historical totals from compact SQL rollups", () => {
    const latest = entity("vacancy_evaluation", "hh-1:vacancy_evaluation:latest", {
      sessionId: "session-history",
      vacancyId: "latest",
      route: "ROUTE_BAD",
      terminalKind: "route_bad",
      reasonCode: "route_bad",
      recordedAt: NOW,
      vacancySnapshot: { vacancyId: "latest", title: "Sales", company: "Acme", employerId: "9" },
      evidenceRefs: ["terminal-latest"],
    });

    const snapshot = projectCandidateCrm([latest], NOW, NOW, undefined, {
      total: 200_000,
      companies: [{ sample: latest, count: 12_345, lastEvaluatedAt: NOW }],
    });

    expect(snapshot.totals.evaluatedVacancies).toBe(200_000);
    expect(snapshot.vacancyEvaluations).toHaveLength(1);
    expect(snapshot.companies).toMatchObject([{ employerId: "9", evaluatedVacancyCount: 12_345, lastActivityAt: NOW }]);
  });

  it("shows fresh profile views as current interest even when all known opportunities are closed", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:closed", { negotiationTopicId: "closed", vacancyId: "500", employerId: "50", employerName: "Returning Co", providerState: "REJECTED", activityAt: "2026-07-01T12:00:00.000Z" }),
      entity("resume_view", "hh-1:resume_view:returning", { resumeHash: "resume-a", date: NOW, view: { employerId: "50", employerName: "Returning Co", count: 25 } }),
    ], NOW, NOW);

    expect(snapshot.companies[0]).toMatchObject({ employerId: "50", companyInterest: "observing", resumeViews14d: 25 });
  });

  it("reconciles name-only observations with a later stable employer id without duplicating the company", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:name-only", { negotiationTopicId: "name-only", vacancyId: "600", employerName: "Acme Corp", providerState: "VIEWED", activityAt: NOW }),
      entity("resume_view", "hh-1:resume_view:name-only", { resumeHash: "resume-a", date: NOW, view: { employerName: "  ACME   CORP ", count: 4 } }),
      entity("vacancy_evaluation", "hh-1:vacancy_evaluation:with-id", { sessionId: "session-1", vacancyId: "601", route: "ROUTE_GOOD", terminalKind: "letter_ready", reasonCode: "letter_ready", recordedAt: NOW, vacancySnapshot: { vacancyId: "601", title: "Sales Lead", company: "Acme Corp", employerId: "9", url: "https://hh.ru/vacancy/601" }, evidenceRefs: ["terminal-601"] }),
      entity("employer_detail", "hh-1:employer_detail:9", { employerId: "9", name: "Acme Corp", url: "https://hh.ru/employer/9", descriptionText: "Employer facts", detailsText: "Реквизиты и отрасли", logoUrl: "https://hhcdn.ru/acme.png", address: "Москва", industries: "ИТ", category: "Организация", rating: "4.8", reviewCount: "125 отзывов", recommendation: "91%", vacancyCount: 96, badges: ["advantage-accredited-it-employer"] }),
    ], NOW, NOW);

    expect(snapshot.companies).toHaveLength(1);
    expect(snapshot.companies[0]).toMatchObject({
      companyId: "hh-1:company:9",
      employerId: "9",
      employerName: "Acme Corp",
      opportunityCount: 1,
      evaluatedVacancyCount: 1,
      resumeViews14d: 4,
      logoUrl: "https://hhcdn.ru/acme.png",
      address: "Москва",
      industries: "ИТ",
      category: "Организация",
      rating: "4.8",
      reviewCount: "125 отзывов",
      recommendation: "91%",
      vacancyCount: 96,
      detailsText: "Реквизиты и отрасли",
      badges: ["advantage-accredited-it-employer"],
    });
    expect(snapshot.companies[0]?.evidenceRefs).toContain("hh-1:employer_detail:9");
  });

  it("projects one company interaction stream while keeping company views reusable in vacancy timelines", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:timeline", {
        negotiationTopicId: "timeline",
        vacancyId: "610",
        vacancyTitle: "Sales Lead",
        employerId: "9",
        employerName: "Acme Corp",
        chatId: "chat-610",
        topicSource: "APPLICANT",
        providerState: "VIEWED",
        createdAt: "2026-07-10T08:00:00.000Z",
        activityAt: "2026-07-12T09:00:00.000Z",
      }),
      entity("conversation", "hh-1:conversation:chat-610", {
        chatId: "chat-610",
        vacancyId: "610",
        negotiationTopicId: "timeline",
        employerId: "9",
        employerName: "Acme Corp",
      }),
      entity("message", "hh-1:message:chat-610:1", {
        chatId: "chat-610",
        messageId: "1",
        createdAt: "2026-07-11T10:00:00.000Z",
        actorKind: "recruiter",
        text: "Давайте созвонимся.",
      }),
      entity("resume_view", "hh-1:resume_view:timeline", {
        resumeHash: "resume-a",
        date: "2026-07-11T00:00:00.000Z",
        view: { employerId: "9", employerName: "Acme Corp", count: 2 },
      }),
    ], NOW, NOW);

    expect(snapshot.activityEvents).toMatchObject([
      { kind: "stage", companyId: "hh-1:company:9", employerId: "9", employerName: "Acme Corp", vacancyId: "610", opportunityId: "hh-1:opportunity:vacancy-610" },
      { kind: "recruiter_message", companyId: "hh-1:company:9", employerId: "9", employerName: "Acme Corp", vacancyId: "610", text: "Давайте созвонимся." },
      { kind: "resume_view", companyId: "hh-1:company:9", employerId: "9", employerName: "Acme Corp", vacancyId: null, count: 2 },
      { kind: "application", companyId: "hh-1:company:9", employerId: "9", employerName: "Acme Corp", vacancyId: "610" },
    ]);
    expect(snapshot.activityEvents?.filter((event) => event.kind === "resume_view")).toHaveLength(1);
  });

  it("projects the three company-intelligence levels without auto-running paid research", () => {
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:signal", { negotiationTopicId: "signal", vacancyId: "700", employerId: "70", employerName: "Signal Co", chatId: "chat-70", providerState: "INTERVIEW", activityAt: NOW }),
      entity("conversation", "hh-1:conversation:chat-70", { chatId: "chat-70", vacancyId: "700", negotiationTopicId: "signal", employerId: "70", employerName: "Signal Co", applicantState: "INTERVIEW" }),
      entity("message", "hh-1:message:chat-70:1", { chatId: "chat-70", messageId: "1", createdAt: NOW, actorKind: "recruiter", text: "Приглашаем на созвон." }),
      entity("resume_view", "hh-1:resume_view:signal", { resumeHash: "resume-a", date: NOW, view: { employerId: "70", employerName: "Signal Co", count: 3 } }),
      entity("employer_detail", "hh-1:employer_detail:70", { employerId: "70", name: "Signal Co", url: "https://hh.ru/employer/70", descriptionText: "Employer facts", vacancyCount: 4 }),
      entity("company_intelligence", "hh-1:company_intelligence:70", { employerId: "70", autoWatch: true, lastSnapshotAt: NOW, nextAutoRefreshAt: "2026-07-15T12:00:00.000Z", snapshotHistory: [{ date: "2026-07-14", observedAt: NOW, contentHash: "sha256:one" }], representatives: [{ representativeId: "manual-1", name: "Анна Иванова", role: "HRD", contacts: "anna@example.com", source: "manual", updatedAt: NOW }] }),
    ], NOW, NOW);

    expect(snapshot.companies[0]?.intelligence).toMatchObject({
      currentLevel: 2,
      level2: { eligible: true, status: "ready", triggerReasons: ["resume_views_over_two", "non_rejection_company_message"], autoWatch: true, snapshotCount: 1, vacancies: [] },
      level3: { eligible: false, status: "available", triggerReasons: [], requiresConfirmation: true },
    });
    expect(snapshot.companies[0]?.representatives).toEqual([{ representativeId: "manual-1", name: "Анна Иванова", role: "HRD", contacts: "anna@example.com", source: "manual", updatedAt: NOW }]);
  });

  it("retains the last confirmed employer-vacancy snapshot when HH hides the live list", () => {
    const lastSnapshotAt = "2026-07-12T08:00:00.000Z";
    const snapshot = projectCandidateCrm([
      entity("negotiation", "hh-1:negotiation:hidden-employer", { negotiationTopicId: "hidden-employer", vacancyId: "701", employerId: "71", employerName: "Hidden Co", providerState: "VIEWED", activityAt: NOW }),
      entity("company_intelligence", "hh-1:company_intelligence:71", {
        employerId: "71",
        lastSnapshotAt,
        lastSnapshotError: "candidate_crm_employer_vacancies_hidden_by_applicant",
        nextSnapshotAttemptAt: "2026-07-14T08:00:00.000Z",
        currentVacancies: [{ vacancyId: "old-1", title: "Known role", vacancyUrl: "https://hh.ru/vacancy/old-1" }],
        snapshotHistory: [{ date: "2026-07-12", observedAt: lastSnapshotAt, contentHash: "sha256:old" }],
      }),
    ], NOW, NOW);

    expect(snapshot.companies[0]?.intelligence).toMatchObject({
      currentLevel: 2,
      level2: {
        status: "failed",
        errorCode: "candidate_crm_employer_vacancies_hidden_by_applicant",
        lastSnapshotAt,
        vacancies: [{ vacancyId: "old-1", vacancyUrl: "https://hh.ru/vacancy/old-1" }],
      },
    });
  });

  it("projects a large local history without quadratic company rescans", () => {
    const evaluations = Array.from({ length: 8_000 }, (_, index) => entity("vacancy_evaluation", `hh-1:vacancy_evaluation:scale-${index}`, {
      sessionId: "session-scale",
      vacancyId: String(index),
      route: "ROUTE_BAD",
      terminalKind: "route_bad",
      reasonCode: "route_bad",
      recordedAt: NOW,
      vacancySnapshot: { vacancyId: String(index), title: `Role ${index}`, company: `Company ${index}`, employerId: String(index), url: `https://hh.ru/vacancy/${index}` },
      evidenceRefs: [`terminal-${index}`],
    }));

    const startedAt = performance.now();
    const snapshot = projectCandidateCrm(evaluations, NOW, NOW);

    expect(snapshot.companies).toHaveLength(8_000);
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  });

  it("orders required actions by overdue, today, nearest future, then no deadline", () => {
    const action = (actionId: string, deadline: string | null): CandidateCrmRequiredAction => ({ actionId, opportunityId: actionId, kind: "follow_up", status: "open", waitingParty: "candidate", deadline, confidence: "deterministic", evidenceRefs: [] });

    expect(sortCandidateCrmActions([
      action("none", null),
      action("future", "2026-07-16T08:00:00.000Z"),
      action("today", "2026-07-14T18:00:00.000Z"),
      action("overdue", "2026-07-13T09:00:00.000Z"),
    ], "2026-07-14T12:00:00.000Z").map(({ actionId }) => actionId)).toEqual(["overdue", "today", "future", "none"]);
  });
});

function sourceEntities(): CandidateCrmSourceEntity[] {
  return [
    entity("negotiation", "hh-1:negotiation:topic-10", {
      negotiationTopicId: "topic-10", vacancyId: "100", vacancyTitle: "Head of Sales", employerId: "9", employerName: "Acme",
      chatId: "42", resumeId: "5", providerState: "VIEWED", funnelStage: "SCREENING", activityAt: NOW, archived: false,
    }),
    entity("negotiation", "hh-1:negotiation:topic-11", {
      negotiationTopicId: "topic-11", vacancyId: "101", vacancyTitle: "Sales Director", employerId: "9", employerName: "Acme",
      providerState: "REJECTED", activityAt: NOW, archived: false,
    }),
    entity("conversation", "hh-1:conversation:42", { chatId: "42", vacancyId: "100", resumeId: "5", negotiationTopicId: "topic-10", applicantState: "VIEWED" }),
    entity("chat_summary", "hh-1:chat_summary:42", { chatId: "42", unreadCount: 1, lastMessageAt: NOW, lastMessageText: "Когда удобно созвониться?" }),
    entity("message", "hh-1:message:42:1", { chatId: "42", messageId: "1", createdAt: "2026-06-01T12:00:00.000Z", actorKind: "candidate", text: "Старое нерелевантное сообщение" }),
    entity("message", "hh-1:message:42:2", { chatId: "42", messageId: "2", createdAt: "2026-07-13T10:00:00.000Z", actorKind: "automation", automationKind: "employer_robot", text: "Заполните анкету", resourceIds: { QUESTIONNAIRE: ["7"] } }),
    entity("message", "hh-1:message:42:3", { chatId: "42", messageId: "3", createdAt: NOW, actorKind: "recruiter", text: "Когда удобно созвониться?" }),
    entity("resume_view", "hh-1:resume_view:1", { resumeHash: "resume-a", date: "2026-07-12T09:00:00.000Z", view: { employerId: "9", employerName: "Acme", count: 2 } }),
    entity("resume_view", "hh-1:resume_view:2", { resumeHash: "resume-b", date: NOW, view: { employerId: "9", employerName: "Acme", count: 1 } }),
  ];
}

function entity(entityType: CandidateCrmSourceEntity["entityType"], entityKey: string, payload: Record<string, unknown>): CandidateCrmSourceEntity {
  return { entityType, entityKey, accountSpaceId: "hh-1", observedAt: NOW, payload };
}
