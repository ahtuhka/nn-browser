import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { runHhContentBridgeJob } from "./runHhPageAgentJob";
import type { BridgeJobEnvelope } from "../../runtime/contracts/BridgeJobEnvelope";
import type { HhCollectSearchPageCommand, HhConfirmPostClickEvidenceCommand, HhExecuteResponseFlowCommand, HhFillNativeTestAnswersCommand, HhRaiseResumeCommand, HhReadNativeTestCommand, HhScanResumesCommand, HhScrapeVacancyCommand, HhSubmitResponseAttemptCommand } from "../../adapters/hh/contracts/hhCommands";
import type { HhSearchPageObservation, HhVacancyObservation } from "../../adapters/hh/contracts/hhObservations";
import type { HhResumeInventoryObservation } from "../../adapters/hh/resume/HhResumeInventoryObservation";
import type { HhResumeUpkeepObservation } from "../../adapters/hh/resume/HhResumeUpkeepObservation";
import type { HhResponseFlowObservation } from "../../adapters/hh/response/HhResponseFlowObservation";
import type { HhSubmitAttemptObservation } from "../../adapters/hh/submit/HhSubmitAttemptObservation";
import type { HhNativeTestObservation } from "../../adapters/hh/page-recognition/response-fill/readHhNativeTest";
import type { HhNativeTestFillObservation } from "../../adapters/hh/page-recognition/response-fill/fillHhNativeTestAnswers";
import { readHhResponseMatrix, responseFormSnapshotRef } from "../../adapters/hh/page-recognition/response/readHhResponseMatrix";
import { executeHhResponseFlow } from "../../adapters/hh/page-recognition/submit/executeHhResponseFlow";
import { confirmHhPostClickEvidence } from "../../adapters/hh/page-recognition/submit/confirmHhPostClickEvidence";
import { raiseHhResumes } from "../../adapters/hh/page-recognition/resume/raiseHhResumes";

