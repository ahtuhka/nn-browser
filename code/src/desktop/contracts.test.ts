import { describe, expect, it } from "vitest";
import {
  activateExecutionSpace,
  bindRuntimeSpace,
  emptyRegistryDocument,
  initialSpaceFocus,
  isAllowedSpaceUrl,
  nextOpenSpaceIdAfterClose,
  parseCreateAccountSpaceInput,
  parseCandidateCrmAutopilotControlInput,
  parseCandidateCrmSummaryRefreshInput,
  parseCandidateCrmResumeViewTimelineQuery,
  parseCandidateCrmVacancyEvaluationPageQuery,
  parseCandidateCrmCompanyEvaluationPageQuery,
  parseCandidateCrmCompanyActivityQuery,
  parseCandidateCrmCompanyRepresentativeMutationInput,
  parseCandidateCrmOpportunityStageEvidenceMutationInput,
  parseCandidateCrmExportKind,
  parseCandidateCrmConversationAutopilotInput,
  parseCandidateCrmOpportunityAutopilotInput,
  parseCandidateCrmReplyResolution,
  parseBrowserAction,
  parseBrowserLibraryAction,
  parseBrowserPopupPoint,
  parseBrowserTabAction,
  parseNavigationUrl,
  parsePasswordVaultAction,
  parseOperationalRosterInput,
  parseRegistryDocument,
  partitionForSpace,
  resolveOmniboxInput,
  resolveOmniboxUrlInput,
  selectVisibleSpace,
  type AccountSpace,
} from "./contracts";

const HH_ID = "8b13d6fe-1f0d-4c17-9ec8-6b37d1a91e71";
const DEEPSEEK_ID = "bcbe1b87-7d2f-48ee-bf5e-18c52da7f20e";
const NOW = "2026-07-11T08:00:00.000Z";

const spaces: AccountSpace[] = [
  { id: HH_ID, kind: "hh", label: "Рабочий HH", createdAt: NOW, lastUsedAt: NOW },
  { id: DEEPSEEK_ID, kind: "deepseek", label: "DeepSeek main", createdAt: NOW, lastUsedAt: NOW },
];

