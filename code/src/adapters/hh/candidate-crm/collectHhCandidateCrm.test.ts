import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { HH_COMMAND_IDS } from "../contracts/hhCommandIds";
import type { HhCollectCandidateCrmCommand } from "../contracts/hhCommands";
import { collectHhCandidateCrm, parseHhChatActivityDateLabel, type HhCandidateCrmFetch } from "./collectHhCandidateCrm";

const NOW = "2026-07-13T12:00:00.000Z";

describe("HH candidate CRM recognition", () => {
  it("parses locale-independent numeric chat dates and fails open for unknown relative words", () => {
    expect(parseHhChatActivityDateLabel("09.07", "2026-07-24T12:00:00.000Z")).toBe("2026-07-09T00:00:00.000Z");
    expect(parseHhChatActivityDateLabel("21.11.25", "2026-07-24T12:00:00.000Z")).toBe("2025-11-21T00:00:00.000Z");
    expect(parseHhChatActivityDateLabel("31.12", "2026-01-02T12:00:00.000Z")).toBe("2025-12-31T00:00:00.000Z");
    expect(parseHhChatActivityDateLabel("вчера", "2026-07-24T12:00:00.000Z")).toBeNull();
    expect(parseHhChatActivityDateLabel("ayer", "2026-07-24T12:00:00.000Z")).toBeNull();
  });

  it("uses machine-readable or numeric chat-list dates when the API is unavailable", async () => {
    const { document } = parseHTML(`<html><body>
      <a data-qa="chatik-open-chat-1" href="/chat/1">
        <span data-qa="chat-cell-title">Machine date</span>
        <time data-qa="chat-cell-creation-time" datetime="2026-07-23T18:30:00.000Z">yesterday</time>
      </a>
      <a data-qa="chatik-open-chat-2" href="/chat/2">
        <span data-qa="chat-cell-title">Numeric date</span>
        <span data-qa="chat-cell-creation-time">09.07</span>
      </a>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => { throw new Error("api_closed"); };

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat_index" }), fetcher);

    expect(observation.surface === "chat_index" ? observation.chats : []).toMatchObject([
      { chatId: "1", lastMessageAt: "2026-07-23T18:30:00.000Z" },
      { chatId: "2", lastMessageAt: "2026-07-09T00:00:00.000Z" },
    ]);
  });

  it("reads profile, resume identity, history URL, and contact channels from stable data-qa signatures", async () => {
    const { document } = parseHTML(`
      <html><body><main><h1>Артур Арсланов</h1>
        <div data-qa="applicant-profile-job-search-status-trigger">Активно ищу работу</div>
        <div data-qa="applicant-profile-responses-streak">Вы откликнулись 745 раз</div>
        <a href="mailto:a@example.test"><div data-qa="profile-contact-item-email">a@example.test</div></a>
        <div data-qa="resume">
          <a data-qa="resume-card-link-hash_1" href="/resume/hash_1"><span data-qa="resume-title">Head of Sales</span></a>
          <a data-qa="count-new-views" href="/applicant/resumeview/history?resumeHash=hash_1">Просмотры 118</a>
          <a data-qa="new-invitations">Приглашения 10</a>
        </div>
      </main></body></html>
    `);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "profile" }));

    expect(observation).toMatchObject({
      surface: "profile",
      status: "ready",
      profile: { name: "Артур Арсланов", jobSearchStatus: "Активно ищу работу", contacts: [{ kind: "email", value: "a@example.test" }] },
      resumes: [{ resumeHash: "hash_1", title: "Head of Sales", historyUrl: "https://hh.ru/applicant/resumeview/history?resumeHash=hash_1" }],
    });
  });

  it("keeps the rich profile graph and augments resume cards with read-only profile shards", async () => {
    const { document } = parseHTML(`<html><body><main>
      <h1 data-qa="title">Кандидат</h1>
      <div data-qa="applicant-profile-avatar"><img src="https://hhcdn.ru/avatar.jpg"></div>
      <input data-qa="applicant-profile-avatar-camera-input" type="file">
      <div data-qa="applicant-profile-responses-streak">Серия: 17 откликов</div>
      <div data-qa="profile-personal-info-residence">Москва</div>
      <div data-qa="profile-job-search-area">Москва и удалённо</div>
      <div data-qa="profile-experience-company-card">Acme · Head of Sales · 2020–2026</div>
      <div data-qa="profile-education-card-row-0">МГУ · менеджмент · 2020</div>
      <div data-qa="profile-language-card-row-0">Английский — C1</div>
      <div data-qa="profile-vehicle-card-cell">Есть автомобиль · B</div>
      <div data-qa="skills-methods">Пройден тест на управление</div>
      <div data-qa="resume">
        <a data-qa="resume-card-link-hash_1" href="/resume/hash_1"><span data-qa="resume-title">Head of Sales</span></a>
        <div data-qa="compact-resume-content">Полная занятость · 250 000 ₽ · Москва</div>
        <span data-qa="count-new-views">12 просмотров</span>
        <span data-qa="new-invitations">3 + 1 приглашения</span>
        <span data-qa="resume-recommendation-text-editResume">Добавьте достижения</span>
        <button data-qa="resume-button-edit-resume">Редактировать</button>
      </div>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });
    const requested: string[] = [];
    const fetcher: HhCandidateCrmFetch = async (url) => {
      requested.push(url);
      return response(url.includes("suitable_vacancies")
        ? { counters: { hash_1: 44 } }
        : { images: [{ id: 9, state: "READY", type: "IMAGE", artifactType: "PORTFOLIO", preview: "https://hhcdn.ru/artifact.jpg", creationTime: NOW }] });
    };

    const observation = await collectHhCandidateCrm(document, command({ surface: "profile" }), fetcher);

    expect(requested).toEqual(expect.arrayContaining([
      "https://resume-profile-front.hh.ru/profile/shards/artifacts/get?type=RESUME_PHOTO",
      expect.stringMatching(/^https:\/\/resume-profile-front\.hh\.ru\/applicant\/profile\/shards\/suitable_vacancies\?hashes=hash_1$/u),
    ]));
    expect(observation.surface === "profile" ? observation : null).toMatchObject({
      schemaVersion: 2,
      profile: {
        avatarUrl: "https://hhcdn.ru/avatar.jpg",
        canChangeAvatar: true,
        responseStreakCount: 17,
        residenceText: "Москва",
        searchAreaText: "Москва и удалённо",
        experience: ["Acme · Head of Sales · 2020–2026"],
        vehicle: ["Есть автомобиль · B"],
        skillsMethods: ["Пройден тест на управление"],
        artifacts: [{ artifactId: "9", artifactType: "PORTFOLIO", previewUrl: "https://hhcdn.ru/artifact.jpg" }],
      },
      resumes: [{
        resumeHash: "hash_1",
        desiredSalaryAmount: 250000,
        desiredSalaryCurrency: "RUB",
        suitableVacancyCount: 44,
        recommendationText: "Добавьте достижения",
        actionsAvailable: expect.arrayContaining(["resume-button-edit-resume"]),
        metrics: [{ invitationsPrimary: 3, invitationsSecondary: 1, suitableVacancies: 44 }],
      }],
    });
  });

  it("reveals all profile languages before taking the profile snapshot", async () => {
    const { document } = parseHTML(`<html><body><main>
      <h1 data-qa="title">Кандидат</h1>
      <div data-qa="profile-language-card-row-0">Русский — родной</div>
      <button data-qa="profile-language-expand-button" aria-expanded="false">Показать все</button>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });
    const expand = document.querySelector<HTMLElement>('[data-qa="profile-language-expand-button"]')!;
    let clicks = 0;
    expand.addEventListener("click", () => {
      clicks += 1;
      expand.setAttribute("aria-expanded", "true");
      const language = document.createElement("div");
      language.setAttribute("data-qa", "profile-language-card-row-1");
      language.textContent = "Английский — C1";
      expand.before(language);
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "profile" }));

    expect(clicks).toBe(1);
    expect(observation.surface === "profile" ? observation.profile.languages : []).toEqual(["Русский — родной", "Английский — C1"]);
  });

  it("reads the dedicated my-resumes surface without collapsing rolling metrics into lifetime totals", async () => {
    const { document } = parseHTML(`<html><body><main data-qa="main-content"><h1 data-qa="title">Мои резюме</h1>
      <div data-qa="resume">
        <a data-qa="resume-card-link-hash_2" href="/resume/hash_2"><span data-qa="resume-title">Product lead</span></a>
        <div data-qa="resume-statistics">За неделю: 1 240 показов, 86 просмотров</div>
        <span data-qa="new-invitations">5 + 2 приглашения</span>
        <span data-qa="resume-renewal-manual-text">Можно поднять завтра в 10:00</span>
        <a data-qa="resume-recommendations__button_promoteResume">Продвигать</a>
      </div>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/my_resumes") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resumes" }));

    expect(observation.surface === "resumes" ? observation.resumes : []).toMatchObject([{
      providerPresence: "listed",
      resumeHash: "hash_2",
      upkeepText: "Можно поднять завтра в 10:00",
      actionsAvailable: ["resume-recommendations__button_promoteResume"],
      metrics: [{
        fieldPresence: { impressions: true, views: true, invitationsPrimary: true, invitationsSecondary: true, suitableVacancies: false, rawDisplay: true },
        metricWindow: "week",
        impressions: 1240,
        views: 86,
        invitationsPrimary: 5,
        invitationsSecondary: 2,
      }],
    }]);
  });

  it("does not treat malformed successful profile shards as field evidence", async () => {
    const { document } = parseHTML(`<html><body><main><h1>Кандидат</h1>
      <div data-qa="resume">
        <a data-qa="resume-card-link-hash_1" href="/resume/hash_1"><span data-qa="resume-title">Резюме</span></a>
        <span data-qa="count-new-views">0 просмотров</span>
      </div>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });
    const fetcher: HhCandidateCrmFetch = async () => response({});

    const observation = await collectHhCandidateCrm(document, command({ surface: "profile" }), fetcher);

    expect(observation.surface === "profile" ? observation : null).toMatchObject({
      diagnostics: expect.arrayContaining(["profile_artifacts_shard_unavailable", "profile_suitable_vacancies_shard_unavailable"]),
      profile: { fieldPresence: { artifacts: false } },
      resumes: [{
        fieldPresence: { suitableVacancyCount: false },
        metrics: [{ views: 0, fieldPresence: { views: true, suitableVacancies: false } }],
      }],
    });
  });

  it("does not call a selector drift on my-resumes a confirmed empty account", async () => {
    const { document } = parseHTML(`<html><body><main data-qa="main-content"><h1 data-qa="title">Мои резюме</h1>
      <a data-qa="resume-card-link-new-shape" href="/resume/new-shape">Новая карточка</a>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/my_resumes") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resumes" }));

    expect(observation).toMatchObject({ surface: "resumes", status: "parse_failed", completeness: "partial", resumes: [] });
    expect(observation.diagnostics).toContain("resumes_card_root_unrecognized");
  });

  it("accepts an empty my-resumes page only with explicit provider evidence", async () => {
    const { document } = parseHTML(`<html><body><main data-qa="main-content"><h1 data-qa="title">Мои резюме</h1>
      <div data-qa="resume-list-empty">У вас пока нет резюме</div>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/my_resumes") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resumes" }));

    expect(observation).toMatchObject({ surface: "resumes", status: "ready", completeness: "empty_confirmed", resumes: [] });
  });

  it("uses provider bot metadata before names or bubble colors and preserves system events separately", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async (url) => response(url.includes("lastMessageId") ? olderChatPage() : currentChatPage());

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(observation.surface).toBe("chat");
    if (observation.surface !== "chat") throw new Error("wrong surface");
    expect(observation.messages.map((message) => [message.messageId, message.actorKind, message.automationKind, message.classificationSignal])).toEqual([
      ["1", "system", null, "provider_system_message_type"],
      ["2", "automation", "hh_ai_assistant", "provider_message_is_bot"],
      ["3", "candidate", null, "provider_current_participant"],
    ]);
    expect(observation.hasAutomationParticipant).toBe(true);
    expect(observation.applicantState).toBe("INTERVIEW");
  });

  it("attributes non-text messages to their human participant instead of treating them as system events", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chat: { id: 42, currentParticipantId: 7, type: "NEGOTIATION", resources: {}, messages: { hasMore: false, items: [
        { id: 4, creationTime: NOW, text: "", type: "IMAGE", participantId: "10", participantDisplay: { name: "Рекрутер", isBot: false }, resources: { ACTION: ["button-1"] } },
      ] } },
      resources: {
        participants: { "10": { type: "EMPLOYER_USER", isCurrentUser: false, display: { name: "Рекрутер" } } },
        ACTION: { "button-1": { title: "Выбрать время", href: "https://hh.ru/interview/42", enabled: true, nested: { state: "AVAILABLE" } } },
      },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(observation.surface === "chat" && observation.messages[0]).toMatchObject({
      messageType: "IMAGE",
      actorKind: "recruiter",
      classificationSignal: "provider_human_participant",
      structuredResources: [{ kind: "ACTION", resourceId: "button-1", attributes: { title: "Выбрать время", href: "https://hh.ru/interview/42", enabled: true, "nested.state": "AVAILABLE" } }],
    });
  });

  it("stops chat pagination as soon as a page crosses the requested lookback boundary", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    let requests = 0;
    const fetcher: HhCandidateCrmFetch = async () => {
      requests += 1;
      return response({
        chat: { id: 42, currentParticipantId: 7, type: "NEGOTIATION", unreadCount: 0, resources: {}, messages: { hasMore: true, items: [
          { id: 5, creationTime: NOW, text: "Новое", type: "SIMPLE", participantId: "7", participantDisplay: { name: "Кандидат" }, resources: {} },
          { id: 4, creationTime: "2026-06-01T00:00:00.000Z", text: "Старое", type: "SIMPLE", participantId: "7", participantDisplay: { name: "Кандидат" }, resources: {} },
        ] } },
        resources: { participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true, display: { name: "Кандидат" } } } },
      });
    };

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(requests).toBe(1);
    expect(observation).toMatchObject({ surface: "chat", historyComplete: false, completeness: "complete" });
    expect(observation.surface === "chat" ? observation.messages.map((message) => message.messageId) : []).toEqual(["5"]);
    expect(observation.diagnostics).not.toContain("chat_message_history_truncated");
  });

  it("collects lifetime chat history only when explicitly requested", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    let requests = 0;
    const fetcher: HhCandidateCrmFetch = async () => {
      requests += 1;
      return response({
        chat: { id: 42, currentParticipantId: 7, type: "NEGOTIATION", unreadCount: 0, resources: {}, messages: requests === 1
          ? { hasMore: true, items: [{ id: 2, creationTime: NOW, text: "Новое", type: "SIMPLE", participantId: "7", resources: {} }] }
          : { hasMore: false, items: [{ id: 1, creationTime: "2026-01-01T00:00:00.000Z", text: "Старое", type: "SIMPLE", participantId: "7", resources: {} }] } },
        resources: { participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true, display: { name: "Кандидат" } } } },
      });
    };

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7", includeAllHistory: true }), fetcher);

    expect(requests).toBe(2);
    expect(observation).toMatchObject({ surface: "chat", historyComplete: true, completeness: "complete" });
    expect(observation.surface === "chat" ? observation.messages.map((message) => message.messageId) : []).toEqual(["1", "2"]);
  });

  it("resumes lifetime backfill before the oldest durable message", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    let requestedUrl = "";
    const fetcher: HhCandidateCrmFetch = async (url) => {
      requestedUrl = url;
      return response({
        chat: { id: 42, currentParticipantId: 7, unreadCount: 0, messages: { hasMore: false, items: [{ id: 9, creationTime: "2025-01-01T00:00:00.000Z", text: "older", type: "SIMPLE", participantId: 7, resources: {} }] } },
        resources: { participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true } } },
      });
    };

    const observation = await collectHhCandidateCrm(document, command({
      surface: "chat",
      chatId: "42",
      applicantId: "7",
      includeAllHistory: true,
      historyBeforeMessageId: "10",
    }), fetcher);

    const query = new URL(requestedUrl).searchParams;
    expect(query.get("lastMessageId")).toBe("10");
    expect(query.has("applicantId")).toBe(false);
    expect(observation).toMatchObject({ surface: "chat", historyComplete: true, messages: [{ messageId: "9" }] });
  });

  it("marks a message-cap stop as truncated and partial", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const items = Array.from({ length: 1_001 }, (_, index) => ({ id: index + 1, creationTime: NOW, text: String(index), type: "SIMPLE", participantId: 7, resources: {} }));
    const fetcher: HhCandidateCrmFetch = async () => response({
      chat: { id: 42, currentParticipantId: 7, messages: { hasMore: false, items } },
      resources: { participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true } } },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7", includeAllHistory: true }), fetcher);

    expect(observation).toMatchObject({ surface: "chat", historyComplete: false, completeness: "partial" });
    expect(observation.surface === "chat" ? observation.messages : []).toHaveLength(1_000);
    expect(observation.diagnostics).toEqual(expect.arrayContaining(["chat_message_history_truncated", "chat_message_limit_reached"]));
  });

  it("marks a page-cap stop as truncated and partial", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    let requests = 0;
    const fetcher: HhCandidateCrmFetch = async () => {
      requests += 1;
      return response({
        chat: { id: 42, currentParticipantId: 7, messages: { hasMore: true, items: [{ id: 1_000 - requests, creationTime: new Date(Date.parse(NOW) - requests * 1_000).toISOString(), text: "message", type: "SIMPLE", participantId: 7, resources: {} }] } },
        resources: { participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true } } },
      });
    };

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7", includeAllHistory: true }), fetcher);

    expect(requests).toBe(100);
    expect(observation).toMatchObject({ surface: "chat", historyComplete: false, completeness: "partial" });
    expect(observation.diagnostics).toEqual(expect.arrayContaining(["chat_message_history_truncated", "chat_message_page_limit_reached"]));
  });

  it("keeps the latest old message when an unread chat explicitly requests pre-cutoff evidence", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chat: { id: 42, currentParticipantId: 7, type: "NEGOTIATION", resources: {}, messages: { hasMore: false, items: [
        { id: 4, creationTime: "2026-06-01T00:00:00.000Z", text: "Ответьте, пожалуйста", type: "SIMPLE", participantId: "10", participantDisplay: { name: "Рекрутер" }, resources: {} },
      ] } },
      resources: { participants: { "10": { type: "EMPLOYER_USER", isCurrentUser: false, display: { name: "Рекрутер" } } } },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7", includeLatestBeforeCutoff: true }), fetcher);

    expect(observation).toMatchObject({ surface: "chat", historyComplete: true });
    expect(observation.surface === "chat" ? observation.messages : []).toMatchObject([{ messageId: "4", actorKind: "recruiter", text: "Ответьте, пожалуйста" }]);
  });

  it("marks an unread chat opened on the first detail read without tracking history pagination", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const calls: string[] = [];
    const fetcher: HhCandidateCrmFetch = async (url) => {
      calls.push(url);
      const olderPage = url.includes("lastMessageId=");
      return response({
        chat: {
          id: 42,
          currentParticipantId: 7,
          unreadCount: 3,
          messages: {
            hasMore: !olderPage,
            items: [{ id: olderPage ? 1 : 2, chatId: 42, participantId: 10, creationTime: NOW, text: "Новое сообщение", type: "SIMPLE", resources: {} }],
          },
        },
        resources: { participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true }, "10": { type: "EMPLOYER_USER", isCurrentUser: false } } },
      });
    };

    const observation = await collectHhCandidateCrm(document, command({
      surface: "chat",
      chatId: "42",
      applicantId: "7",
      includeAllHistory: true,
      markAsRead: true,
    }), fetcher);

    expect(calls[0]).not.toContain("do_not_track_session_events");
    expect(calls[1]).toContain("do_not_track_session_events=true");
    expect(observation).toMatchObject({ surface: "chat", unreadCount: 0 });
  });

  it("never assigns the generic visible chat DOM to a requested chat when its API read fails", async () => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="chatik-chat-message-999"><span data-qa="chat-bubble-text">Чужой диалог</span></div>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => { throw new Error("network_down"); };

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(observation).toMatchObject({ surface: "chat", status: "parse_failed", completeness: "partial", chatId: "42", messages: [] });
    expect(observation.diagnostics).toEqual(expect.arrayContaining(["chat_api_unavailable", "chat_detail_identity_unproven"]));
  });

  it("recognizes login redirects before accepting an empty page as a profile", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/account/login?backurl=%2Fapplicant%2Fprofile%2Fme") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "profile" }));

    expect(observation).toMatchObject({ surface: "profile", status: "login_required", resumes: [] });
  });

  it("reads negotiation state and localized activity date without clicking action buttons", async () => {
    const { document } = parseHTML(`
      <html><body><div data-qa="negotiations-list"><div data-qa="negotiations-item">
        <span data-qa="negotiations-tag negotiations-item-interview">Собеседование</span>
        <a href="/vacancy/123"><span data-qa="negotiations-item-vacancy">Head of Sales</span></a>
        <a href="/employer/99"><span data-qa="negotiations-item-company">Acme</span></a>
        <div data-qa="negotiations-item-date">10 июля</div>
        <span data-qa="negotiations-employer-statistics">Разбирает 92% откликов</span>
        <button data-qa="open_chat">Перейти в чат</button>
      </div></div><button data-qa="number-pages-3 ">3</button></body></html>
    `);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/negotiations") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "negotiations" }));

    expect(observation).toMatchObject({
      surface: "negotiations",
      pageCount: 3,
      items: [{ vacancyId: "123", employerId: "99", state: "Собеседование", providerState: "negotiations-tag negotiations-item-interview", responseRatePercent: 92, hasChat: true }],
    });
  });

  it("scopes negotiations to the provider list root and records filters, tabs, empty state, and capabilities", async () => {
    const { document } = parseHTML(`<html><body>
      <button data-qa="tab_filter_all" aria-selected="false">Все 12</button>
      <button data-qa="tab_filter_archived" aria-selected="true">Архив 4</button>
      <div data-qa="negotiations-list">
        <div data-qa="negotiations-item">
          <span data-qa="negotiations-tag negotiations-item-archived">В архиве</span>
          <a href="/vacancy/123"><span data-qa="negotiations-item-vacancy">Настоящий отклик</span></a>
          <button data-qa="negotiations-delete">Удалить</button>
        </div>
      </div>
      <section data-qa="recommended-vacancies"><div data-qa="negotiations-item"><a href="/vacancy/999"><span data-qa="negotiations-item-vacancy">Рекомендация, не отклик</span></a></div></section>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/negotiations?filter=archived&state=") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "negotiations" }));

    expect(observation.surface === "negotiations" ? observation : null).toMatchObject({
      listRootFound: true,
      filter: "archived",
      providerStateFilter: null,
      tabs: [{ key: "all", count: 12, selected: false }, { key: "archived", count: 4, selected: true }],
      items: [{ vacancyId: "123", archived: true, deleted: false, actionsAvailable: ["negotiations-delete"] }],
    });
  });

  it("recognizes the provider's multi-token empty negotiations root", async () => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="negotiations-list negotiations-list-empty">
        <h2 data-qa="negotiations-list-empty-title">Приглашений пока нет</h2>
        <p data-qa="negotiations-list-empty-text">Здесь появятся будущие приглашения</p>
      </div>
      <section><div data-qa="negotiations-item"><a href="/vacancy/999"><span data-qa="negotiations-item-vacancy">Рекомендация</span></a></div></section>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/negotiations?filter=all&state=INVITATION") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "negotiations" }));

    expect(observation).toMatchObject({
      surface: "negotiations",
      status: "ready",
      completeness: "empty_confirmed",
      listRootFound: true,
      providerStateFilter: "INVITATION",
      items: [],
    });
  });

  it("reads a company description and structured company facts for AI context", async () => {
    const { document } = parseHTML(`<html><body><main>
      <h1 data-qa="company-header-title-name">Acme</h1>
      <div data-qa="employer-view-widget-description">Строим B2B-платформу для международного рынка.</div>
      <div data-qa="employer-page-company-info">Москва · Информационные технологии · Организация</div>
      <img data-qa="company-logo-image" src="https://hhcdn.ru/logo.png" />
      <span data-qa="company-info-address">Москва</span>
      <span data-qa="company-info-industries">Информационные технологии</span>
      <span data-qa="company-info-category">Организация</span>
      <span data-qa="employer-review-small-widget-total-rating">4.8</span>
      <span data-qa="employer-review-small-widget-review-count-action">125 отзывов</span>
      <span data-qa="employer-review-big-widget-recommendation">91%</span>
      <span data-qa="advantage-accredited-it-employer">Аккредитованная ИТ-компания</span>
      <a data-qa="employer-page-tabs-desktop-go-VACANCIES employer-page-tabs-desktop-active">96 вакансий</a>
      <a data-qa="sidebar-company-site" href="https://acme.example/">Сайт</a>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/employer/99?tab=DESCRIPTION") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "employer", employerId: "99" }));

    expect(observation).toMatchObject({
      surface: "employer",
      employerId: "99",
      name: "Acme",
      descriptionText: "Строим B2B-платформу для международного рынка.",
      detailsText: expect.stringContaining("Информационные технологии"),
      siteUrl: "https://acme.example/",
      logoUrl: "https://hhcdn.ru/logo.png",
      address: "Москва",
      industries: "Информационные технологии",
      category: "Организация",
      rating: "4.8",
      reviewCount: "125 отзывов",
      recommendation: "91%",
      vacancyCount: 96,
      badges: ["advantage-accredited-it-employer"],
    });
  });

  it("reads a branded employer page without leaking its embedded CSS or scripts", async () => {
    const { document } = parseHTML(`<html><body><main>
      <h1 data-qa="company-header-title-name">Brand</h1>
      <div class="branded-employer-page-rendered">
        <style>.secret-rule { color: red; }</style>
        <script>window.secret = true;</script>
        <section>30 лет на рынке · 80 миллионов клиентов</section>
      </div>
    </main></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/employer/100?tab=DESCRIPTION") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "employer", employerId: "100" }));

    expect(observation).toMatchObject({ surface: "employer", descriptionText: "30 лет на рынке · 80 миллионов клиентов" });
  });

  it("reads and deduplicates a paged employer vacancy snapshot", async () => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="vacancy-serp__vacancy"><a data-qa="serp-item__title" href="/vacancy/501"><span data-qa="serp-item__title-text">Sales Lead</span></a><span data-qa="vacancy-serp__vacancy-address">Москва</span></div>
      <div data-qa="vacancy-serp__vacancy"><a data-qa="serp-item__title" href="/vacancy/501">Sales Lead duplicate</a></div>
      <div data-qa="vacancy-serp__vacancy"><a data-qa="serp-item__title" href="/vacancy/502">Account Executive</a></div>
      <span data-qa="number-pages-selected">1</span><a data-qa="number-pages-2">2</a>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/employer/99?hhtmFrom=vacancy_search_list&tab=VACANCIES") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "employer_vacancies", employerId: "99", page: 0 }));

    expect(observation).toMatchObject({ surface: "employer_vacancies", employerId: "99", availabilityState: "available", page: 0, pageCount: 2, hasNextPage: true });
    expect(observation.surface === "employer_vacancies" ? observation.vacancies : []).toEqual([
      expect.objectContaining({ vacancyId: "501", title: "Sales Lead", vacancyUrl: "https://hh.ru/vacancy/501", address: "Москва" }),
      expect.objectContaining({ vacancyId: "502", title: "Account Executive", vacancyUrl: "https://hh.ru/vacancy/502" }),
    ]);
  });

  it("confirms an employer with zero vacancies from the provider empty marker", async () => {
    const { document } = parseHTML(`<html><body>
      <a data-qa="employer-page-tabs-desktop-go-VACANCIES employer-page-tabs-desktop-active">Вакансии</a>
      <div data-qa="vacancies-empty-message">У работодателя пока нет открытых вакансий</div>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/employer/10495931?tab=VACANCIES") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "employer_vacancies", employerId: "10495931", page: 0 }));

    expect(observation).toMatchObject({
      surface: "employer_vacancies",
      completeness: "empty_confirmed",
      availabilityState: "empty",
      vacancies: [],
      diagnostics: [],
    });
  });

  it("does not turn applicant-hidden employer vacancies into a false zero", async () => {
    const { document } = parseHTML(`<html><body>
      <a data-qa="employer-page-tabs-desktop-go-VACANCIES employer-page-tabs-desktop-active">Vacancies 14</a>
      <main>You have hidden this employer's vacancies</main>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/employer/9620039?tab=VACANCIES") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "employer_vacancies", employerId: "9620039", page: 0 }));

    expect(observation).toMatchObject({
      surface: "employer_vacancies",
      completeness: "partial",
      availabilityState: "hidden_by_applicant",
      vacancies: [],
      diagnostics: ["employer_vacancies_hidden_by_applicant"],
    });
  });

  it("separates a resume-history date from adjacent employer text after DOM whitespace collapses", async () => {
    const { document } = parseHTML(`<html><body><div data-qa="resume-view-history-table-day-0">
      <span>8 июля</span><div data-qa="resume-view-history-table-company-0"><a href="/employer/99">НДК</a></div>
    </div></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(observation.surface === "resume_history" ? observation.days : []).toMatchObject([{
      dateLabel: "8 июля",
      date: expect.stringMatching(/^\d{4}-07-08T/u),
      views: [{ employerId: "99", employerName: "НДК" }],
    }]);
  });

  it("preserves every exact time from an expanded grouped resume-view row", async () => {
    const { document } = parseHTML(`<html><body><div data-qa="resume-view-history-table-day-0">
      <span>8 июля</span><div data-qa="resume-view-history-table-company-0"><a href="/employer/99">НДК</a>
        <span data-qa="resume-view-history-table-company-views-link">3 просмотра</span>
        <span data-qa="resume-view-history-table-company-views-expanded">09:15, 12:40 и 18:02</span>
      </div>
    </div></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(observation.surface === "resume_history" ? observation.days[0]?.views[0] : null).toMatchObject({
      count: 3,
      time: "09:15",
      times: ["09:15", "12:40", "18:02"],
      timeRaw: "09:15, 12:40 и 18:02",
    });
  });

  it("does not count nested company-prefixed resume-history nodes as extra views", async () => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="resume-view-history-views-text">За всё время 2 просмотра</div>
      <div data-qa="resume-view-history-table-day-0">
        <span>8 июля</span>
        <div data-qa="resume-view-history-table-company-0">
          <span data-qa="resume-view-history-table-company-logo"><img alt=""></span>
          <a data-qa="resume-view-history-table-company-name" href="/employer/99">НДК</a>
          <span data-qa="resume-view-history-table-company-views-link">2 просмотра</span>
          <span data-qa="resume-view-history-table-company-views-expanded">09:15, 12:40, 18:02</span>
        </div>
      </div>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(observation.surface === "resume_history" ? observation.days[0]?.views : []).toHaveLength(1);
    expect(observation.surface === "resume_history" ? observation.days[0]?.views[0] : null).toMatchObject({
      employerId: "99",
      employerName: "НДК",
      count: 2,
      times: ["09:15", "12:40"],
    });
  });

  it("does not call a missing resume-history table empty when all-time views prove data exists", async () => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="resume-view-history-views-text">Нет новых просмотров · За всё время 37 просмотров</div>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(observation).toMatchObject({ surface: "resume_history", completeness: "partial", newViews: 0, totalViews: 37, days: [] });
  });

  it("rejects a chat payload whose provider identity differs from the requested thread", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => response({ chat: { id: 999, messages: { hasMore: false, items: [] } }, resources: {} });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(observation).toMatchObject({ surface: "chat", status: "parse_failed", chatId: "42", messages: [] });
    expect(observation.diagnostics).toContain("chat_detail_identity_unproven");
  });

  it("opens local grouped resume-view disclosures before reading their exact times", async () => {
    const { document } = parseHTML(`<html><body><div data-qa="resume-view-history-table-day-0">
      <span>8 июля</span><div data-qa="resume-view-history-table-company-0"><a href="/employer/99">НДК</a>
        <a href="#" data-qa="resume-view-history-table-company-views-link">2 просмотра</a>
      </div>
    </div></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });
    const disclosure = document.querySelector<HTMLElement>('[data-qa="resume-view-history-table-company-views-link"]')!;
    disclosure.addEventListener("click", (event) => {
      event.preventDefault();
      const expanded = document.createElement("span");
      expanded.setAttribute("data-qa", "resume-view-history-table-company-views-expanded");
      expanded.textContent = "09:15, 12:40";
      disclosure.parentElement?.append(expanded);
    }, { once: true });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(observation.surface === "resume_history" ? observation.days[0]?.views[0]?.times : []).toEqual(["09:15", "12:40"]);
  });

  it("does not click an already expanded resume-view disclosure closed", async () => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="resume-view-history-views-text">За всё время 2 просмотра</div>
      <div data-qa="resume-view-history-table-day-0">сегодня
        <div data-qa="resume-view-history-table-company-0"><a href="/employer/9">Компания</a>
          <a href="#" data-qa="resume-view-history-table-company-views-link">2 просмотра</a>
          <span data-qa="resume-view-history-table-company-views-expanded">09:15, 12:40</span>
        </div>
      </div>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });
    const disclosure = document.querySelector<HTMLElement>('[data-qa="resume-view-history-table-company-views-link"]')!;
    let clicks = 0;
    disclosure.addEventListener("click", (event) => { event.preventDefault(); clicks += 1; });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(clicks).toBe(0);
    expect(observation.surface === "resume_history" ? observation.days[0]?.views[0]?.times : []).toEqual(["09:15", "12:40"]);
  });

  it.each([
    ["English", "8 July", "No new views, 599 all the time views", 0, 599],
    ["Kazakh", "8 шілде", "2 жаңа, барлығы 118", 2, 118],
    ["Uzbek", "8 iyul", "2 yangi, jami 118", 2, 118],
    ["Kyrgyz", "8 июль", "2 жаңы, бардыгы 118", 2, 118],
  ])("reads resume-history dates and counters in %s", async (_locale, dateLabel, summary, newViews, totalViews) => {
    const { document } = parseHTML(`<html><body>
      <div data-qa="resume-view-history-views-text">${summary}</div>
      <div data-qa="resume-view-history-table-day-0">
        <span>${dateLabel}</span>
        <div data-qa="resume-view-history-table-company-0"><a href="/employer/99">Acme</a></div>
      </div>
    </body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/resumeview/history?resumeHash=hash_1") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "resume_history", resumeHash: "hash_1" }));

    expect(observation.surface === "resume_history" ? observation : null).toMatchObject({
      newViews,
      totalViews,
      days: [{ dateLabel, date: expect.stringMatching(/^\d{4}-07-08T/u) }],
    });
  });

  it("reads the current HH negotiation card metadata without clicking its role=button container", async () => {
    const { document } = parseHTML(`<html><body><template id="HH-Lux-InitialState">${JSON.stringify({ applicantNegotiations: { pageCount: 1, topicList: [{ id: 55, vacancyId: 123, employerId: 99, chatId: 42, resumeId: 5, lastState: "VIEWED", applicantSubState: "SHOW", initialTopicType: "RESPONSE", currentTopicType: "NEGOTIATION", topicSource: "APPLICANT", availableTransitions: ["INTERVIEW", "DISCARD"], videoInterviewState: "AVAILABLE", applicantQuestionState: "REQUIRED", creationTime: "2026-07-01T10:00:00.000+03:00", lastModified: "2026-07-13T10:00:00.000+03:00", viewedByOpponent: true, hasNewMessages: false, hasText: true, hasResponseLetter: true, archived: false, conversationMessagesCount: 4, applicantStateInfo: { funnelStageKey: "SCREENING" } }] } })}</template><div data-qa="negotiations-list"><div data-qa="negotiations-item" role="button">
      <span data-qa="negotiations-tag negotiations-item-viewed">Просмотрен</span>
      <a href="/vacancy/123"><span data-qa="negotiations-item-vacancy">Head of Sales</span></a>
      <a href="/employer/99"><span data-qa="negotiations-item-company">Acme</span></a>
      <div data-qa="negotiations-item-date">сегодня</div><button data-qa="open_chat">Чат</button>
    </div></div></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/negotiations") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "negotiations" }));

    expect(observation.surface === "negotiations" ? observation.items : []).toMatchObject([{
      negotiationTopicId: "55",
      vacancyId: "123",
      vacancyUrl: "https://hh.ru/vacancy/123",
      chatId: "42",
      resumeId: "5",
      providerState: "VIEWED",
      funnelStage: "SCREENING",
      initialTopicType: "RESPONSE",
      currentTopicType: "NEGOTIATION",
      topicSource: "APPLICANT",
      availableTransitions: ["INTERVIEW", "DISCARD"],
      videoInterviewState: "AVAILABLE",
      applicantQuestionState: "REQUIRED",
      viewedByOpponent: true,
      conversationMessagesCount: 4,
    }]);
    expect(observation.diagnostics).toEqual([]);
  });

  it("records negotiation field presence so explicit false and empty provider values remain distinguishable from sparse cards", async () => {
    const state = { applicantNegotiations: { pageCount: 1, topicList: [{ id: 55, vacancyId: 123, chatId: null, availableTransitions: [], hasText: false, archived: false }] } };
    const { document } = parseHTML(`<html><body><template id="HH-Lux-InitialState">${JSON.stringify(state)}</template>
      <div data-qa="negotiations-list"><div data-qa="negotiations-item">
        <a href="/vacancy/123"><span data-qa="negotiations-item-vacancy">Role</span></a>
      </div></div></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/negotiations") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "negotiations" }));
    const item = observation.surface === "negotiations" ? observation.items[0] : undefined;

    expect(item).toMatchObject({ chatId: null, hasChat: false, availableTransitions: [], hasText: false, archived: false });
    expect(item?.fieldPresence).toMatchObject({
      negotiationTopicId: true,
      chatId: true,
      hasChat: true,
      availableTransitions: true,
      hasText: true,
      archived: true,
      employerId: false,
      employerName: false,
      actionsAvailable: false,
    });
  });

  it("refuses to attach an arbitrary topic when multiple negotiations share one vacancy", async () => {
    const state = { applicantNegotiations: { pageCount: 1, topicList: [
      { id: 55, vacancyId: 123, chatId: 42, resumeId: 5, lastState: "VIEWED" },
      { id: 56, vacancyId: 123, chatId: 43, resumeId: 6, lastState: "RESPONSE" },
    ] } };
    const { document } = parseHTML(`<html><body><template id="HH-Lux-InitialState">${JSON.stringify(state)}</template>
      <div data-qa="negotiations-list"><div data-qa="negotiations-item">
        <a href="/vacancy/123"><span data-qa="negotiations-item-vacancy">Role</span></a>
      </div></div></body></html>`);
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/negotiations") });

    const observation = await collectHhCandidateCrm(document, command({ surface: "negotiations" }));

    expect(observation).toMatchObject({ surface: "negotiations", completeness: "partial" });
    expect(observation.surface === "negotiations" ? observation.items[0] : null).toMatchObject({ vacancyId: "123", negotiationTopicId: null, chatId: null, resumeId: null });
    expect(observation.diagnostics).toContain("negotiations_topic_join_ambiguous");
  });

  it("keeps opaque provider resource identifiers without weakening chat and participant identity checks", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chats: { page: 0, pages: 1, found: 1, hasNextPage: false, items: [{
        id: 42,
        type: "NEGOTIATION",
        currentParticipantId: 7,
        unreadCount: 0,
        lastMessage: { creationTime: NOW, text: "Сообщение", participantDisplay: { name: "Рекрутер", isBot: false } },
        resources: { VACANCY: [123], UNKNOWN: ["opaque-id"] },
      }] },
      chatsDisplayInfo: { "42": { title: "Диалог", subtitle: "Компания" } },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat_index", page: 0 }), fetcher);

    expect(observation.surface === "chat_index" ? observation.chats : []).toMatchObject([{ chatId: "42", vacancyId: "123" }]);
    expect(observation.diagnostics).toEqual([]);
  });

  it.each([undefined, null, -1, 1.5, "1"])("marks an unproven chat-index total partial (%s)", async (found) => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chats: { page: 0, pages: 1, found, hasNextPage: false, items: [{
        id: 42, type: "NEGOTIATION", currentParticipantId: 7, unreadCount: 0,
        lastMessage: { creationTime: NOW, text: "Сообщение", participantDisplay: {} }, resources: {},
      }] },
      chatsDisplayInfo: {},
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat_index", page: 0 }), fetcher);

    expect(observation).toMatchObject({ surface: "chat_index", completeness: "partial", total: null });
    expect(observation.diagnostics).toContain("chat_index_total_unproven");
  });

  it("does not call a contradictory empty chat-index page authoritative", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chats: { page: 3, pages: 4, found: 57, hasNextPage: true, items: [] },
      chatsDisplayInfo: {},
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat_index", page: 3 }), fetcher);

    expect(observation).toMatchObject({ surface: "chat_index", completeness: "partial", total: 57, hasNextPage: true, chats: [] });
    expect(observation.diagnostics).toContain("chat_index_empty_state_unproven");
  });

  it("rejects a chat-index response for a different page instead of rereading page zero", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/applicant/profile/me") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chats: { page: 0, pages: 3, found: 30, hasNextPage: true, items: [{
        id: 42, type: "NEGOTIATION", currentParticipantId: 7, unreadCount: 0,
        lastMessage: { creationTime: NOW, text: "Сообщение", participantDisplay: {} }, resources: {},
      }] },
      chatsDisplayInfo: {},
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat_index", page: 2 }), fetcher);

    expect(observation).toMatchObject({ surface: "chat_index", completeness: "partial", page: 0 });
    expect(observation.diagnostics).toContain("chat_index_page_mismatch");
  });

  it("records sparse chat field presence without treating explicit false or empty values as absent", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const fetcher: HhCandidateCrmFetch = async () => response({
      chat: { id: 42, currentParticipantId: 7, unreadCount: 0, pinned: false, operations: { enabled: [] }, messages: { hasMore: false, items: [] } },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(observation).toMatchObject({ surface: "chat", completeness: "empty_confirmed", pinned: false, enabledOperations: [], writeAllowed: null });
    expect(observation.surface === "chat" ? observation.fieldPresence : {}).toMatchObject({
      unreadCount: true,
      pinned: true,
      enabledOperations: true,
      writeAllowed: false,
      participants: false,
      resourceSnapshots: false,
    });
  });

  it("caps auxiliary resource snapshots below the durable payload limit", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const vacancies = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [String(index), { description: "x".repeat(2_000) }]));
    const fetcher: HhCandidateCrmFetch = async () => response({
      chat: { id: 42, currentParticipantId: 7, unreadCount: 0, messages: { hasMore: false, items: [{ id: 1, chatId: 42, participantId: 7, creationTime: NOW, text: "ok", type: "SIMPLE", resources: {} }] } },
      resources: { vacancies },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);
    const snapshots = observation.surface === "chat" ? observation.resourceSnapshots : [];

    expect(new TextEncoder().encode(JSON.stringify(snapshots)).byteLength).toBeLessThanOrEqual(512 * 1024);
    expect(snapshots.length).toBeLessThan(400);
    expect(observation.diagnostics).toContain("chat_resource_snapshots_truncated");
    expect(observation).toMatchObject({ completeness: "complete", resourcesTruncated: true, fieldPresence: { resourceSnapshots: false } });
  });

  it("marks each bounded rich resource and the aggregate observation", async () => {
    const { document } = parseHTML("<html><body></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const oversized = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`field${index}`, index]));
    const fetcher: HhCandidateCrmFetch = async () => response({
      chat: { id: 42, currentParticipantId: 7, messages: { hasMore: false, items: [{ id: 1, creationTime: NOW, text: "ok", type: "SIMPLE", participantId: 7, resources: { ACTION: ["choice"] } }] } },
      resources: {
        participants: { "7": { type: "APPLICANT_USER", isCurrentUser: true } },
        ACTION: { choice: oversized },
      },
    });

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);
    if (observation.surface !== "chat") throw new Error("wrong surface");

    expect(observation.messages[0]).toMatchObject({
      resourcesTruncated: true,
      structuredResources: [{ kind: "ACTION", resourceId: "choice", truncated: true }],
    });
    expect(observation.resourceSnapshots).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "ACTION", resourceId: "choice", truncated: true })]));
    expect(observation).toMatchObject({ resourcesTruncated: true, historyComplete: true });
    expect(observation.diagnostics).toContain("chat_resources_truncated");
  });

  it("captures chat capabilities, resource graph, read markers, and message flags with GET-only passive calls", async () => {
    const { document } = parseHTML("<html><body><div data-qa='chatik-layout'></div></body></html>");
    Object.defineProperty(document, "location", { value: new URL("https://hh.ru/chat") });
    const calls: Array<{ url: string; method: string | undefined }> = [];
    const fetcher: HhCandidateCrmFetch = async (url, init) => {
      calls.push({ url, method: init?.method });
      return response({
        callAvailable: true,
        chatStates: {
          writeMessageState: { allowed: false, reasons: ["EMPLOYER_ONLY"], reason: "EMPLOYER_ONLY" },
          responseReminderState: { allowed: true },
          sendFileState: { allowed: false },
        },
        missingResources: { TEST_SOLUTION: ["lost-test"] },
        chat: {
          id: 42, currentParticipantId: 7, type: "NEGOTIATION", unreadCount: 2, pinned: true, notificationEnabled: false,
          writePossibility: { name: "DISABLED", writeDisabledReasons: ["ARCHIVED"] },
          operations: { enabled: ["PIN", "ARCHIVE"] }, ownerViolatesRules: false,
          ownerEmployerInfo: { id: 99, state: "OPEN" },
          lastViewedByOpponentMessageId: 70, lastViewedByCurrentUserMessageId: 71,
          onlineUntilTime: "2026-07-13T12:15:00.000Z", lastActivityTime: NOW,
          resources: { VACANCY: [123], RESUME: [5], NEGOTIATION_TOPIC: [9] },
          messages: { hasMore: false, items: [{
            id: 72, creationTime: NOW, text: "Пришлите тест", type: "SIMPLE", participantId: "10",
            canEdit: false, canDelete: true, onlyVisibleForMyType: false, hasContent: true, hidden: false,
            flags: { shouldCheckLinks: true }, workflowTransitionId: 8,
            workflowTransition: { id: 8, topicId: 9, applicantState: "INTERVIEW", declinedByApplicant: false },
            participantDisplay: { name: "Рекрутер", isBot: false }, resources: { VACANCY: [123] },
          }] },
        },
        resources: {
          participants: { "10": { type: "EMPLOYER_USER", isCurrentUser: false, display: { name: "Рекрутер" } } },
          negotiation_topics: { "9": { vacancyId: 123, resumeId: 5, currentApplicantState: "INTERVIEW" } },
          vacancies: { "123": { vacancyId: 123, name: "Head of Sales", closedForApplicants: false, workFormats: ["REMOTE", "HYBRID"] } },
          resumeHashById: { "5": "hash_5" },
        },
      });
    };

    const observation = await collectHhCandidateCrm(document, command({ surface: "chat", chatId: "42", applicantId: "7" }), fetcher);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: undefined });
    expect(calls[0]?.url).toContain("do_not_track_session_events=true");
    expect(calls[0]?.url).not.toMatch(/notify|send|upload|delete|edit/iu);
    expect(observation.surface === "chat" ? observation : null).toMatchObject({
      unreadCount: 2,
      pinned: true,
      notificationEnabled: false,
      writeAllowed: false,
      writeDisabledReasons: ["EMPLOYER_ONLY", "ARCHIVED"],
      enabledOperations: ["PIN", "ARCHIVE"],
      ownerEmployerId: "99",
      callAvailable: true,
      responseReminderAllowed: true,
      sendFileAllowed: false,
      resumeHashById: { "5": "hash_5" },
      missingResources: { TEST_SOLUTION: ["lost-test"] },
      messages: [{
        messageId: "72", workflowTransitionId: "8", workflowTopicId: "9", workflowState: "INTERVIEW",
        declinedByApplicant: false, canEdit: false, canDelete: true, hasContent: true, hidden: false, shouldCheckLinks: true,
        structuredResources: [{ kind: "VACANCY", resourceId: "123", attributes: { vacancyId: 123, name: "Head of Sales", closedForApplicants: false, "workFormats.0": "REMOTE", "workFormats.1": "HYBRID" } }],
      }],
    });
    expect(observation.surface === "chat" ? observation.resourceSnapshots : []).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "vacancies", resourceId: "123", attributes: expect.objectContaining({ vacancyId: 123, name: "Head of Sales", closedForApplicants: false }) }),
      expect.objectContaining({ kind: "negotiation_topics", resourceId: "9" }),
    ]));
  });
});