describe("hh content script bridge", () => {
  it("reads a saved hh.ru search fixture through the bridge job handler", async () => {
    const fixtureHtml = readFixtureHtml("hh_search_results_with_next_page");
    const { document } = parseHTML(fixtureHtml);
    const command: HhCollectSearchPageCommand = {
      commandId: "hh.collect_search_page",
      operationId: "op_fixture_content_bridge_search",
      sessionId: "session_fixture_content_bridge",
      correlationId: "corr_fixture_content_bridge",
      sourceId: "source_fixture_content_bridge",
      sourceAttributionKey: "source_fixture_content_bridge",
      url: "https://hh.ru/search/vacancy",
    };
    const envelope: BridgeJobEnvelope<HhCollectSearchPageCommand> = {
      bridgeJobId: "bridge_fixture_content_search",
      sessionId: command.sessionId,
      correlationId: command.correlationId,
      commandId: command.commandId,
      tabId: 1,
      executionWorld: "isolated",
      frameMetadata: { tabId: 1, executionWorld: "isolated" },
      timeoutMs: 30000,
      cancellation: { cancellationKey: command.operationId },
      attempt: 1,
      diagnostics: { target: "hh" },
      payload: command,
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    const result = await runHhContentBridgeJob(envelope, document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhSearchPageObservation;
    expect(observation.normalizedPageUrl).toBe("https://hh.ru/search/vacancy");
    expect(observation.queueCandidates?.length).toBeGreaterThan(0);
    expect(result.adapterCommandResult.diagnostics.notes?.some((note) => note.startsWith("search_hydration:"))).toBe(true);
  });

  it("reads the saved hh.ru applicant resume fixture through scan_resumes bridge", async () => {
    const fixtureHtml = readFixtureHtml("HH_FAILED_TO_PARSE_RESUMES/1");
    const { document } = parseHTML(fixtureHtml);
    const command: HhScanResumesCommand = {
      commandId: "hh.scan_resumes",
      operationId: "op_fixture_content_bridge_resumes",
      sessionId: "session_fixture_content_bridge",
      correlationId: "corr_fixture_content_bridge",
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResumeInventoryObservation;
    expect(observation.pageKind).toBe("resume_inventory");
    expect(observation.totalCount).toBe(1);
    expect(observation.usableForResponseCount).toBe(1);
    expect(observation.resumeOptions[0]).toMatchObject({
      resumeId: "32178d01ff0fccf8a40039ed1f693947547873",
      title: "AI-native Sales Leader / Outreach Expert / GTM Engineer",
      usabilityState: "usable_for_response",
      upkeepState: "raise_available",
    });
  });

  it("raises only active resume upkeep controls and skips cooldown/service controls", async () => {
    const { document } = parseHTML(`
      <main>
        <section data-qa="resume" data-resume-id="resume_active">
          <a data-qa="resume-card-link-resume_active" href="https://hh.ru/resume/resume_active"><span data-qa="resume-title">Active resume</span></a>
          <button type="button" data-qa="resume-update-button">Поднять в поиске</button>
          <button type="button" data-qa="resume-recommendations__button_promoteResume">Поднять автоматически</button>
        </section>
        <section data-qa="resume" data-resume-id="resume_cooldown">
          <a data-qa="resume-card-link-resume_cooldown" href="https://hh.ru/resume/resume_cooldown"><span data-qa="resume-title">Cooldown resume</span></a>
          <p>Поднять в 12:30</p>
        </section>
      </main>
    `);
    const activeButton = document.querySelector<HTMLElement>('[data-resume-id="resume_active"] [data-qa="resume-update-button"]');
    const serviceButton = document.querySelector<HTMLElement>('[data-qa="resume-recommendations__button_promoteResume"]');
    activeButton?.addEventListener("click", () => activeButton.setAttribute("data-clicked", "yes"));
    serviceButton?.addEventListener("click", () => serviceButton.setAttribute("data-clicked", "yes"));
    const command: HhRaiseResumeCommand = {
      commandId: "hh.raise_resume",
      operationId: "op_fixture_content_bridge_raise_resume",
      sessionId: "session_fixture_content_bridge",
      correlationId: "corr_fixture_content_bridge",
      scope: "all",
      settleAfterClickMs: 0,
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResumeUpkeepObservation;
    expect(activeButton?.getAttribute("data-clicked")).toBe("yes");
    expect(serviceButton?.getAttribute("data-clicked")).toBeNull();
    expect(observation.raisedCount).toBe(1);
    expect(observation.cooldownSkippedCount).toBe(1);
    expect(observation.actions.map((action) => action.outcome)).toEqual(["raised", "cooldown"]);
  });

  it("stops a resume raise series before the next click when user control is cancelled", async () => {
    const { document } = parseHTML(`
      <main>
        <section data-qa="resume" data-resume-id="resume_1"><a data-qa="resume-card-link-resume_1" href="https://hh.ru/resume/resume_1">One</a><button data-qa="resume-update-button">Поднять в поиске</button></section>
        <section data-qa="resume" data-resume-id="resume_2"><a data-qa="resume-card-link-resume_2" href="https://hh.ru/resume/resume_2">Two</a><button data-qa="resume-update-button">Поднять в поиске</button></section>
      </main>
    `);
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-qa="resume-update-button"]'));
    let cancelled = false;
    buttons[0]?.addEventListener("click", () => { cancelled = true; });
    buttons[1]?.addEventListener("click", () => { buttons[1]?.setAttribute("data-clicked", "yes"); });
    const command: HhRaiseResumeCommand = {
      commandId: "hh.raise_resume",
      operationId: "op_cancel_raise_series",
      sessionId: "session_cancel_raise_series",
      correlationId: "corr_cancel_raise_series",
      scope: "all",
      settleAfterClickMs: 0,
    };

    await expect(raiseHhResumes(document, command, () => {
      if (cancelled) throw new Error("user_control_cancelled_bridge_job");
    })).rejects.toThrow("user_control_cancelled_bridge_job");
    expect(buttons[1]?.getAttribute("data-clicked")).toBeNull();
  });

  it("records a blocked resume upkeep observation on non-inventory pages without resume cards", async () => {
    const { document } = parseHTML("<main><h1>Войдите, чтобы продолжить</h1></main>");
    const command: HhRaiseResumeCommand = {
      commandId: "hh.raise_resume",
      operationId: "op_fixture_content_bridge_raise_blocked",
      sessionId: "session_fixture_content_bridge",
      correlationId: "corr_fixture_content_bridge",
      scope: "all",
      settleAfterClickMs: 0,
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResumeUpkeepObservation;
    expect(observation.observationName).toBe("resume_upkeep_blocked");
    expect(observation.diagnosticCount).toBe(1);
  });

  it("reads saved hh.ru native-test response fixtures through the bridge", async () => {
    const fixtureFolders = [
      "HH_TEST/1",
      "HH_TEST/2",
      "HH_TEST/3",
      "hh_native_test_radio_options/radio and multiple choice",
      "hh_native_test_radio_options/radio and text fields",
      "hh_native_test_checkbox_options/radio and checkbox",
      "hh_native_test_textarea_field/text fields",
      "hh_native_test_textarea_field/radio and text fields",
      "hh_native_test_revealed_after_response_click/text fields",
      "hh_native_test_revealed_after_response_click/radio and multiple choice",
      "hh_native_test_filled_success_path",
    ];

    for (const folder of fixtureFolders) {
      const { document } = parseHTML(readFixtureHtml(folder));
      const command: HhReadNativeTestCommand = {
        commandId: "hh.read_native_test",
        operationId: `op_read_native_${folder.replace(/[^a-zA-Z0-9]/g, "_")}`,
        sessionId: "session_native_fixture",
        correlationId: "corr_native_fixture",
        vacancyId: "fixture_vacancy",
        canonicalUrl: "https://hh.ru/vacancy/fixture_vacancy",
        responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=fixture_vacancy",
      };

      const result = await runHhContentBridgeJob(envelope(command), document);

      expect(result.status, folder).toBe("succeeded");
      expect(result.adapterCommandResult?.kind, folder).toBe("success");
      if (result.adapterCommandResult?.kind !== "success") continue;
      const observation = result.adapterCommandResult.observation as HhNativeTestObservation;
      expect(observation.support, folder).toBe("supported");
      expect(observation.questions.length, folder).toBeGreaterThan(0);
      expect(observation.questions.every((question) => question.questionKey.startsWith("Q")), folder).toBe(true);
    }
  });

  it("returns a native test discovered on the authorized response surface to the runtime without submitting", async () => {
    const { document } = parseHTML(readFixtureHtml("hh_native_test_revealed_after_response_click/text fields"));
    let submitted = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => { submitted += 1; });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("fixture_vacancy", "A complete cover letter."), document);

    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation).toMatchObject({
      flowOutcome: "manual_response",
      reasonCode: "native_test_discovered_after_authorization",
      clickStatus: "not_attempted",
      nativeTestObservation: { support: "supported" },
    });
    expect(observation.nativeTestObservation?.questions.length).toBeGreaterThan(0);
    expect(submitted).toBe(0);
  });

  it("does not classify post-submit follow-up letter surface as an unsupported native test", async () => {
    const { document } = parseHTML(readFixtureHtml("hh_response_followup_cover_letter_surface_after_immediate_send"));
    const command: HhReadNativeTestCommand = {
      commandId: "hh.read_native_test",
      operationId: "op_read_native_followup_absent",
      sessionId: "session_followup_absent",
      correlationId: "corr_followup_absent",
      vacancyId: "fixture_vacancy",
      canonicalUrl: "https://hh.ru/vacancy/fixture_vacancy",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=fixture_vacancy",
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhNativeTestObservation;
    expect(observation.support).toBe("absent");
    expect(observation.questions).toHaveLength(0);
    expect(observation.diagnostics).not.toContain("response_form_snapshot_scope_required");
  });

  it("keeps fresh saved hh response vacancies eligible instead of sending them to manual queue", async () => {
    const fixtures = [
      { folder: "HH_STUCK/5", vacancyId: "133530303", title: "Директор по маркетингу" },
      { folder: "HH_STUCK/6", vacancyId: "134093226", title: "Руководитель отдела продаж" },
    ];

    for (const fixture of fixtures) {
      const { document } = parseHTML(readFixtureHtml(fixture.folder));
      const command: HhScrapeVacancyCommand = {
        commandId: "hh.scrape_vacancy",
        operationId: `op_scrape_${fixture.vacancyId}`,
        sessionId: "session_hh_stuck_regression",
        correlationId: `corr_hh_stuck_${fixture.vacancyId}`,
        vacancy: {
          sourceId: "source_hh_stuck_regression",
          sourceAttributionKey: "source_hh_stuck_regression",
          vacancyId: fixture.vacancyId,
          url: `https://hh.ru/vacancy/${fixture.vacancyId}`,
        },
      };

      const result = await runHhContentBridgeJob(envelope(command), document);

      expect(result.status, fixture.folder).toBe("succeeded");
      expect(result.adapterCommandResult?.kind, fixture.folder).toBe("success");
      if (result.adapterCommandResult?.kind !== "success") continue;
      const observation = result.adapterCommandResult.observation as HhVacancyObservation;
      expect(observation.observationName, fixture.folder).toBe("ordinary_response_path_present");
      expect(observation.responseAvailable, fixture.folder).toBe(true);
      expect(observation.queueAdmission, fixture.folder).toBe("ai_route_eligible");
      expect(observation.hasNativeTest, fixture.folder).toBe(false);
      expect(observation.vacancy.vacancyId, fixture.folder).toBe(fixture.vacancyId);
      expect(observation.vacancy.title, fixture.folder).toContain(fixture.title);
      expect(observation.ordinaryResponsePath.href, fixture.folder).toContain(`/applicant/vacancy_response?vacancyId=${fixture.vacancyId}`);
    }
  }, 15_000);

  it("recognizes the saved country warning as a known response surface", () => {
    const { document } = parseHTML(readFixtureHtml("HH_STUCK/5"));
    const matrix = readHhResponseMatrix(document, {
      vacancyId: "133530303",
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(matrix.observation.phase).toBe("standard_relocation_warning");
    expect(matrix.dispositionHint).toBe("readable");
    expect(matrix.observation.evidenceRefs).toContain("response:warning");
  });

  it("continues the response flow after the saved country warning instead of sending it to manual queue", async () => {
    const { document } = parseHTML(readFixtureHtml("HH_STUCK/5"));
    const letter = "Final practical cover letter after the relocation warning.";
    let warningConfirmed = 0;
    let submitted = 0;
    document.querySelector('[data-qa="relocation-warning-confirm"]')?.addEventListener("click", () => {
      warningConfirmed += 1;
      document.body.innerHTML = "<main><div>Загружаем форму отклика...</div></main>";
      setTimeout(() => {
        document.body.innerHTML = responseFormHtml("133530303", { emptyLetter: true });
        document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
          submitted += 1;
          appendScopedSubmitConfirmation(document, "133530303");
        });
      }, 300);
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("133530303", letter), document);

    expect(warningConfirmed).toBe(1);
    expect(submitted).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("sent_clean");
    expect(observation.evidenceRefs).toContain("relocation_warning:confirmed");
    expect(observation.coverLetterFillObservation).toMatchObject({ status: "verified", exactMatch: true, target: "pre_submit", actualText: letter });
  });

  it("recognizes the saved required-letter response form without inventing a native hh test", async () => {
    const { document } = parseHTML(readFixtureHtml("HH_STUCK/7"));
    const matrix = readHhResponseMatrix(document, {
      vacancyId: "134285291",
      observedAt: "2026-01-01T00:00:00.000Z",
    });
    const command: HhReadNativeTestCommand = {
      commandId: "hh.read_native_test",
      operationId: "op_read_native_hh_stuck_7_absent",
      sessionId: "session_hh_stuck_7_absent",
      correlationId: "corr_hh_stuck_7_absent",
      vacancyId: "134285291",
      canonicalUrl: "https://hh.ru/vacancy/134285291",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=134285291",
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(matrix.observation.phase).toBe("required_letter_pre_submit");
    expect(matrix.observation.coverLetterField.present).toBe(true);
    expect(matrix.observation.finalSubmitControl.present).toBe(true);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhNativeTestObservation;
    expect(observation.support).toBe("absent");
    expect(observation.questions).toHaveLength(0);
  });

  it("executes the saved required-letter response form without sending it to manual queue", async () => {
    const { document } = parseHTML(readFixtureHtml("HH_STUCK/7"));
    const letter = "Final practical cover letter for the saved required-letter response form.";
    let submitted = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      submitted += 1;
      replaceWithScopedSubmitConfirmationPage(document, "134285291");
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("134285291", letter), document);

    expect(submitted).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("sent_clean");
    expect(observation.coverLetterFillObservation).toMatchObject({ status: "verified", exactMatch: true, target: "pre_submit", actualText: letter });
  });

  it("executes the saved HH_STUCK/8 required-letter response surface", async () => {
    const { document } = parseHTML(readFixtureHtml("HH_STUCK/8"));
    const letter = "Final practical cover letter for the HH_STUCK_8 saved response form.";
    let submitted = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      submitted += 1;
      replaceWithScopedSubmitConfirmationPage(document, "133562738");
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("133562738", letter), document);

    expect(submitted).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult.kind).toBe("success");
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("sent_clean");
    expect(observation.coverLetterFillObservation).toMatchObject({ status: "verified", exactMatch: true, target: "pre_submit", actualText: letter });
  });

  it("classifies saved archived hh.ru vacancy pages as terminal before AI", async () => {
    const { document } = parseHTML(readFixtureHtml("hh_vacancy_archived_state"));
    const command: HhScrapeVacancyCommand = {
      commandId: "hh.scrape_vacancy",
      operationId: "op_archived_fixture_content_bridge",
      sessionId: "session_archived_fixture_content_bridge",
      correlationId: "corr_archived_fixture_content_bridge",
      vacancy: {
        sourceId: "source_archived_fixture_content_bridge",
        sourceAttributionKey: "source_archived_fixture_content_bridge",
        vacancyId: "111889017",
        url: "https://hh.ru/vacancy/111889017",
      },
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhVacancyObservation;
    expect(observation.observationName).toBe("archived");
    expect(observation.queueAdmission).toBe("terminal_before_ai");
  }, 15_000);

  it("reads real hh resume selector options with stable response resume ids", () => {
    const { document } = parseHTML(readFixtureHtml("hh_response_resume_selector_intended_resume_available"));

    const matrix = readHhResponseMatrix(document, {
      vacancyId: "133303019",
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    expect(matrix.observation.phase).toBe("required_letter_pre_submit");
    expect(matrix.observation.resumeSelectorOpen).toBe(true);
    expect(matrix.observation.resumeOptions.map((option) => option.adapterId)).toEqual(expect.arrayContaining([
      "d1e1bc9dff1085a79d0039ed1f7774676b6e35",
      "32178d01ff0fccf8a40039ed1f693947547873",
    ]));
  });

  it("fills a required saved hh.ru native radio test through the bridge and verifies fields", async () => {
    const { document } = parseHTML(readFixtureHtml("HH_TEST/2"));
    const readCommand: HhReadNativeTestCommand = {
      commandId: "hh.read_native_test",
      operationId: "op_read_native_hh_test_2",
      sessionId: "session_native_fill",
      correlationId: "corr_native_fill",
      vacancyId: "134220664",
      canonicalUrl: "https://hh.ru/vacancy/134220664",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=134220664",
    };
    const read = await runHhContentBridgeJob(envelope(readCommand), document);
    expect(read.adapterCommandResult?.kind).toBe("success");
    if (read.adapterCommandResult?.kind !== "success") return;
    const observation = read.adapterCommandResult.observation as HhNativeTestObservation;
    const fillCommand: HhFillNativeTestAnswersCommand = {
      commandId: "hh.fill_native_test_answers",
      operationId: "op_fill_native_hh_test_2",
      sessionId: "session_native_fill",
      correlationId: "corr_native_fill",
      vacancyId: "134220664",
      canonicalUrl: "https://hh.ru/vacancy/134220664",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=134220664",
      virtualMutationPlanId: "native_test_plan_fixture",
      responseFormSnapshotId: observation.responseFormSnapshotId ?? "missing",
      acceptedAnswerSetId: "native_test_answer_set_fixture",
      nativeTestAutomationPolicyId: "native_test_policy_fixture",
      nativeTestAutomationMode: "answer_supported_tests",
      answers: observation.questions.map((question) => ({
        fieldId: question.fieldId,
        answerType: "single_choice" as const,
        optionId: question.options[0]?.optionId ?? "0",
      })),
    };

    const fill = await runHhContentBridgeJob(envelope(fillCommand), document);

    expect(fill.status).toBe("succeeded");
    expect(fill.adapterCommandResult?.kind).toBe("success");
    if (fill.adapterCommandResult?.kind !== "success") return;
    const fillObservation = fill.adapterCommandResult.observation as HhNativeTestFillObservation;
    expect(fillObservation.status).toBe("verified");
    expect(fillObservation.verifiedFields).toHaveLength(observation.questions.length);
  });

  it("reads a saved active hh.ru vacancy as one AI-eligible vacancy unit", async () => {
    const fixtureHtml = readFixtureHtml("hh_vacancy_active_response_button_present_not_applied");
    const { document } = parseHTML(fixtureHtml);
    const command: HhScrapeVacancyCommand = {
      commandId: "hh.scrape_vacancy",
      operationId: "op_fixture_content_bridge_vacancy",
      sessionId: "session_fixture_content_bridge",
      correlationId: "corr_fixture_content_bridge",
      vacancy: {
        sourceId: "source_fixture_content_bridge",
        sourceAttributionKey: "source_fixture_content_bridge",
        vacancyId: "132392849",
        url: "https://hh.ru/vacancy/132392849",
      },
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhVacancyObservation;
    expect(observation.vacancy.vacancyId).toBe("132392849");
    expect(observation.vacancy.title).toContain("Бизнес-ассистент");
    expect(observation.vacancy.descriptionText.length).toBeGreaterThan(100);
    expect(observation.observationName).toBe("ordinary_response_path_present");
    expect(observation.responseAvailable).toBe(true);
    expect(observation.queueAdmission).toBe("ai_route_eligible");
    expect(observation.ordinaryResponsePath.href).toContain("vacancyId=132392849");
  }, 15_000);

  it("stores relative vacancy response links as absolute hh.ru response paths", async () => {
    const { document } = parseHTML(`
      <html>
        <head><link rel="canonical" href="https://hh.ru/vacancy/134280328" /></head>
        <body>
          <main data-qa="vacancy-view">
            <h1 data-qa="vacancy-title">Sales Team Lead</h1>
            <a data-qa="vacancy-company-name" href="https://hh.ru/employer/1107304">Example Online School</a>
            <div data-qa="vacancy-description">Lead the sales team and keep the workflow grounded in real customer outcomes.</div>
            <a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=134280328&amp;employerId=1107304&amp;hhtmFrom=vacancy">Откликнуться</a>
          </main>
        </body>
      </html>
    `);
    const command: HhScrapeVacancyCommand = {
      commandId: "hh.scrape_vacancy",
      operationId: "op_relative_response_href",
      sessionId: "session_fixture_content_bridge",
      correlationId: "corr_fixture_content_bridge",
      vacancy: {
        sourceId: "source_fixture_content_bridge",
        sourceAttributionKey: "source_fixture_content_bridge",
        vacancyId: "134280328",
        url: "https://hh.ru/vacancy/134280328",
      },
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhVacancyObservation;
    expect(observation.ordinaryResponsePath.href).toBe("https://hh.ru/applicant/vacancy_response?vacancyId=134280328&employerId=1107304&hhtmFrom=vacancy");
    expect(observation.responseAvailable).toBe(true);
  });

  it("keeps submit fail-closed when authorization lacks release evidence", async () => {
    const { document } = parseHTML(responseFormHtml("123"));
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
    });
    const command = submitCommand(document, {
      decision: "deny",
      browserEvidenceRefs: [],
      liveSmokeEvidenceRefs: [],
      manualAccountEvidenceRefs: [],
      reasonCodes: ["response_submit_red_gates_open"],
    });

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(clicked).toBe(0);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhSubmitAttemptObservation;
    expect(observation.responseSafetyAllowed).toBe(false);
    expect(observation.clickConfidence).toBe("none");
    expect(observation.diagnostics).toContain("submit_authorization_missing_or_invalid");
  });

  it("clicks only the scoped final submit when authorization is complete", async () => {
    const { document } = parseHTML(responseFormHtml("123"));
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
    });
    const command = submitCommand(document);

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhSubmitAttemptObservation;
    expect(observation.responseSafetyAllowed).toBe(true);
    expect(observation.clickConfidence).toBe("known");
    expect(observation.evidenceRefs).toContain("current_vacancy:123");
  });

  it("does not erase submit-click evidence when cancellation arrives during the click", async () => {
    const { document } = parseHTML(responseFormHtml("123"));
    const command = submitCommand(document);
    const job = envelope(command);
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
      job.cancellation.cancelledAt = "2026-01-01T00:00:01.000Z";
      job.cancellation.cancellationReason = "restart_during_submit_click";
    });

    const result = await runHhContentBridgeJob(job, document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult).toMatchObject({
      kind: "success",
      observation: { clickStatus: "acknowledged", clickConfidence: "known" },
    });
  });

  it("rejects the response flow before mutation when authorization is missing", async () => {
    const { document } = parseHTML(responseFormHtml("123", { emptyLetter: true }));
    const letter = "Final practical cover letter.";
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
      appendScopedSubmitConfirmation(document, "123");
    });

    const result = await runHhContentBridgeJob(envelope({ ...responseFlowCommand("123", letter), authorization: undefined }), document);

    expect(clicked).toBe(0);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult).toMatchObject({
      kind: "success",
      observation: { flowOutcome: "local_error_before_submit", reasonCode: "submit_authorization_missing_or_invalid" },
    });
  });

  it("rejects an allowed runtime submit authorization when required red gates are empty", async () => {
    const { document } = parseHTML(responseFormHtml("123"));
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
    });
    const command = submitCommand(document, {
      requiredRedGateIds: [],
      passedRedGateIds: [],
      browserEvidenceRefs: [],
      liveSmokeEvidenceRefs: [],
      manualAccountEvidenceRefs: [],
      reasonCodes: [],
    });

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(clicked).toBe(0);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhSubmitAttemptObservation;
    expect(observation.responseSafetyAllowed).toBe(false);
    expect(observation.clickConfidence).toBe("none");
    expect(observation.diagnostics).toContain("submit_authorization_missing_or_invalid");
  });

  it("rejects an allowed runtime submit authorization when any required red gate is missing", async () => {
    const { document } = parseHTML(responseFormHtml("123"));
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
    });
    const command = submitCommand(document, {
      requiredRedGateIds: ["red_gate.submit_safety", "red_gate.accepted_submit_evidence"],
      passedRedGateIds: ["red_gate.submit_safety"],
      reasonCodes: [],
    });

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(clicked).toBe(0);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhSubmitAttemptObservation;
    expect(observation.responseSafetyAllowed).toBe(false);
    expect(observation.clickConfidence).toBe("none");
    expect(observation.diagnostics).toContain("submit_authorization_missing_or_invalid");
  });

  it("executes the practical response flow with final cover letter and confirmation evidence", async () => {
    const { document } = parseHTML(responseFormHtml("123", { emptyLetter: true }));
    const letter = "Final practical cover letter for this vacancy.";
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
      appendScopedSubmitConfirmation(document, "123");
    });
    const command: HhExecuteResponseFlowCommand = {
      ...responseFlowCommand("123", letter),
      operationId: "op_response_flow_bridge",
      responseAttemptId: "attempt_response_flow_bridge",
    };

    const result = await runHhResponseFlowAdapter(command, document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.letterInserted).toBe(true);
    expect(observation.reasonCode).toBe("sent_clean");
    expect(observation.coverLetterFillObservation).toMatchObject({ status: "verified", exactMatch: true, target: "pre_submit", actualText: letter });
    expect((document.querySelector('[data-qa="vacancy-response-popup-form-letter-input"]') as HTMLTextAreaElement | null)?.value).toBe(letter);
  });

  it("clicks only the unique submit owned by the current response form", async () => {
    const { document } = parseHTML(`<button id="unrelated-submit" data-qa="vacancy-response-submit-popup" type="submit">Unrelated</button>${responseFormHtml("123", { emptyLetter: true })}`);
    let unrelatedClicks = 0;
    let responseClicks = 0;
    document.querySelector("#unrelated-submit")?.addEventListener("click", () => { unrelatedClicks += 1; });
    document.querySelector("form [data-qa=\"vacancy-response-submit-popup\"]")?.addEventListener("click", () => {
      responseClicks += 1;
      appendScopedSubmitConfirmation(document, "123");
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", "Scoped final cover letter."), document);

    expect(unrelatedClicks).toBe(0);
    expect(responseClicks).toBe(1);
    expect(result.adapterCommandResult).toMatchObject({ kind: "success", observation: { flowOutcome: "sent_confirmed" } });
  });

  it("does not treat unrelated body success text as submit confirmation", async () => {
    const { document } = parseHTML(responseFormHtml("123", { emptyLetter: true }));
    const letter = "Final practical cover letter for a scoped confirmation regression.";
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
      document.body.insertAdjacentHTML("beforeend", '<aside class="recommended-vacancies">Ваш отклик отправлен</aside>');
      document.querySelector("form")?.insertAdjacentHTML("beforeend", '<div data-qa="form-helper-error">Произошла ошибка, попробуйте ещё раз</div>');
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("local_error_after_submit");
    expect(observation.reasonCode).toBe("submit_error");
    expect(observation.clickStatus).toBe("acknowledged");
    expect(observation.diagnostics).toContain("submit_evidence_missing");
  });

  it("does not classify recommended-vacancy success text as current submit confirmation", () => {
    const { document } = parseHTML(responseFormHtml("123", { emptyLetter: true }));
    document.querySelector("main")?.insertAdjacentHTML(
      "beforeend",
      '<section class="recommended-vacancies"><div data-qa="responses-streak">Ваш отклик отправлен</div></section>',
    );

    const matrix = readHhResponseMatrix(document, { vacancyId: "123", observedAt: "2026-01-01T00:00:00.000Z" });

    expect(matrix.observation.phase).toBe("pre_submit_modal");
    expect(matrix.observation.directConfirmationPresent).toBe(false);
  });

  it("does not classify an orphan hh responses-streak card as current submit confirmation", () => {
    const { document } = parseHTML(responseFormHtml("123", { emptyLetter: true }));
    document.querySelector("main")?.insertAdjacentHTML(
      "beforeend",
      '<div data-qa="responses-streak">Резюме доставлено</div>',
    );

    const matrix = readHhResponseMatrix(document, { vacancyId: "123", observedAt: "2026-01-01T00:00:00.000Z" });

    expect(matrix.observation.phase).toBe("pre_submit_modal");
    expect(matrix.observation.directConfirmationPresent).toBe(false);
  });

  it("selects the runtime-chosen resume before filling and submitting a response form", async () => {
    const { document } = parseHTML(responseFormHtml("123", { emptyLetter: true, resumeSelector: true }));
    const letter = "Final practical cover letter with the selected resume.";
    let clicked = 0;
    let selectedVerifiedAtSubmit = false;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
      selectedVerifiedAtSubmit = (document.querySelector('input[value="resume-target"]') as HTMLInputElement | null)?.checked === true
        && (document.querySelector('input[value="resume-stale"]') as HTMLInputElement | null)?.checked === false;
      removeResponseForm(document);
      appendScopedSubmitConfirmation(document, "123");
    });
    const command: HhExecuteResponseFlowCommand = {
      ...responseFlowCommand("123", letter),
      selectedResumeId: "resume-target",
    };

    const result = await runHhResponseFlowAdapter(command, document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.resumeSelectionObservation).toMatchObject({
      status: "verified",
      intendedResumeId: "resume-target",
      actualResumeId: "resume-target",
      exactSelectionVerified: true,
    });
    expect(selectedVerifiedAtSubmit).toBe(true);
  });

  it("accepts follow-up cover letter attachment only after letter-specific confirmation", async () => {
    const { document } = parseHTML(followupLetterHtml("123"));
    const letter = "Final cover letter for a post-submit follow-up surface.";
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-letter-submit"]')?.addEventListener("click", () => {
      clicked += 1;
      document.querySelector('[data-qa="vacancy-response-letter-informer"]')?.remove();
      document.querySelector("main")?.insertAdjacentHTML("beforeend", "<div>Сопроводительное письмо отправлено</div>");
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_followup_letter");
    expect(observation.followupLetterAttached).toBe(true);
    expect(observation.coverLetterFillObservation).toMatchObject({ status: "verified", exactMatch: true, target: "followup", actualText: letter });
  });

  it("recognizes the saved hh follow-up letter surface even when a generic error is present", () => {
    const fixtureHtml = readFixtureHtml("hh_response_followup_cover_letter_surface_after_immediate_send");
    const { document } = parseHTML(fixtureHtml);

    const matrix = readHhResponseMatrix(document, { vacancyId: "5310119808", observedAt: "2026-01-01T00:00:00.000Z" });

    expect(matrix.observation.phase).toBe("post_submit_followup_letter");
    expect(matrix.observation.explicitErrorPresent).toBe(true);
    expect(matrix.observation.coverLetterField.present).toBe(true);
    expect(matrix.observation.followupSubmitControl.present).toBe(true);
  });

  it("still attaches a follow-up cover letter when the surface initially contains a stale generic error", async () => {
    const { document } = parseHTML(followupLetterHtml("123", { staleError: true }));
    const letter = "Final cover letter for a follow-up surface with a stale hh error.";
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-letter-submit"]')?.addEventListener("click", () => {
      clicked += 1;
      document.querySelector('[data-qa="vacancy-response-letter-informer"]')?.remove();
      document.querySelector("main")?.insertAdjacentHTML("beforeend", "<div>Сопроводительное письмо отправлено</div>");
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_followup_letter");
    expect(observation.followupLetterAttached).toBe(true);
  });

  it("waits for delayed follow-up confirmation instead of failing on a stale generic error", async () => {
    const { document } = parseHTML(followupLetterHtml("123", { staleError: true }));
    const letter = "Final cover letter for delayed hh follow-up confirmation.";
    let clicked = 0;
    let attachedLetterValue = "";
    document.querySelector('[data-qa="vacancy-response-letter-submit"]')?.addEventListener("click", () => {
      clicked += 1;
      attachedLetterValue = (document.querySelector('textarea[name="text"]') as HTMLTextAreaElement | null)?.value ?? "";
      setTimeout(() => {
        document.querySelector("main")?.insertAdjacentHTML("beforeend", "<div>Сопроводительное письмо отправлено</div>");
      }, 350);
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_followup_letter");
    expect(observation.followupLetterAttached).toBe(true);
    expect(attachedLetterValue).toBe(letter);
  });

  it("attaches a follow-up cover letter when hh immediately accepts the initial response click", async () => {
    const { document } = parseHTML(vacancyResponseLinkHtml("123"));
    const letter = "Final cover letter that must be attached after immediate send.";
    let responseClicked = 0;
    let followupClicked = 0;
    let attachedLetterValue = "";
    document.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-qa="vacancy-response-link-top"]')) {
        responseClicked += 1;
        document.body.innerHTML = followupLetterBody("123");
      }
      if (target?.closest('[data-qa="vacancy-response-letter-submit"]')) {
        followupClicked += 1;
        attachedLetterValue = (document.querySelector('textarea[name="text"]') as HTMLTextAreaElement | null)?.value ?? "";
        document.querySelector('[data-qa="vacancy-response-letter-informer"]')?.remove();
        document.querySelector("main")?.insertAdjacentHTML("beforeend", "<div>Сопроводительное письмо отправлено</div>");
      }
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(responseClicked).toBe(1);
    expect(followupClicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_followup_letter");
    expect(observation.followupLetterAttached).toBe(true);
    expect(attachedLetterValue).toBe(letter);
  });

  it("rescues response-url navigation that was already mutated before the content job started", async () => {
    const { document } = parseHTML(scopedSubmitConfirmationHtml("123"));
    const letter = "Final cover letter for a response-url immediate-send navigation.";
    let followupClicked = 0;
    let attachedLetterValue = "";
    document.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-qa="vacancy-response-letter-submit"]')) {
        followupClicked += 1;
        attachedLetterValue = (document.querySelector('textarea[name="text"]') as HTMLTextAreaElement | null)?.value ?? "";
        document.body.innerHTML = `
          <main>
            <h1 data-qa="vacancy-title">Role</h1>
            <a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations?vacancyId=123">Вы откликнулись</a>
            <div>Сопроводительное письмо отправлено</div>
          </main>
        `;
      }
    });
    setTimeout(() => {
      document.body.innerHTML = followupLetterBody("123");
    }, 150);

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(followupClicked).toBe(1);
    expect(attachedLetterValue).toBe(letter);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_followup_letter");
    expect(observation.followupLetterAttached).toBe(true);
    expect(observation.evidenceRefs).toContain("response_path:response_url_navigation_already_mutated");
  });

  it("recognizes the saved attached follow-up success fixture as clean completion", async () => {
    const { document } = parseHTML(readFixtureHtml("hh_response_followup_cover_letter_attached_success"));
    const result = await runHhResponseFlowAdapter(responseFlowCommand("5310119808", "Final cover letter already attached by hh follow-up."), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_followup_letter");
    expect(observation.followupLetterAttached).toBe(true);
    expect(observation.evidenceRefs).toContain("followup_letter:attached");
  });

  it("records a no-letter anomaly when hh immediately confirms the response and exposes no follow-up surface", async () => {
    const { document } = parseHTML(vacancyResponseLinkHtml("123"));
    const letter = "Final cover letter that must not be dropped silently.";
    document.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-qa="vacancy-response-link-top"]')) {
        document.body.innerHTML = `
          <main>
            <a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations?vacancyId=123">Вы откликнулись</a>
            <div data-qa="responses-streak">Резюме доставлено</div>
          </main>
        `;
      }
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed_without_letter");
    expect(observation.reasonCode).toBe("followup_letter_surface_missing_after_immediate_send");
    expect(observation.followupLetterAttached).toBe(false);
  }, 15000);

  it("does not report a no-letter anomaly when immediate confirmation visibly contains the generated letter", async () => {
    const { document } = parseHTML(vacancyResponseLinkHtml("123"));
    const letter = "Final cover letter that is visible in the confirmation.";
    document.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-qa="vacancy-response-link-top"]')) {
        document.body.innerHTML = `
          <main>
            <a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations?vacancyId=123">Вы откликнулись</a>
            <section>${letter}</section>
          </main>
        `;
      }
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_visible_cover_letter");
    expect(observation.evidenceRefs).toContain("cover_letter:exact_text_present");
  }, 15000);

  it("waits before reporting no-letter when immediate confirmation reveals the generated letter late", async () => {
    const { document } = parseHTML(vacancyResponseLinkHtml("123"));
    const letter = "Final cover letter that becomes visible after confirmation.";
    document.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      if (target?.closest('[data-qa="vacancy-response-link-top"]')) {
        document.body.innerHTML = `
          <main>
            <a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations?vacancyId=123">Вы откликнулись</a>
          </main>
        `;
        setTimeout(() => {
          document.querySelector("main")?.insertAdjacentHTML("beforeend", `<section>${letter}</section>`);
        }, 150);
      }
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed");
    expect(observation.reasonCode).toBe("submitted_with_visible_cover_letter");
  }, 15000);

  it("does not treat generic response confirmation as follow-up letter attachment", async () => {
    const { document } = parseHTML(followupLetterHtml("123"));
    const letter = "Final cover letter that must not be silently dropped.";
    document.querySelector('[data-qa="vacancy-response-letter-submit"]')?.addEventListener("click", () => {
      document.querySelector('[data-qa="vacancy-response-letter-informer"]')?.remove();
      document.querySelector("main")?.insertAdjacentHTML("beforeend", '<a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations">Резюме доставлено</a><div data-qa="responses-streak">Резюме доставлено</div>');
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed_without_letter");
    expect(observation.reasonCode).toBe("followup_letter_attachment_unverified");
    expect(observation.followupLetterAttached).toBe(false);
  });

  it("retries follow-up cover letter attachment and reports an anomaly on hh error", async () => {
    const { document } = parseHTML(followupLetterHtml("123"));
    const letter = "Final cover letter for a retryable follow-up error.";
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-letter-submit"]')?.addEventListener("click", () => {
      clicked += 1;
      document.querySelector('[data-qa="vacancy-response-letter-informer"] form')?.insertAdjacentHTML("beforeend", '<div data-qa="form-helper-error">Произошла ошибка, попробуйте ещё раз</div>');
    });

    const result = await runHhResponseFlowAdapter(responseFlowCommand("123", letter), document);

    expect(clicked).toBe(2);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhResponseFlowObservation;
    expect(observation.flowOutcome).toBe("sent_confirmed_without_letter");
    expect(observation.reasonCode).toBe("followup_letter_attachment_error");
    expect(observation.followupLetterAttached).toBe(false);
  }, 25000);

  it("clicks the final submit linked to the response form by form attribute", async () => {
    const { document } = parseHTML(responseFormHtml("123", { submitOutsideForm: true }));
    let clicked = 0;
    document.querySelector('[data-qa="vacancy-response-submit-popup"]')?.addEventListener("click", () => {
      clicked += 1;
    });
    const command = submitCommand(document);

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(clicked).toBe(1);
    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult?.kind).toBe("success");
    if (result.adapterCommandResult?.kind !== "success") return;
    const observation = result.adapterCommandResult.observation as HhSubmitAttemptObservation;
    expect(observation.responseSafetyAllowed).toBe(true);
    expect(observation.clickConfidence).toBe("known");
  });

  it("accepts post-click evidence only when hh exposes a current response topic", () => {
    const { document } = parseHTML(scopedSubmitConfirmationHtml("123"));

    const observation = confirmHhPostClickEvidence(document, acknowledgedSubmitAttempt("123"), "2026-01-01T00:00:10.000Z");

    expect(observation.observationKind).toBe("direct_confirmation_candidate");
    expect(observation.currentVacancyBinding).toBe(true);
    expect(observation.selectorEvidenceRefs).toContain('[data-qa="vacancy-response-link-view-topic"]');
  });

  it("reads the exact post-click attempt through the bridge job handler", async () => {
    const { document } = parseHTML(scopedSubmitConfirmationHtml("123"));
    const submitAttempt = acknowledgedSubmitAttempt("123");
    const command: HhConfirmPostClickEvidenceCommand = {
      commandId: "hh.confirm_post_click_evidence",
      operationId: "op_confirm_submit_123",
      sessionId: "session_confirm_submit",
      correlationId: "corr_confirm_submit",
      vacancyId: "123",
      canonicalUrl: "https://hh.ru/vacancy/123",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=123",
      responseAttemptId: submitAttempt.attemptId,
      submitAttemptId: submitAttempt.attemptId,
      submitAttempt,
    };

    const result = await runHhContentBridgeJob(envelope(command), document);

    expect(result.status).toBe("succeeded");
    expect(result.adapterCommandResult).toMatchObject({
      kind: "success",
      observation: {
        observationKind: "direct_confirmation_candidate",
        attemptId: submitAttempt.attemptId,
        vacancyId: "123",
        currentVacancyBinding: true,
      },
    });
  });

  it("does not accept an orphan hh responses-streak card as post-click confirmation evidence", () => {
    const { document } = parseHTML(`
      <html>
        <head><link rel="canonical" href="https://hh.ru/vacancy/123" /></head>
        <body>
          <main>
            <h1 data-qa="vacancy-title">Role</h1>
            <div data-qa="responses-streak">Резюме доставлено</div>
          </main>
        </body>
      </html>
    `);

    const observation = confirmHhPostClickEvidence(document, acknowledgedSubmitAttempt("123"), "2026-01-01T00:00:10.000Z");

    expect(observation.observationKind).toBe("unresolved");
    expect(observation.diagnostics).toContain("submit_evidence_missing");
  });
});

