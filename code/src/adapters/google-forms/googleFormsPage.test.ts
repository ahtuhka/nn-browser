import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { fillGoogleFormsCurrentPage, GOOGLE_FORMS_COMMAND_IDS, googleFormIdFromUrl, googleFormUrlsFromText, isGoogleFormsBrowserUrl, readGoogleFormsPage, scheduleGoogleFormsAdvance } from "./googleFormsPage";

describe("Google Forms page recognition", () => {
  it("reads every supported question from the saved Google Forms corpus", async () => {
    const files = [
      "1/Отклик на вакансию SDR в R-Founders.html",
      "2/Анкета.html",
      "3/Тест на вакансию.html",
      "4/Руководитель отдела продаж рекламного агентства Mastermind.html",
      "5/Анкета кандидата_ Руководитель отдела продаж.html",
      "6/Анкета соискателя.html",
    ];
    const questions = [];
    for (const relative of files) {
      const html = await readFile(resolve(process.cwd(), "../fixtures/GOOGLE_FORMS", relative), "utf8");
      const { document } = parseHTML(html);
      const observation = await readGoogleFormsPage(document, "fixture-form");
      expect(observation.status).toBe("ready");
      questions.push(...observation.questions.filter((question) => question.questionId !== "synthetic:email"));
    }
    expect(questions).toHaveLength(75);
    expect(countByType(questions)).toEqual({ short_text: 22, paragraph: 41, single_choice: 9, multi_choice: 2, file_upload: 1 });
  });

  it("preserves form and section instructions from the saved corpus", async () => {
    const html = await readFile(resolve(process.cwd(), "../fixtures/GOOGLE_FORMS/4/Руководитель отдела продаж рекламного агентства Mastermind.html"), "utf8");
    const { document } = parseHTML(html);

    const observation = await readGoogleFormsPage(document, "fixture-form");

    expect(observation.instructions.join("\n")).toContain("Согласие на обработку персональных данных");
  });

  it("reads the signed-in Google identity and whether the form says it will be shared", async () => {
    const html = await readFile(resolve(process.cwd(), "../fixtures/GOOGLE_FORMS/6/Анкета соискателя.html"), "utf8");
    const { document } = parseHTML(html);

    expect(await readGoogleFormsPage(document, "fixture-form")).toMatchObject({
      signedInEmail: "arslanov.office@gmail.com",
      identityDisclosure: "not_shared",
    });
  });

  it("does not click Submit if the visible Google identity disclosure changed", async () => {
    const bootstrap = [null, [null, [[101, "Ваше имя", null, 0, [[201, null, 0]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
    const { document } = parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div id="identity"><span>candidate@gmail.com</span><a href="https://accounts.google.com/AccountChooser" aria-describedby="identity">Switch account</a><span aria-label="Your email will be recorded when you submit this form">Shared</span></div><div role="listitem"><div data-item-id="101"><input type="text"></div></div><div role="button" jsname="M2UYVd">Submit</div></form></body></html>`);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    let clicked = 0;
    document.querySelector('[role="button"]')?.addEventListener("click", () => { clicked += 1; });

    expect(page).toMatchObject({ signedInEmail: "candidate@gmail.com", identityDisclosure: "shared" });
    expect(await scheduleGoogleFormsAdvance(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
      operationId: "op-identity-change",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      expectedAnswers: [],
      expectedSignedInEmail: "other@gmail.com",
      expectedIdentityDisclosure: "not_shared",
      action: "submit",
      autopilotEnabled: true,
    })).toMatchObject({ scheduled: false, reason: "identity_changed" });
    expect(clicked).toBe(0);
  });

  it("changes the bound schema hash when only form instructions change", async () => {
    const documentWith = (instruction: string): Document => {
      const bootstrap = [null, ["Описание формы", [[900, "Правила", instruction, 8, []], [101, "Ваше имя", null, 0, [[201, null, 1]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
      return parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script></body></html>`).document;
    };
    const first = await readGoogleFormsPage(documentWith("Без использования ИИ"), "e/fixture-form");
    const second = await readGoogleFormsPage(documentWith("Можно использовать ИИ"), "e/fixture-form");

    expect(first.instructions).toEqual(["Описание формы", "Правила", "Без использования ИИ"]);
    expect(first.schemaHash).not.toBe(second.schemaHash);
  });

  it("accepts only actual Google Forms reader URLs", () => {
    expect(isGoogleFormsBrowserUrl("https://docs.google.com/forms/d/e/1FAIpQLSc123456789/viewform")).toBe(true);
    expect(isGoogleFormsBrowserUrl("https://forms.gle/AbCdEf123")).toBe(true);
    expect(isGoogleFormsBrowserUrl("https://docs.google.com/document/d/e/1FAIpQLSc123456789/viewform")).toBe(false);
    expect(googleFormIdFromUrl("https://docs.google.com/forms/d/e/1FAIpQLSc123456789/viewform")).toBe("e/1FAIpQLSc123456789");
    expect(googleFormUrlsFromText("Заполните https://forms.gle/AbCdEf123, затем напишите мне")).toEqual(["https://forms.gle/AbCdEf123"]);
  });

  it("fills and reads back a live text control before allowing submission", async () => {
    const bootstrap = [null, [null, [[101, "Ваше имя", null, 0, [[201, null, 1]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
    const { document } = parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="list"><div role="listitem"><div data-item-id="101"><div role="heading">Ваше имя</div><input type="text" required></div></div></div><button type="button" role="button">Отправить</button></form></body></html>`);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    const result = await fillGoogleFormsCurrentPage(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage,
      operationId: "op",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      answers: [{ questionId: "101", answerType: "text", text: "Иван Иванов" }],
    });
    expect(result).toMatchObject({ valid: true, verifiedQuestionIds: ["101"], failedQuestionIds: [] });
    expect(document.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe("Иван Иванов");
  });

  it("never overwrites a human answer that is already present in the form", async () => {
    const bootstrap = [null, [null, [[101, "Ваше имя", null, 0, [[201, null, 1]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
    const { document } = parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="list"><div role="listitem"><div data-item-id="101"><div role="heading">Ваше имя</div><input type="text" required value="Ручной ответ"></div></div></div><button type="button" role="button">Отправить</button></form></body></html>`);
    const page = await readGoogleFormsPage(document, "e/fixture-form");

    const result = await fillGoogleFormsCurrentPage(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage,
      operationId: "op-human-draft",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      answers: [{ questionId: "101", answerType: "text", text: "Ответ NN" }],
    });

    expect(result).toMatchObject({ valid: false, manualQuestionIds: ["101"], verifiedQuestionIds: [] });
    expect(document.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe("Ручной ответ");
  });

  it("parks an optional question when the AI omitted it but the human already entered a draft", async () => {
    const document = formDocument("Комментарий", false);
    const input = document.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.value = "Ручной необязательный комментарий";
    const page = await readGoogleFormsPage(document, "e/fixture-form");

    const result = await fillGoogleFormsCurrentPage(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage,
      operationId: "op-optional-human-draft",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      answers: [],
    });

    expect(result).toMatchObject({ valid: false, manualQuestionIds: ["101"], verifiedQuestionIds: [] });
    expect(input.value).toBe("Ручной необязательный комментарий");
  });

  it("distinguishes an unresolved required file upload from an already attached file", async () => {
    const missing = fileUploadDocument(true, false);
    const missingPage = await readGoogleFormsPage(missing, "e/fixture-form");
    expect(await fillGoogleFormsCurrentPage(missing, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage, operationId: "op-file-missing", sessionId: "session", correlationId: "correlation", formId: "e/fixture-form", expectedSchemaHash: missingPage.schemaHash, answers: [],
    })).toMatchObject({ valid: false, manualQuestionIds: ["101"], satisfiedManualQuestionIds: [] });

    const attached = fileUploadDocument(true, true);
    const attachedPage = await readGoogleFormsPage(attached, "e/fixture-form");
    expect(await fillGoogleFormsCurrentPage(attached, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage, operationId: "op-file-attached", sessionId: "session", correlationId: "correlation", formId: "e/fixture-form", expectedSchemaHash: attachedPage.schemaHash, answers: [],
    })).toMatchObject({ valid: true, manualQuestionIds: [], satisfiedManualQuestionIds: ["101"] });
  });

  it("does not block the form on an optional unfilled file upload", async () => {
    const document = fileUploadDocument(false, false);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    expect(await fillGoogleFormsCurrentPage(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage, operationId: "op-file-optional", sessionId: "session", correlationId: "correlation", formId: "e/fixture-form", expectedSchemaHash: page.schemaHash, answers: [],
    })).toMatchObject({ valid: true, manualQuestionIds: [], satisfiedManualQuestionIds: [] });
  });

  it("fails closed on an optional unsupported interactive question", async () => {
    const document = unsupportedDocument(false);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    expect(page.questions).toMatchObject([{ questionId: "101", type: "unsupported", required: false }]);

    const fill = await fillGoogleFormsCurrentPage(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage, operationId: "op-unsupported-optional", sessionId: "session", correlationId: "correlation", formId: "e/fixture-form", expectedSchemaHash: page.schemaHash, answers: [],
    });
    expect(fill).toMatchObject({ valid: false, manualQuestionIds: ["101"] });

    const advance = await scheduleGoogleFormsAdvance(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.advance, operationId: "op-unsupported-submit", sessionId: "session", correlationId: "correlation", formId: "e/fixture-form", expectedSchemaHash: page.schemaHash, expectedAnswers: [], expectedSignedInEmail: null, expectedIdentityDisclosure: null, action: "submit", autopilotEnabled: true,
    });
    expect(advance).toMatchObject({ scheduled: false, reason: "manual_input_changed" });
  });

  it("binds live Google Forms data-params and locale-independent action controls", async () => {
    const bootstrap = [null, [null, [[101, "Ваше имя", null, 0, [[201, null, 1]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
    const { document } = parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="list"><div role="listitem"><div data-params='%.@.[101,"Ваше имя",null,0,[[201,null,true]]]'><div role="heading">Ваше имя</div><input type="text" required></div></div></div><div role="button" jsname="M2UYVd" aria-label="Odeslat">Odeslat</div></form></body></html>`);

    const page = await readGoogleFormsPage(document, "e/fixture-form");
    expect(page).toMatchObject({ currentQuestionIds: ["101"], availableAction: "submit" });
    const result = await fillGoogleFormsCurrentPage(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage,
      operationId: "op-live",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      answers: [{ questionId: "101", answerType: "text", text: "Иван Иванов" }],
    });
    expect(result).toMatchObject({ valid: true, verifiedQuestionIds: ["101"] });
  });

  it("fails closed when a visible answer control cannot be bound to the bootstrap question", async () => {
    const bootstrap = [null, [null, [[101, "Комментарий", null, 0, [[201, null, 0]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
    const { document } = parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="listitem"><div role="heading">Комментарий</div><input type="text"></div><div role="button" jsname="M2UYVd">Отправить</div></form></body></html>`);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    let clicked = 0;
    document.querySelector('[role="button"]')?.addEventListener("click", () => { clicked += 1; });

    expect(page).toMatchObject({ status: "ready", currentQuestionIds: [], unboundVisibleQuestionCount: 1 });
    expect(await scheduleGoogleFormsAdvance(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
      operationId: "op-unbound-submit",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      expectedAnswers: [],
      expectedSignedInEmail: null,
      expectedIdentityDisclosure: null,
      action: "submit",
      autopilotEnabled: true,
    })).toMatchObject({ scheduled: false, reason: "manual_input_changed", evidenceRefs: ["google_form_manual_input_changed:unbound_visible_question"] });
    expect(clicked).toBe(0);
  });

  it("recognizes a localized confirmation page from its formResponse structure", async () => {
    const { document } = parseHTML(`<html><body><h1>Тест на вакансию</h1><div>Vaše odpověď byla zaznamenána.</div></body></html>`);
    Object.defineProperty(document, "location", { value: { href: "https://docs.google.com/forms/d/e/form-id/formResponse" }, configurable: true });
    expect((await readGoogleFormsPage(document, "e/form-id")).status).toBe("submitted");
  });

  it("does not mistake instructional confirmation-like text inside a live form for a submission receipt", async () => {
    const bootstrap = [null, [null, [[101, "Ваше имя", null, 0, [[201, null, 1]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
    const { document } = parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><p>Ваш ответ записан после последнего шага.</p><div role="listitem"><div data-item-id="101"><input type="text" required></div></div><div role="button" jsname="OCpkoe">Далее</div></form></body></html>`);

    expect(await readGoogleFormsPage(document, "e/fixture-form")).toMatchObject({ status: "ready", currentQuestionIds: ["101"], availableAction: "next" });
  });

  it("binds a confirmation page to its actual URL instead of the expected task form", async () => {
    const { document } = parseHTML(`<html><body><div>Your response has been recorded.</div></body></html>`);
    Object.defineProperty(document, "location", { value: { href: "https://docs.google.com/forms/d/e/FORM_B_123/formResponse" }, configurable: true });

    expect(await readGoogleFormsPage(document, "e/FORM_A_123")).toMatchObject({ status: "submitted", formId: "e/FORM_B_123" });
  });

  it("blocks fill and submit when the ordered form schema changes", async () => {
    const original = formDocument("Ваше имя", true);
    const originalPage = await readGoogleFormsPage(original, "e/fixture-form");
    const changed = formDocument("Ваше полное имя", true);
    let clicked = 0;
    changed.querySelector('[role="button"]')?.addEventListener("click", () => { clicked += 1; });

    await expect(fillGoogleFormsCurrentPage(changed, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.fillCurrentPage,
      operationId: "op-schema-fill",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: originalPage.schemaHash,
      answers: [{ questionId: "101", answerType: "text", text: "Иван Иванов" }],
    })).rejects.toThrow("google_form_schema_changed");
    await expect(scheduleGoogleFormsAdvance(changed, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
      operationId: "op-schema-submit",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: originalPage.schemaHash,
      expectedAnswers: [{ questionId: "101", answerType: "text", text: "Иван Иванов" }],
      expectedSignedInEmail: null,
      expectedIdentityDisclosure: null,
      action: "submit",
      autopilotEnabled: true,
    })).rejects.toThrow("google_form_schema_changed");
    expect(clicked).toBe(0);
  });

  it("checks cancellation at the final boundary before clicking Next or Submit", async () => {
    const document = formDocument("Ваше имя", true);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    let clicked = 0;
    document.querySelector('[role="button"]')?.addEventListener("click", () => { clicked += 1; });

    await expect(scheduleGoogleFormsAdvance(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
      operationId: "op-cancel-submit",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      expectedAnswers: [],
      expectedSignedInEmail: null,
      expectedIdentityDisclosure: null,
      action: "submit",
      autopilotEnabled: true,
    }, () => { throw new Error("user_control_cancelled_bridge_job"); })).rejects.toThrow("user_control_cancelled_bridge_job");
    expect(clicked).toBe(0);
  });

  it("does not submit after a human changes an AI-filled answer", async () => {
    const document = formDocument("Ваше имя", true);
    const page = await readGoogleFormsPage(document, "e/fixture-form");
    const input = document.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.value = "Ручная правка после заполнения";
    let clicked = 0;
    document.querySelector('[role="button"]')?.addEventListener("click", () => { clicked += 1; });

    const result = await scheduleGoogleFormsAdvance(document, {
      commandId: GOOGLE_FORMS_COMMAND_IDS.advance,
      operationId: "op-human-edit-submit",
      sessionId: "session",
      correlationId: "correlation",
      formId: "e/fixture-form",
      expectedSchemaHash: page.schemaHash,
      action: "submit",
      autopilotEnabled: true,
      expectedAnswers: [{ questionId: "101", answerType: "text", text: "Ответ NN" }],
      expectedSignedInEmail: null,
      expectedIdentityDisclosure: null,
    });
    expect(result).toMatchObject({ scheduled: false, reason: "manual_input_changed" });
    expect(input.value).toBe("Ручная правка после заполнения");
    expect(clicked).toBe(0);
  });
});

function formDocument(title: string, required: boolean): Document {
  const bootstrap = [null, [null, [[101, title, null, 0, [[201, null, required ? 1 : 0]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
  return parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="listitem"><div data-item-id="101"><div role="heading">${title}</div><input type="text"${required ? " required" : ""}></div></div><div role="button" jsname="M2UYVd">Отправить</div></form></body></html>`).document;
}

function fileUploadDocument(required: boolean, attached: boolean): Document {
  const bootstrap = [null, [null, [[101, "Резюме", null, 13, [[201, null, required ? 1 : 0]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
  return parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="listitem"><div data-item-id="101"><div role="heading">Резюме</div><div jsname="kTlJSc" role="list" aria-label="Selected files">${attached ? "<div>resume.pdf</div>" : ""}</div><div role="button" aria-label="Add file">Add file</div></div></div><div role="button" jsname="M2UYVd">Отправить</div></form></body></html>`).document;
}

function unsupportedDocument(required: boolean): Document {
  const bootstrap = [null, [null, [[101, "Дата выхода", null, 9, [[201, null, required ? 1 : 0]]]], null, null, null, null, null, null, "Анкета"], "/forms", "Анкета", null, null, null, "0", null, 0, 0, null, "", 0, "e/fixture-form"];
  return parseHTML(`<html><body><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(bootstrap)};</script><form><div role="listitem"><div data-item-id="101"><div role="heading">Дата выхода</div><input type="date"></div></div><div role="button" jsname="M2UYVd">Отправить</div></form></body></html>`).document;
}

function countByType(questions: Array<{ type: string }>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const question of questions) result[question.type] = (result[question.type] ?? 0) + 1;
  return result;
}