function command(payload: Pick<HhCollectCandidateCrmCommand, "surface"> & Partial<HhCollectCandidateCrmCommand>): HhCollectCandidateCrmCommand {
  return {
    commandId: HH_COMMAND_IDS.collectCandidateCrm,
    operationId: "crm_test",
    sessionId: "crm_session",
    correlationId: "crm_correlation",
    cutoffAt: "2026-06-29T00:00:00.000Z",
    ...payload,
  };
}

function response(value: unknown) {
  return { ok: true, status: 200, json: async () => value };
}

function currentChatPage() {
  return {
    chat: { id: 42, currentParticipantId: 7, type: "NEGOTIATION", resources: { VACANCY: ["123"], RESUME: ["5"], NEGOTIATION_TOPIC: ["9"] }, messages: { hasMore: true, items: [
      { id: 2, chatId: 42, creationTime: NOW, text: "Вопрос", type: "SIMPLE", participantId: "8", participantDisplay: { name: "ИИ-помощник", isBot: true }, resources: {} },
      { id: 3, chatId: 42, creationTime: "2026-07-13T12:01:00.000Z", text: "Ответ", type: "SIMPLE", participantId: "7", participantDisplay: { name: "Кандидат", isBot: false }, resources: {} },
    ] } },
    resources: {
      participants: {
        "7": { type: "APPLICANT_USER", isCurrentUser: true, display: { name: "Кандидат" } },
        "8": { type: "BOT", isCurrentUser: false, display: { name: "ИИ-помощник" } },
      },
      negotiation_topics: { "9": { vacancyId: 123, resumeId: 5, currentApplicantState: "INTERVIEW" } },
    },
  };
}

function olderChatPage() {
  return {
    chat: { id: 42, currentParticipantId: 7, type: "NEGOTIATION", resources: { NEGOTIATION_TOPIC: ["9"] }, messages: { hasMore: false, items: [
      { id: 1, chatId: 42, creationTime: "2026-07-13T11:59:00.000Z", text: "", type: "PARTICIPANT_JOINED", participantId: "10", participantDisplay: { name: "Рекрутер", isBot: false }, resources: {} },
      { id: 2, chatId: 42, creationTime: NOW, text: "Вопрос", type: "SIMPLE", participantId: "8", participantDisplay: { name: "ИИ-помощник", isBot: true }, resources: {} },
    ] } },
    resources: { participants: { "10": { type: "EMPLOYER_USER", isCurrentUser: false, display: { name: "Рекрутер" } } }, negotiation_topics: {} },
  };
}
