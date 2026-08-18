import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { readHhNativeTest } from "./readHhNativeTest";

describe("readHhNativeTest", () => {
  it("captures form-level integrity instructions and binds them into the snapshot", () => {
    const first = documentWithInstruction("Complete this test independently; no AI.");
    const second = documentWithInstruction("You may use reference materials.");

    const observed = readHhNativeTest(first, "123");
    const changed = readHhNativeTest(second, "123");

    expect(observed).toMatchObject({
      support: "supported",
      instructions: ["Complete this test independently; no AI."],
      questions: [{ questionKey: "Q1", questionText: "Why this role?" }],
    });
    expect(observed.responseFormSnapshotId).not.toBe(changed.responseFormSnapshotId);
  });

  it("changes the snapshot when only question semantics or an option label changes", () => {
    const original = readHhNativeTest(documentWithChoice("Can you work weekends?", "Yes"), "123");
    const changedQuestion = readHhNativeTest(documentWithChoice("Do you accept unpaid training?", "Yes"), "123");
    const changedLabel = readHhNativeTest(documentWithChoice("Can you work weekends?", "I consent"), "123");

    expect(original.responseFormSnapshotId).not.toBe(changedQuestion.responseFormSnapshotId);
    expect(original.responseFormSnapshotId).not.toBe(changedLabel.responseFormSnapshotId);
  });

  it("changes the snapshot when only the current native-test answer changes", () => {
    const originalDocument = documentWithChoice("Can you work weekends?", "Yes");
    const changedDocument = documentWithChoice("Can you work weekends?", "Yes");
    (changedDocument.querySelector('input[value="yes"]') as HTMLInputElement).checked = true;

    const original = readHhNativeTest(originalDocument, "123");
    const changed = readHhNativeTest(changedDocument, "123");

    expect(original.responseFormSnapshotId).not.toBe(changed.responseFormSnapshotId);
  });

  it("fails closed when a required native test root is present but its task DOM is unknown", () => {
    const document = parseHTML(`<html><body><form id="RESPONSE_MODAL_FORM_ID" method="post">
      <input type="hidden" name="testRequired" value="true">
      <section data-qa="employer-asking-for-test"><p>Complete independently; no AI.</p></section>
      <button data-qa="vacancy-response-submit-popup" type="submit">Submit</button>
    </form></body></html>`).document as unknown as Document;

    expect(readHhNativeTest(document, "123")).toMatchObject({
      testRequired: true,
      support: "unsupported",
      instructions: ["Complete independently; no AI."],
      diagnostics: ["native_test_unsupported"],
      questions: [],
    });
  });
});

function documentWithInstruction(instruction: string): Document {
  return parseHTML(`<html><body><form id="RESPONSE_MODAL_FORM_ID" method="post">
    <section data-qa="employer-asking-for-test">
      <p>${instruction}</p>
      <div data-qa="task-body">
        <div data-qa="task-question">Why this role?</div>
        <textarea name="task_1" required></textarea>
      </div>
    </section>
    <button data-qa="vacancy-response-submit-popup" type="submit">Submit</button>
  </form></body></html>`).document as unknown as Document;
}

function documentWithChoice(question: string, label: string): Document {
  return parseHTML(`<html><body><form id="RESPONSE_MODAL_FORM_ID" method="post">
    <section data-qa="employer-asking-for-test"><div data-qa="task-body">
      <div data-qa="task-question">${question}</div>
      <label data-qa="cell"><input name="task_1" type="radio" value="yes" required><span data-qa="cell-text-content">${label}</span></label>
      <label data-qa="cell"><input name="task_1" type="radio" value="no" required><span data-qa="cell-text-content">No</span></label>
    </div></section>
    <button data-qa="vacancy-response-submit-popup" type="submit">Submit</button>
  </form></body></html>`).document as unknown as Document;
}
