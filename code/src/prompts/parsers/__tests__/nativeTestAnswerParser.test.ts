import { describe, expect, it } from "vitest";
import { parseNativeTestAnswer } from "../nativeTestAnswerParser";

describe("native test answer parser", () => {
  it("accepts tagged single, multi and text answers", () => {
    const parsed = parseNativeTestAnswer(`
NATIVE_TEST_ANSWER_START
ANSWER_START
QUESTION: Q1
ANSWER_TYPE: single_choice
CHOICE: B
ANSWER_END
ANSWER_START
QUESTION: Q2
ANSWER_TYPE: multi_choice
CHOICES: A, D
CHOICE_TEXT_START
CHOICE: D
TEXT_START
custom option text
TEXT_END
CHOICE_TEXT_END
ANSWER_END
ANSWER_START
QUESTION: Q3
ANSWER_TYPE: text
TEXT_START
short answer
TEXT_END
ANSWER_END
NATIVE_TEST_ANSWER_END
`);

    expect(parsed.accepted).toBe(true);
    expect(parsed).toMatchObject({ kind: "answer" });
    if (!parsed.accepted || parsed.kind !== "answer") return;
    expect(parsed.answers).toHaveLength(3);
  });

  it("accepts explicit manual stop signal", () => {
    const parsed = parseNativeTestAnswer(`
NATIVE_TEST_MANUAL_START
REASON_CODE: missing_confirmed_fact
REASON: salary history is not confirmed
NATIVE_TEST_MANUAL_END
`);

    expect(parsed).toMatchObject({ accepted: true, kind: "manual", reasonCode: "missing_confirmed_fact" });
  });

  it("rejects prose and duplicate question answers", () => {
    expect(parseNativeTestAnswer("I would choose B").accepted).toBe(false);
    const duplicate = parseNativeTestAnswer(`
NATIVE_TEST_ANSWER_START
ANSWER_START
QUESTION: Q1
ANSWER_TYPE: single_choice
CHOICE: A
ANSWER_END
ANSWER_START
QUESTION: Q1
ANSWER_TYPE: single_choice
CHOICE: B
ANSWER_END
NATIVE_TEST_ANSWER_END
`);
    expect(duplicate).toMatchObject({ accepted: false, reason: "native_test_question_duplicated" });
  });
});