function responseFormHtml(vacancyId: string, options: { submitOutsideForm?: boolean; emptyLetter?: boolean; resumeSelector?: boolean } = {}): string {
  const submitButton = '<button type="submit" data-qa="vacancy-response-submit-popup"'
    + (options.submitOutsideForm ? ' form="RESPONSE_MODAL_FORM_ID"' : "")
    + ">Откликнуться</button>";
  const resumeSelector = options.resumeSelector
    ? `
            <label role="option" data-magritte-select-option="resume-stale" aria-selected="true">
              <input type="radio" name="resume" value="resume-stale" checked />
              <span data-qa="resume-title">Старое резюме</span>
            </label>
            <label role="option" data-magritte-select-option="resume-target" aria-selected="false">
              <input type="radio" name="resume" value="resume-target" />
              <span data-qa="resume-title">Целевое резюме</span>
            </label>`
    : "";
  return `
    <html>
      <head><link rel="canonical" href="https://hh.ru/vacancy/${vacancyId}" /></head>
      <body>
        <main>
          <h1 data-qa="vacancy-title">Role</h1>
          <form id="RESPONSE_MODAL_FORM_ID" name="vacancy_response">
            ${resumeSelector}
            <textarea data-qa="vacancy-response-popup-form-letter-input">${options.emptyLetter ? "" : "Accepted final cover letter"}</textarea>
            ${options.submitOutsideForm ? "" : submitButton}
          </form>
          ${options.submitOutsideForm ? submitButton : ""}
        </main>
      </body>
    </html>
  `;
}

