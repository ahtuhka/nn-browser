import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import type { HhFillNativeTestAnswersCommand } from "../../contracts/hhCommands";
import { fillHhNativeTestAnswers } from "./fillHhNativeTestAnswers";
import { readHhNativeTest } from "./readHhNativeTest";

describe("fillHhNativeTestAnswers", () => {
  it("does not click checkbox labels whose state already matches the accepted answer", async () => {
    const { document } = parseHTML(`<html><body><form id="RESPONSE_MODAL_FORM_ID" method="post">
      <section data-qa="employer-asking-for-test"><div data-qa="task-body">
        <div data-qa="task-question">Select available days</div>
        <label data-qa="cell"><input name="task_days" type="checkbox" value="monday" checked required><span data-qa="cell-text-content">Monday</span></label>
        <label data-qa="cell"><input name="task_days" type="checkbox" value="friday" required><span data-qa="cell-text-content">Friday</span></label>
      </div></section>
      <button data-qa="vacancy-response-submit-popup" type="submit">Submit</button>
    </form></body></html>`);
    const checkboxes = [...document.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    checkboxes[0]!.checked = true;
    checkboxes[1]!.checked = false;
    const observed = readHhNativeTest(document as unknown as Document, "123");
    let labelClicks = 0;
    document.querySelectorAll("label").forEach((label) => label.addEventListener("click", () => { labelClicks += 1; }));
    const command: HhFillNativeTestAnswersCommand = {
      commandId: "hh.fill_native_test_answers",
      operationId: "op_fill_checkbox_idempotently",
      sessionId: "session_native_test",
      correlationId: "corr_native_test",
      vacancyId: "123",
      canonicalUrl: "https://hh.ru/vacancy/123",
      responseUrl: "https://hh.ru/applicant/vacancy_response?vacancyId=123",
      virtualMutationPlanId: "plan_native_test",
      responseFormSnapshotId: observed.responseFormSnapshotId ?? "missing",
      acceptedAnswerSetId: "answers_native_test",
      nativeTestAutomationPolicyId: "policy_native_test",
      nativeTestAutomationMode: "answer_supported_tests",
      answers: [{ fieldId: "task_days", answerType: "multi_choice", optionIds: ["monday"] }],
    };

    const result = await fillHhNativeTestAnswers(document as unknown as Document, command);

    expect(result.status).toBe("verified");
    expect(labelClicks).toBe(0);
  });
});
