import { describe, expect, it } from "vitest";
import { CandidateCrmSourceOutcomeLedger } from "./candidateCrmSourceOutcomes";

const BASE = {
  schemaVersion: 2 as const,
  observationName: "candidate_crm_observed" as const,
  status: "ready" as const,
  observedAt: "2026-07-22T10:00:01.000Z",
  url: "https://hh.ru/applicant/negotiations",
  diagnostics: [] as string[],
};

describe("CandidateCrmSourceOutcomeLedger", () => {
  it("keeps a successful zero-row source distinct from a failed source", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");
    ledger.observe("hh-1", {
      ...BASE,
      surface: "negotiations",
      completeness: "empty_confirmed",
      filter: null,
      providerStateFilter: null,
      listRootFound: true,
      emptyStateText: "Пока ничего нет",
      tabs: [],
      page: 0,
      pageCount: 1,
      nextPageUrl: null,
      items: [],
    }, []);
    ledger.fail("hh-1", "chat_index", "candidate_crm_chat_index_failed");

    expect(ledger.snapshot()).toMatchObject([
      { surface: "chat_index", status: "failed", failureKind: "parse_failed", attempts: 1, observedRows: 0, durableEntities: 0 },
      { surface: "negotiations", status: "empty_confirmed", failureKind: null, attempts: 1, observedRows: 0, durableEntities: 0 },
    ]);
  });

  it("aggregates pages and counts unique durable entity keys", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");
    const observation = {
      ...BASE,
      surface: "chat_index" as const,
      completeness: "complete" as const,
      page: 0,
      pageCount: 2,
      total: 1,
      hasNextPage: true,
      chats: [{ chatId: "1", conversationType: "vacancy", currentParticipantId: "7", title: null, subtitle: null, unreadCount: 0, lastMessageAt: null, lastMessageText: null, vacancyId: null, resumeId: null, negotiationTopicId: null, hasAutomationSignal: false }],
    };
    const entity = { entityKey: "hh-1:chat_summary:1", entityType: "chat_summary" as const, accountSpaceId: "hh-1", observedAt: BASE.observedAt, payload: {} };
    ledger.observe("hh-1", observation, [entity]);
    ledger.observe("hh-1", { ...observation, page: 1, hasNextPage: false }, [entity]);

    expect(ledger.snapshot()).toMatchObject([{ surface: "chat_index", status: "complete", attempts: 2, observedRows: 2, durableEntities: 1 }]);
  });

  it("turns an observed source error into partial and an unobserved source error into failed", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");
    ledger.observe("hh-1", {
      ...BASE,
      surface: "negotiations",
      completeness: "complete",
      filter: null,
      providerStateFilter: null,
      listRootFound: true,
      emptyStateText: null,
      tabs: [],
      page: 0,
      pageCount: 2,
      nextPageUrl: "https://hh.ru/applicant/negotiations?page=1",
      items: [],
    }, []);
    ledger.recordSerializedError("hh-1|negotiations|candidate_crm_page_agent_failed");
    ledger.recordSerializedError("hh-1|profile|candidate_crm_hh_login_required");
    ledger.recordSerializedError("hh-1|network|err_name_not_resolved");

    expect(ledger.snapshot()).toMatchObject([
      { surface: "negotiations", status: "partial", failureKind: "parse_failed", attempts: 1, diagnostics: ["candidate_crm_page_agent_failed"] },
      { surface: "profile", status: "failed", failureKind: "login_required", attempts: 1, diagnostics: ["candidate_crm_hh_login_required"] },
    ]);
  });

  it("classifies provider blockers separately from network and parser failures", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");
    ledger.fail("hh-1", "profile", "candidate_crm_hh_captcha");
    ledger.fail("hh-1", "resumes", "err_name_not_resolved");
    ledger.fail("hh-1", "chat", "candidate_crm_hh_unavailable");

    expect(ledger.snapshot()).toEqual(expect.arrayContaining([
      expect.objectContaining({ surface: "profile", failureKind: "captcha" }),
      expect.objectContaining({ surface: "resumes", failureKind: "network" }),
      expect.objectContaining({ surface: "chat", failureKind: "unavailable" }),
    ]));
  });

  it("records bounded background continuation as partial work, not a parser failure", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");

    ledger.defer("hh-1", "chat", "candidate_crm_quiet_chat_backfill_backlog");

    expect(ledger.snapshot()).toMatchObject([{
      surface: "chat",
      status: "partial",
      failureKind: null,
      attempts: 0,
      diagnostics: ["candidate_crm_quiet_chat_backfill_backlog"],
    }]);
  });

  it("does not let a continuation overwrite a real source failure", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");
    ledger.fail("hh-1", "chat", "candidate_crm_hh_captcha");

    ledger.defer("hh-1", "chat", "candidate_crm_quiet_chat_backfill_backlog");

    expect(ledger.snapshot()).toMatchObject([{
      surface: "chat",
      status: "failed",
      failureKind: "captcha",
      attempts: 1,
      diagnostics: ["candidate_crm_hh_captcha", "candidate_crm_quiet_chat_backfill_backlog"],
    }]);
  });

  it("keeps the strongest blocker when later thread failures are weaker", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");
    ledger.fail("hh-1", "chat", "candidate_crm_hh_captcha");
    ledger.fail("hh-1", "chat", "candidate_crm_chat_parse_failed");

    expect(ledger.snapshot()).toMatchObject([{
      surface: "chat",
      status: "failed",
      failureKind: "captcha",
      attempts: 2,
    }]);
  });

  it("can confirm an empty detail surface from an authoritative empty index", () => {
    const ledger = new CandidateCrmSourceOutcomeLedger("2026-07-22T10:00:00.000Z");

    ledger.confirmEmpty("hh-1", "chat", "2026-07-22T10:00:02.000Z");

    expect(ledger.snapshot()).toMatchObject([{
      surface: "chat",
      status: "empty_confirmed",
      failureKind: null,
      attempts: 0,
      observedAt: "2026-07-22T10:00:02.000Z",
      diagnostics: [],
    }]);
  });
});