function vacancyResponseLinkHtml(vacancyId: string): string {
  return `
    <html>
      <head><link rel="canonical" href="https://hh.ru/vacancy/${vacancyId}" /></head>
      <body>
        <main data-qa="vacancy-view">
          <h1 data-qa="vacancy-title">Role</h1>
          <a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=${vacancyId}&amp;employerId=42">Откликнуться</a>
        </main>
      </body>
    </html>
  `;
}

function followupLetterHtml(vacancyId: string, options: { staleError?: boolean } = {}): string {
  return `
    <html>
      <head><link rel="canonical" href="https://hh.ru/vacancy/${vacancyId}" /></head>
      <body>
        ${followupLetterBody(vacancyId, options)}
      </body>
    </html>
  `;
}

function followupLetterBody(vacancyId: string, options: { staleError?: boolean } = {}): string {
  return `
    <main>
      <h1 data-qa="vacancy-title">Role</h1>
      <a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations">Вы откликнулись</a>
      <div data-qa="vacancy-response-letter-informer">
        <form id="cover-letter-${vacancyId}" method="post">
          <textarea name="text"></textarea>
          ${options.staleError ? '<div data-qa="form-helper-error">Произошла ошибка, попробуйте ещё раз</div>' : ""}
          <button type="button" data-qa="vacancy-response-letter-submit" form="cover-letter-${vacancyId}">Отправить</button>
        </form>
      </div>
    </main>
  `;
}