describe("desktop account-space contracts", () => {
  it("accepts only bounded keyset pages for resume-view history", () => {
    expect(parseCandidateCrmResumeViewTimelineQuery({
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-07-01T00:00:00.000Z",
      limit: 500,
      after: { occurredAt: "2026-03-01T00:00:00.000Z", eventKey: "a".repeat(64) },
    })).toEqual({
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-07-01T00:00:00.000Z",
      limit: 500,
      after: { occurredAt: "2026-03-01T00:00:00.000Z", eventKey: "a".repeat(64) },
    });
    expect(() => parseCandidateCrmResumeViewTimelineQuery({ from: "2026-07-01", to: "2026-01-01" })).toThrow("invalid_candidate_crm_resume_view_timeline_query");
    expect(() => parseCandidateCrmResumeViewTimelineQuery({ from: "2026-01-01", to: "2026-07-01", limit: 100_000 })).toThrow("invalid_candidate_crm_resume_view_timeline_query");
    expect(() => parseCandidateCrmResumeViewTimelineQuery({ from: "2026-01-01", to: "2026-07-01", after: { occurredAt: "2026-03-01", eventKey: "raw-provider-id" } })).toThrow("invalid_candidate_crm_resume_view_timeline_query");
  });

  it("accepts only bounded opaque cursors for vacancy-evaluation history", () => {
    expect(parseCandidateCrmVacancyEvaluationPageQuery({
      limit: 250,
      after: { evaluatedAt: "2026-03-01T00:00:00.000Z", evaluationId: `${HH_ID}:vacancy_evaluation:42` },
    })).toEqual({
      limit: 250,
      after: { evaluatedAt: "2026-03-01T00:00:00.000Z", evaluationId: `${HH_ID}:vacancy_evaluation:42` },
    });
    expect(parseCandidateCrmVacancyEvaluationPageQuery({})).toEqual({ limit: 250 });
    expect(() => parseCandidateCrmVacancyEvaluationPageQuery({ limit: 251 })).toThrow("invalid_candidate_crm_vacancy_evaluation_page_query");
    expect(() => parseCandidateCrmVacancyEvaluationPageQuery({ after: { evaluatedAt: "not-a-date", evaluationId: "valid" } })).toThrow("invalid_candidate_crm_vacancy_evaluation_page_query");
    expect(() => parseCandidateCrmVacancyEvaluationPageQuery({ after: { evaluatedAt: NOW, evaluationId: "bad\nkey" } })).toThrow("invalid_candidate_crm_vacancy_evaluation_page_query");
  });

  it("accepts only bounded opaque cursors for evaluation-company pages", () => {
    const input = { limit: 125, after: { evaluatedAt: "2026-03-01T00:00:00.000Z", evaluationId: `${HH_ID}:vacancy_evaluation:42` } };
    expect(parseCandidateCrmCompanyEvaluationPageQuery(input)).toEqual(input);
    expect(parseCandidateCrmCompanyEvaluationPageQuery({})).toEqual({ limit: 250 });
    expect(() => parseCandidateCrmCompanyEvaluationPageQuery({ limit: 251 })).toThrow("invalid_candidate_crm_company_evaluation_page_query");
    expect(() => parseCandidateCrmCompanyEvaluationPageQuery({ after: { evaluatedAt: NOW, evaluationId: "bad\nkey" } })).toThrow("invalid_candidate_crm_company_evaluation_page_query");
  });

  it("accepts only bounded company-activity pages", () => {
    const input = {
      companyId: `${HH_ID}:company:42`,
      limit: 200,
      after: { occurredAt: NOW, eventId: `${HH_ID}:message:chat-1:42` },
    };
    expect(parseCandidateCrmCompanyActivityQuery(input)).toEqual(input);
    expect(parseCandidateCrmCompanyActivityQuery({ companyId: input.companyId })).toEqual({ companyId: input.companyId, limit: 200 });
    expect(() => parseCandidateCrmCompanyActivityQuery({ companyId: input.companyId, limit: 501 })).toThrow("invalid_candidate_crm_company_activity_query");
    expect(() => parseCandidateCrmCompanyActivityQuery({ companyId: "bad\ncompany" })).toThrow("invalid_candidate_crm_company_activity_query");
    expect(() => parseCandidateCrmCompanyActivityQuery({ companyId: input.companyId, after: { occurredAt: NOW, eventId: "bad\nkey" } })).toThrow("invalid_candidate_crm_company_activity_query");
  });

  it("normalizes create input without accepting unexpected kinds or control characters", () => {
    expect(parseCreateAccountSpaceInput({ kind: "hh", label: "  Рабочий   HH  " })).toEqual({ kind: "hh", label: "Рабочий HH" });
    expect(() => parseCreateAccountSpaceInput({ kind: "other" })).toThrow("invalid_space_kind");
    expect(() => parseCreateAccountSpaceInput({ kind: "hh", label: "bad\nlabel" })).toThrow("invalid_space_label");
  });

  it("accepts only an exact bounded per-conversation autopilot command", () => {
    expect(parseCandidateCrmConversationAutopilotInput({ conversationId: `${HH_ID}:conversation:42`, enabled: false })).toEqual({ conversationId: `${HH_ID}:conversation:42`, enabled: false });
    expect(() => parseCandidateCrmConversationAutopilotInput({ conversationId: "chat\n42", enabled: true })).toThrow("invalid_candidate_crm_conversation_autopilot");
    expect(() => parseCandidateCrmConversationAutopilotInput({ conversationId: "chat-42", enabled: "yes" })).toThrow("invalid_candidate_crm_conversation_autopilot");
    expect(() => parseCandidateCrmConversationAutopilotInput({ conversationId: "chat-42", enabled: true, extra: true })).toThrow("invalid_candidate_crm_conversation_autopilot");
  });

  it("requires an exact explicit DeepSeek data-transfer consent whenever CRM Autopilot is enabled", () => {
    const consent = {
      schemaVersion: 1 as const,
      confirmed: true as const,
      dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"] as const,
    };
    expect(parseCandidateCrmAutopilotControlInput({ action: "pause" })).toEqual({ action: "pause" });
    expect(parseCandidateCrmAutopilotControlInput({ action: "resume" })).toEqual({ action: "resume" });
    expect(parseCandidateCrmAutopilotControlInput({ action: "set_mode", mode: "off" })).toEqual({ action: "set_mode", mode: "off" });
    expect(parseCandidateCrmAutopilotControlInput({ action: "set_mode", mode: "review", consent })).toEqual({ action: "set_mode", mode: "review", consent });
    expect(parseCandidateCrmAutopilotControlInput({ action: "set_mode", mode: "automatic", consent })).toEqual({ action: "set_mode", mode: "automatic", consent });
    expect(parseCandidateCrmAutopilotControlInput({ enabled: false })).toEqual({ action: "pause" });
    expect(parseCandidateCrmAutopilotControlInput({ enabled: true, consent })).toEqual({ action: "set_mode", mode: "review", consent });
    expect(() => parseCandidateCrmAutopilotControlInput(true)).toThrow("invalid_candidate_crm_autopilot_control");
    expect(() => parseCandidateCrmAutopilotControlInput({ enabled: true })).toThrow("invalid_candidate_crm_autopilot_control");
    expect(() => parseCandidateCrmAutopilotControlInput({ enabled: true, consent: { ...consent, confirmed: false } })).toThrow("invalid_candidate_crm_autopilot_control");
    expect(() => parseCandidateCrmAutopilotControlInput({ enabled: true, consent: { ...consent, dataCategories: ["candidate_profile"] } })).toThrow("invalid_candidate_crm_autopilot_control");
    expect(() => parseCandidateCrmAutopilotControlInput({ enabled: false, consent })).toThrow("invalid_candidate_crm_autopilot_control");
    expect(() => parseCandidateCrmAutopilotControlInput({ action: "set_mode", mode: "off", consent })).toThrow("invalid_candidate_crm_autopilot_control");
    expect(() => parseCandidateCrmAutopilotControlInput({ action: "set_mode", mode: "automatic" })).toThrow("invalid_candidate_crm_autopilot_control");
  });

  it("keeps a one-shot CRM summary request separate from Autopilot arming", () => {
    const consent = {
      schemaVersion: 1 as const,
      confirmed: true as const,
      dataCategories: ["candidate_profile", "vacancy_and_company", "conversation_and_questionnaire"] as const,
    };
    expect(parseCandidateCrmSummaryRefreshInput({ useStoredConsent: true })).toEqual({ useStoredConsent: true });
    expect(parseCandidateCrmSummaryRefreshInput({ consent })).toEqual({ consent });
    expect(() => parseCandidateCrmSummaryRefreshInput(true)).toThrow("invalid_candidate_crm_summary_refresh");
    expect(() => parseCandidateCrmSummaryRefreshInput({ useStoredConsent: false })).toThrow("invalid_candidate_crm_summary_refresh");
    expect(() => parseCandidateCrmSummaryRefreshInput({ useStoredConsent: true, consent })).toThrow("invalid_candidate_crm_summary_refresh");
    expect(() => parseCandidateCrmSummaryRefreshInput({ consent: { ...consent, dataCategories: ["candidate_profile"] } })).toThrow("invalid_candidate_crm_summary_refresh");
  });

  it("accepts only bounded manual company representatives", () => {
    expect(parseCandidateCrmCompanyRepresentativeMutationInput({ accountSpaceId: HH_ID, employerId: "3776", action: "upsert", name: "  Анна   Иванова ", role: "HRD", contacts: "anna@example.com" })).toEqual({ accountSpaceId: HH_ID, employerId: "3776", action: "upsert", name: "Анна Иванова", role: "HRD", contacts: "anna@example.com" });
    expect(parseCandidateCrmCompanyRepresentativeMutationInput({ accountSpaceId: HH_ID, employerId: "3776", action: "delete", representativeId: "manual-1" })).toEqual({ accountSpaceId: HH_ID, employerId: "3776", action: "delete", representativeId: "manual-1" });
    expect(() => parseCandidateCrmCompanyRepresentativeMutationInput({ accountSpaceId: HH_ID, employerId: "3776", action: "upsert", name: "", role: "HRD", contacts: "" })).toThrow("invalid_candidate_crm_company_representative");
    expect(() => parseCandidateCrmCompanyRepresentativeMutationInput({ accountSpaceId: HH_ID, employerId: "3776", action: "delete", representativeId: "x", extra: true })).toThrow("invalid_candidate_crm_company_representative");
  });

  it("accepts reversible user stages and requires versioned evidence for AI stages", () => {
    expect(parseCandidateCrmOpportunityStageEvidenceMutationInput({
      accountSpaceId: HH_ID, vacancyId: "3776", stage: "negotiations", source: "user", action: "set",
    })).toEqual({
      accountSpaceId: HH_ID, vacancyId: "3776", stage: "negotiations", source: "user", action: "set",
    });
    expect(parseCandidateCrmOpportunityStageEvidenceMutationInput({
      accountSpaceId: HH_ID,
      vacancyId: "3776",
      stage: "offer",
      source: "ai",
      action: "set",
      evidenceRefs: ["message:42"],
      classifier: { model: "deepseek-chat", promptVersion: "crm-stage-v1", taxonomyVersion: "hiring-stage-v1" },
    })).toMatchObject({ stage: "offer", source: "ai", action: "set", evidenceRefs: ["message:42"] });
    expect(parseCandidateCrmOpportunityStageEvidenceMutationInput({
      accountSpaceId: HH_ID, vacancyId: "3776", stage: "offer", source: "ai", action: "clear",
    })).toEqual({
      accountSpaceId: HH_ID, vacancyId: "3776", stage: "offer", source: "ai", action: "clear",
    });
    expect(() => parseCandidateCrmOpportunityStageEvidenceMutationInput({
      accountSpaceId: HH_ID, vacancyId: "3776", stage: "offer", source: "ai", action: "set",
    })).toThrow("invalid_candidate_crm_opportunity_stage_evidence");
    expect(() => parseCandidateCrmOpportunityStageEvidenceMutationInput({
      accountSpaceId: HH_ID, vacancyId: "not-hh", stage: "offer", source: "user", action: "set",
    })).toThrow("invalid_candidate_crm_opportunity_stage_evidence");
  });

  it("accepts only an exact bounded per-opportunity autopilot command", () => {
    const opportunityId = `${HH_ID}:opportunity:vacancy-42`;
    expect(parseCandidateCrmOpportunityAutopilotInput({ opportunityId, enabled: false })).toEqual({ opportunityId, enabled: false });
    expect(() => parseCandidateCrmOpportunityAutopilotInput({ opportunityId: "vacancy\n42", enabled: true })).toThrow("invalid_candidate_crm_opportunity_autopilot");
    expect(() => parseCandidateCrmOpportunityAutopilotInput({ opportunityId, enabled: "yes" })).toThrow("invalid_candidate_crm_opportunity_autopilot");
    expect(() => parseCandidateCrmOpportunityAutopilotInput({ opportunityId, enabled: true, extra: true })).toThrow("invalid_candidate_crm_opportunity_autopilot");
  });

  it("binds reply approval to one exact sha256 action hash", () => {
    const taskId = `chat_reply_${"a".repeat(24)}`;
    const actionHash = `sha256:${"b".repeat(64)}`;
    expect(parseCandidateCrmReplyResolution({ taskId, action: "approve", actionHash })).toEqual({ taskId, action: "approve", actionHash });
    expect(parseCandidateCrmReplyResolution({ taskId, action: "recheck" })).toEqual({ taskId, action: "recheck" });
    expect(() => parseCandidateCrmReplyResolution({ taskId, action: "approve" })).toThrow("invalid_candidate_crm_reply_resolution");
    expect(() => parseCandidateCrmReplyResolution({ taskId, action: "approve", actionHash: "sha256:short" })).toThrow("invalid_candidate_crm_reply_resolution");
    expect(() => parseCandidateCrmReplyResolution({ taskId, action: "dismiss", actionHash })).toThrow("invalid_candidate_crm_reply_resolution");
  });

  it("accepts only the two explicit Candidate CRM export surfaces", () => {
    expect(parseCandidateCrmExportKind("personal_archive")).toBe("personal_archive");
    expect(parseCandidateCrmExportKind("support_bundle")).toBe("support_bundle");
    expect(() => parseCandidateCrmExportKind("raw_store")).toThrow("invalid_candidate_crm_export_kind");
    expect(() => parseCandidateCrmExportKind({ kind: "personal_archive" })).toThrow("invalid_candidate_crm_export_kind");
  });

  it("derives a stable persistent partition only from a UUID", () => {
    expect(partitionForSpace(HH_ID)).toBe(`persist:nn-space-${HH_ID}`);
    expect(() => partitionForSpace("../../Default")).toThrow("invalid_space_id");
  });

  it("selects the right tab, then the left tab, after closing", () => {
    expect(nextOpenSpaceIdAfterClose([HH_ID, DEEPSEEK_ID], HH_ID)).toBe(DEEPSEEK_ID);
    expect(nextOpenSpaceIdAfterClose([HH_ID, DEEPSEEK_ID], DEEPSEEK_ID)).toBe(HH_ID);
    expect(nextOpenSpaceIdAfterClose([HH_ID], HH_ID)).toBeNull();
  });

  it("allows credential-free HTTP(S) navigation inside any Account Space", () => {
    expect(isAllowedSpaceUrl("https://accounts.example.com/oauth/authorize")).toBe(true);
    expect(isAllowedSpaceUrl("http://127.0.0.1:8484/oauth/callback")).toBe(true);
    expect(isAllowedSpaceUrl("https://example.com:8443/path")).toBe(true);
    expect(isAllowedSpaceUrl("https://user:secret@example.com/")).toBe(false);
    expect(isAllowedSpaceUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedSpaceUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedSpaceUrl("data:text/html,unsafe")).toBe(false);
  });

  it("accepts only bounded credential-free HTTP(S) omnibox URLs", () => {
    expect(parseNavigationUrl("https://hh.ru/vacancy/1")).toBe("https://hh.ru/vacancy/1");
    expect(parseNavigationUrl("http://127.0.0.1:8484/oauth/callback")).toBe("http://127.0.0.1:8484/oauth/callback");
    expect(() => parseNavigationUrl("https://user:secret@hh.ru/")).toThrow("invalid_navigation_url");
    expect(() => parseNavigationUrl("file:///etc/passwd")).toThrow("invalid_navigation_url");
    expect(() => parseNavigationUrl("javascript:alert(1)")).toThrow("invalid_navigation_url");
    expect(() => parseNavigationUrl(`https://hh.ru/${"x".repeat(2_048)}`)).toThrow("invalid_navigation_url");
  });

  it("resolves familiar omnibox input as either a URL or a web search", () => {
    expect(resolveOmniboxInput("hh.ru/vacancies")).toBe("https://hh.ru/vacancies");
    expect(resolveOmniboxInput("http://127.0.0.1:8484/oauth/callback")).toBe("http://127.0.0.1:8484/oauth/callback");
    expect(resolveOmniboxInput("localhost:3000/login")).toBe("http://localhost:3000/login");
    expect(resolveOmniboxInput("example.com:8080/login")).toBe("https://example.com:8080/login");
    expect(resolveOmniboxInput("192.168.1.25:8080/login")).toBe("http://192.168.1.25:8080/login");
    expect(resolveOmniboxInput("react разработчик удалённо")).toBe("https://www.google.com/search?q=react+%D1%80%D0%B0%D0%B7%D1%80%D0%B0%D0%B1%D0%BE%D1%82%D1%87%D0%B8%D0%BA+%D1%83%D0%B4%D0%B0%D0%BB%D1%91%D0%BD%D0%BD%D0%BE");
    expect(resolveOmniboxInput("https://user:secret@example.com/")).toBeNull();
    expect(resolveOmniboxInput("javascript:alert(1)")).toBeNull();
    expect(resolveOmniboxInput("   ")).toBeNull();
  });

  it("recognizes clipboard navigation without treating plain text as a URL", () => {
    expect(resolveOmniboxUrlInput(" hh.ru/vacancies ")).toBe("https://hh.ru/vacancies");
    expect(resolveOmniboxUrlInput("https://accounts.google.com/ServiceLogin")).toBe("https://accounts.google.com/ServiceLogin");
    expect(resolveOmniboxUrlInput("react разработчик удалённо")).toBeNull();
    expect(resolveOmniboxUrlInput("javascript:alert(1)")).toBeNull();
    expect(resolveOmniboxUrlInput("https://user:secret@example.com/")).toBeNull();
  });

  it("accepts only bounded native-menu anchor coordinates", () => {
    expect(parseBrowserPopupPoint({ x: 120.4, y: 80.6 })).toEqual({ x: 120, y: 81 });
    expect(() => parseBrowserPopupPoint({ x: -1, y: 10 })).toThrow("invalid_browser_bounds");
    expect(() => parseBrowserPopupPoint({ x: 10, y: Number.NaN })).toThrow("invalid_browser_bounds");
  });

  it("accepts only explicit bounded browser-tab actions", () => {
    expect(parseBrowserTabAction({ type: "select", tabId: HH_ID })).toEqual({ type: "select", tabId: HH_ID });
    expect(parseBrowserTabAction({ type: "select-contents", webContentsId: 42 })).toEqual({ type: "select-contents", webContentsId: 42 });
    expect(parseBrowserTabAction({ type: "new", spaceId: HH_ID, url: "https://hh.ru/vacancy/1", background: true })).toEqual({
      type: "new",
      spaceId: HH_ID,
      url: "https://hh.ru/vacancy/1",
      background: true,
    });
    expect(parseBrowserTabAction({ type: "reopen" })).toEqual({ type: "reopen" });
    expect(parseBrowserTabAction({ type: "move", tabId: HH_ID, toIndex: 2 })).toEqual({ type: "move", tabId: HH_ID, toIndex: 2 });
    expect(() => parseBrowserTabAction({ type: "new", spaceId: HH_ID, url: "file:///etc/passwd" })).toThrow("invalid_browser_tab_action");
    expect(() => parseBrowserTabAction({ type: "move", tabId: HH_ID, toIndex: -1 })).toThrow("invalid_browser_tab_action");
    expect(() => parseBrowserTabAction({ type: "select-contents", webContentsId: 0 })).toThrow("invalid_browser_tab_action");
  });

  it("accepts only bounded browser actions at the IPC boundary", () => {
    expect(parseBrowserAction({ type: "zoom", direction: "in" })).toEqual({ type: "zoom", direction: "in" });
    expect(parseBrowserAction({ type: "find", query: "вакансия", forward: false, findNext: true })).toEqual({ type: "find", query: "вакансия", forward: false, findNext: true });
    expect(parseBrowserAction({ type: "history", index: 2 })).toEqual({ type: "history", index: 2 });
    expect(parseBrowserAction({ type: "theme", source: "dark" })).toEqual({ type: "theme", source: "dark" });
    expect(parseBrowserAction({ type: "screenshot" })).toEqual({ type: "screenshot" });
    expect(parseBrowserAction({ type: "fullscreen" })).toEqual({ type: "fullscreen" });
    expect(() => parseBrowserAction({ type: "find", query: "" })).toThrow("invalid_browser_action");
    expect(() => parseBrowserAction({ type: "history", index: -1 })).toThrow("invalid_browser_action");
    expect(() => parseBrowserAction({ type: "theme", source: "neon" })).toThrow("invalid_browser_action");
  });

  it("accepts only explicit browser-library actions at the IPC boundary", () => {
    expect(parseBrowserLibraryAction({ type: "list", section: "history", query: "hh", offset: 0, limit: 50 })).toEqual({ type: "list", section: "history", query: "hh", offset: 0, limit: 50 });
    expect(() => parseBrowserLibraryAction({ type: "list" })).toThrow("invalid_browser_library_action");
    expect(parseBrowserLibraryAction({ type: "toggle-bookmark" })).toEqual({ type: "toggle-bookmark" });
    expect(parseBrowserLibraryAction({ type: "remove-history", visitId: HH_ID })).toEqual({ type: "remove-history", visitId: HH_ID });
    expect(parseBrowserLibraryAction({ type: "download", downloadId: HH_ID, action: "pause" })).toEqual({ type: "download", downloadId: HH_ID, action: "pause" });
    expect(parseBrowserLibraryAction({ type: "show-download", downloadId: DEEPSEEK_ID })).toEqual({ type: "show-download", downloadId: DEEPSEEK_ID });
    expect(() => parseBrowserLibraryAction({ type: "download", downloadId: HH_ID, action: "execute" })).toThrow("invalid_browser_library_action");
    expect(() => parseBrowserLibraryAction({ type: "remove-bookmark", bookmarkId: "../../Default" })).toThrow("invalid_space_id");
  });

  it("accepts bounded password vault actions without normalizing the secret", () => {
    expect(parsePasswordVaultAction({ type: "list" })).toEqual({ type: "list" });
    expect(parsePasswordVaultAction({ type: "save", username: "  user@example.com ", password: "a strong secret" })).toEqual({
      type: "save",
      username: "user@example.com",
      password: "a strong secret",
    });
    expect(parsePasswordVaultAction({ type: "fill", credentialId: HH_ID })).toEqual({ type: "fill", credentialId: HH_ID });
    expect(() => parsePasswordVaultAction({ type: "save", username: "", password: "secret" })).toThrow("invalid_password_vault_action");
    expect(() => parsePasswordVaultAction({ type: "save", username: "user", password: "" })).toThrow("invalid_password_vault_action");
  });

  it("keeps visible selection independent from background execution", () => {
    const initial = initialSpaceFocus({ ...emptyRegistryDocument(), spaces });
    const selected = selectVisibleSpace(initial, HH_ID, spaces);
    const bound = bindRuntimeSpace(selected, { kind: "deepseek", spaceId: DEEPSEEK_ID }, spaces);
    const executing = activateExecutionSpace(bound, DEEPSEEK_ID, spaces);

    expect(executing.selectedSpaceId).toBe(HH_ID);
    expect(executing.executionSpaceId).toBe(DEEPSEEK_ID);
    expect(executing.deepseekSpaceId).toBe(DEEPSEEK_ID);
    expect(() => activateExecutionSpace(executing, HH_ID, spaces)).toThrow("browser_execution_busy");
  });

  it("rejects corrupt or cross-kind persisted bindings instead of silently mixing cookies", () => {
    expect(parseRegistryDocument({ schemaVersion: 1, spaces, runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID } }).spaces).toEqual(spaces);
    expect(() => parseRegistryDocument({ schemaVersion: 1, spaces, runtimeBindings: { hhSpaceId: DEEPSEEK_ID, deepseekSpaceId: null } })).toThrow("space_binding_kind_mismatch");
    expect(() => parseRegistryDocument({ schemaVersion: 1, spaces: [...spaces, spaces[0]], runtimeBindings: { hhSpaceId: null, deepseekSpaceId: null } })).toThrow("duplicate_space_id");
  });

  it("migrates singleton v1 bindings into the operational roster", () => {
    expect(parseRegistryDocument({
      schemaVersion: 1,
      spaces,
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    })).toEqual({
      schemaVersion: 2,
      spaces,
      operationalRoster: { hhSpaceIds: [HH_ID], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {},
      hhSubjectBySpaceId: {},
    });
  });

  it("persists DeepSeek login and cooldown health only for live DeepSeek spaces", () => {
    const changedAt = "2026-07-13T12:00:00.000Z";
    const retryAt = "2026-07-13T13:00:00.000Z";

    expect(parseRegistryDocument({
      schemaVersion: 2,
      spaces,
      operationalRoster: { hhSpaceIds: [HH_ID], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
      deepSeekHealthBySpaceId: {
        [DEEPSEEK_ID]: { state: "cooldown", reason: "provider_blocker", changedAt, retryAt, lastReadyAt: changedAt },
        [HH_ID]: { state: "login_required", reason: "login_gate", changedAt },
        "25798e0e-8c86-4a8a-8dfa-b727c9e7e911": { state: "login_required", reason: "login_gate", changedAt },
      },
    }).deepSeekHealthBySpaceId).toEqual({
      [DEEPSEEK_ID]: { state: "cooldown", reason: "provider_blocker", changedAt, retryAt, lastReadyAt: changedAt },
    });
  });

  it("accepts a many-account roster and rejects duplicates, missing spaces, and cross-kind ids", () => {
    const secondDeepSeekId = "25798e0e-8c86-4a8a-8dfa-b727c9e7e911";
    const manySpaces: AccountSpace[] = [...spaces, { id: secondDeepSeekId, kind: "deepseek", label: "DeepSeek reserve", createdAt: NOW, lastUsedAt: NOW }];

    expect(parseOperationalRosterInput({ hhSpaceIds: [HH_ID], deepseekSpaceIds: [DEEPSEEK_ID, secondDeepSeekId] }, manySpaces)).toEqual({
      hhSpaceIds: [HH_ID],
      deepseekSpaceIds: [DEEPSEEK_ID, secondDeepSeekId],
    });
    expect(() => parseOperationalRosterInput({ hhSpaceIds: [HH_ID], deepseekSpaceIds: [DEEPSEEK_ID, DEEPSEEK_ID] }, manySpaces)).toThrow("duplicate_roster_space_id");
    expect(() => parseOperationalRosterInput({ hhSpaceIds: [DEEPSEEK_ID], deepseekSpaceIds: [] }, manySpaces)).toThrow("space_roster_kind_mismatch");
    expect(() => parseOperationalRosterInput({ hhSpaceIds: [], deepseekSpaceIds: ["1c7aa31f-11c0-4f45-8739-2de8f6f8507e"] }, manySpaces)).toThrow("space_not_found");
  });

  it("requires a valid operational roster in schema v2", () => {
    expect(parseRegistryDocument({
      schemaVersion: 2,
      spaces,
      operationalRoster: { hhSpaceIds: [HH_ID], deepseekSpaceIds: [DEEPSEEK_ID] },
      runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID },
    }).schemaVersion).toBe(2);
    expect(() => parseRegistryDocument({ schemaVersion: 2, spaces, runtimeBindings: { hhSpaceId: HH_ID, deepseekSpaceId: DEEPSEEK_ID } })).toThrow("invalid_input");
  });
});