function appendScopedSubmitConfirmation(document: Document, vacancyId: string): void {
  (document.querySelector("main") ?? document.body).insertAdjacentHTML(
    "beforeend",
    `<a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations?vacancyId=${vacancyId}">Вы откликнулись</a><div data-qa="responses-streak">Резюме доставлено</div>`,
  );
}

function replaceWithScopedSubmitConfirmationPage(document: Document, vacancyId: string): void {
  document.body.innerHTML = scopedSubmitConfirmationBodyHtml(vacancyId);
}

function scopedSubmitConfirmationHtml(vacancyId: string): string {
  return `
    <html>
      <head><link rel="canonical" href="https://hh.ru/vacancy/${vacancyId}" /></head>
      <body>
        ${scopedSubmitConfirmationBodyHtml(vacancyId)}
      </body>
    </html>
  `;
}

function scopedSubmitConfirmationBodyHtml(vacancyId: string): string {
  return `
    <main>
      <h1 data-qa="vacancy-title">Role</h1>
      <a data-qa="vacancy-response-link-view-topic" href="/applicant/negotiations?vacancyId=${vacancyId}">Вы откликнулись</a>
      <div data-qa="responses-streak">Резюме доставлено</div>
    </main>
  `;
}

function removeResponseForm(document: Document): void {
  document.querySelector('form#RESPONSE_MODAL_FORM_ID, form[name="vacancy_response"]')?.remove();
}

function responseFlowCommand(vacancyId: string, finalCoverLetterText: string): HhExecuteResponseFlowCommand {
  const canonicalUrl = `https://hh.ru/vacancy/${vacancyId}`;
  const responseUrl = `https://hh.ru/applicant/vacancy_response?vacancyId=${vacancyId}`;
  return {
    commandId: "hh.execute_response_flow",
    operationId: `op_response_flow_${vacancyId}`,
    sessionId: "session_response_flow_bridge",
    correlationId: "corr_response_flow_bridge",
    vacancyId,
    canonicalUrl,
    responseAttemptId: `attempt_response_flow_${vacancyId}`,
    responseUrl,
    finalCoverLetterText,
    attemptNumber: 1,
    confirmRelocationWarning: true,
    authorization: {
      authority: "capital_runtime",
      decision: "allow",
      authorizationId: `authorization_${vacancyId}`,
      sessionId: "session_response_flow_bridge",
      vacancyId,
      canonicalUrl,
      responseUrl,
      responseGateRecordId: `gate_${vacancyId}`,
      capabilityFlag: "cap.response_submit.enabled",
      issuedAt: "2026-01-01T00:00:00.000Z",
      reasonCodes: [],
    },
  };
}

function submitCommand(
  document: Document,
  authorizationPatch: Partial<HhSubmitResponseAttemptCommand["authorization"]> = {},
): HhSubmitResponseAttemptCommand {
  const responseFormSnapshot = responseFormSnapshotRef(document.querySelector("form"), "123") ?? "missing_snapshot";
  return {
    commandId: "hh.submit_response_attempt",
    operationId: "op_submit_bridge",
    sessionId: "session_submit_bridge",
    correlationId: "corr_submit_bridge",
    vacancyId: "123",
    canonicalUrl: "https://hh.ru/vacancy/123",
    responseAttemptId: "attempt_submit_bridge",
    responseGateRecordId: "response_gate_submit_bridge",
    attemptNumber: 1,
    beforeSubmitSnapshotRef: responseFormSnapshot,
    responseFormSnapshotRef: responseFormSnapshot,
    authorization: {
      authority: "capital_runtime",
      decision: "allow",
      authorizationId: "authorization_submit_bridge",
      sessionId: "session_submit_bridge",
      vacancyId: "123",
      canonicalUrl: "https://hh.ru/vacancy/123",
      responseGateRecordId: "response_gate_submit_bridge",
      responseFormSnapshotRef: responseFormSnapshot,
      capabilityFlag: "cap.response_submit.enabled",
      requiredRedGateIds: ["red_gate.submit_safety"],
      passedRedGateIds: ["red_gate.submit_safety"],
      browserEvidenceRefs: ["browser_evidence_submit"],
      liveSmokeEvidenceRefs: ["live_evidence_submit"],
      manualAccountEvidenceRefs: ["manual_evidence_submit"],
      issuedAt: "2026-01-01T00:00:00.000Z",
      reasonCodes: [],
      ...authorizationPatch,
    },
  };
}

function acknowledgedSubmitAttempt(vacancyId: string): HhSubmitAttemptObservation {
  return {
    attemptId: `attempt_submit_${vacancyId}`,
    vacancyId,
    canonicalUrl: `https://hh.ru/vacancy/${vacancyId}`,
    attemptNumber: 1,
    responseGateRecordId: `response_gate_${vacancyId}`,
    responseSafetyAllowed: true,
    clickStatus: "acknowledged",
    clickConfidence: "known",
    beforeSubmitSnapshotRef: `snapshot_${vacancyId}`,
    clickTimestamp: "2026-01-01T00:00:00.000Z",
    diagnostics: [],
    evidenceRefs: ["response_gate:allowed", "hh_submit:clicked"],
  };
}

async function runHhResponseFlowAdapter(command: HhExecuteResponseFlowCommand, document: Document) {
  const observation = await executeHhResponseFlow(document, command);
  return {
    status: "succeeded" as const,
    adapterCommandResult: {
      kind: "success" as const,
      observation,
    },
  };
}

function envelope<TCommand extends HhCollectSearchPageCommand | HhScanResumesCommand | HhRaiseResumeCommand | HhScrapeVacancyCommand | HhReadNativeTestCommand | HhFillNativeTestAnswersCommand | HhExecuteResponseFlowCommand | HhSubmitResponseAttemptCommand | HhConfirmPostClickEvidenceCommand>(
  command: TCommand,
): BridgeJobEnvelope<TCommand> {
  return {
    bridgeJobId: `bridge_${command.operationId}`,
    sessionId: command.sessionId,
    correlationId: command.correlationId,
    commandId: command.commandId,
    tabId: 1,
    executionWorld: "isolated",
    frameMetadata: { tabId: 1, executionWorld: "isolated" },
    timeoutMs: 30000,
    cancellation: { cancellationKey: command.operationId },
    attempt: "attemptNumber" in command ? command.attemptNumber : 1,
    diagnostics: { target: "hh" },
    payload: command,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function readFixtureHtml(folderName: string): string {
  const folder = resolve(process.cwd(), "..", "fixtures", folderName);
  if (!existsSync(folder)) throw new Error(`fixture folder missing: ${folder}`);
  const htmlFile = readdirSync(folder).find((name) => name.endsWith(".html") || name.endsWith(".htm"));
  if (!htmlFile) throw new Error(`fixture html missing: ${folder}`);
  return readFileSync(resolve(folder, htmlFile), "utf8");
}
