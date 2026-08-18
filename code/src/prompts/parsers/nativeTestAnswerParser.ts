export type ParsedNativeTestAnswer =
  | { questionKey: string; answerType: "text"; text: string }
  | { questionKey: string; answerType: "single_choice"; choice: string; choiceText?: { choice: string; text: string } }
  | { questionKey: string; answerType: "multi_choice"; choices: string[]; choiceText?: { choice: string; text: string } };
type ParsedChoiceText = { choice: string; text: string } | undefined;

export type NativeTestAnswerParseResult =
  | { accepted: true; kind: "answer"; answers: ParsedNativeTestAnswer[] }
  | { accepted: true; kind: "manual"; reasonCode: string; reason: string }
  | { accepted: false; reason: string };

export function parseNativeTestAnswer(text: string): NativeTestAnswerParseResult {
  const answerBlocks = blocks(text, "NATIVE_TEST_ANSWER");
  const manualBlocks = blocks(text, "NATIVE_TEST_MANUAL");
  if (answerBlocks.length && manualBlocks.length) return { accepted: false, reason: "native_test_answer_and_manual_both_present" };
  if (manualBlocks.length) return parseManual(manualBlocks);
  if (answerBlocks.length !== 1) return { accepted: false, reason: "expected_exactly_one_native_test_answer_block" };
  const answerParts = blocks(answerBlocks[0], "ANSWER");
  if (!answerParts.length) return { accepted: false, reason: "native_test_answer_blocks_missing" };
  const answers: ParsedNativeTestAnswer[] = [];
  const seenQuestions = new Set<string>();
  for (const block of answerParts) {
    const questionKey = lineValue(block, "QUESTION");
    const answerType = lineValue(block, "ANSWER_TYPE");
    if (!questionKey || !/^Q\d+$/.test(questionKey)) return { accepted: false, reason: "native_test_question_key_invalid" };
    if (seenQuestions.has(questionKey)) return { accepted: false, reason: "native_test_question_duplicated" };
    seenQuestions.add(questionKey);
    if (answerType === "text") {
      const textBlock = singleBlock(block, "TEXT");
      if (!textBlock?.trim()) return { accepted: false, reason: "native_test_text_answer_missing" };
      answers.push({ questionKey, answerType, text: textBlock.trim() });
      continue;
    }
    if (answerType === "single_choice") {
      const choice = normalizeChoice(lineValue(block, "CHOICE"));
      if (!choice) return { accepted: false, reason: "native_test_single_choice_missing" };
      answers.push({ questionKey, answerType, choice, choiceText: parseChoiceText(block) });
      continue;
    }
    if (answerType === "multi_choice") {
      const choices = (lineValue(block, "CHOICES") ?? "").split(",").map(normalizeChoice).filter((value): value is string => Boolean(value));
      if (!choices.length) return { accepted: false, reason: "native_test_multi_choices_missing" };
      if (new Set(choices).size !== choices.length) return { accepted: false, reason: "native_test_multi_choices_duplicated" };
      answers.push({ questionKey, answerType, choices, choiceText: parseChoiceText(block) });
      continue;
    }
    return { accepted: false, reason: "native_test_answer_type_invalid" };
  }
  return { accepted: true, kind: "answer", answers };
}

function parseManual(manualBlocks: string[]): NativeTestAnswerParseResult {
  if (manualBlocks.length !== 1) return { accepted: false, reason: "expected_exactly_one_native_test_manual_block" };
  const reasonCode = lineValue(manualBlocks[0], "REASON_CODE");
  const reason = lineValue(manualBlocks[0], "REASON");
  if (!reasonCode || !/^(missing_confirmed_fact|ambiguous_question|unsupported_question|unsafe_to_answer)$/.test(reasonCode)) {
    return { accepted: false, reason: "native_test_manual_reason_code_invalid" };
  }
  if (!reason) return { accepted: false, reason: "native_test_manual_reason_missing" };
  return { accepted: true, kind: "manual", reasonCode, reason };
}

function parseChoiceText(block: string): ParsedChoiceText {
  const choiceText = singleBlock(block, "CHOICE_TEXT");
  if (!choiceText) return undefined;
  const choice = normalizeChoice(lineValue(choiceText, "CHOICE"));
  const text = singleBlock(choiceText, "TEXT")?.trim();
  return choice && text ? { choice, text } : undefined;
}

function blocks(text: string, marker: string): string[] {
  return [...text.matchAll(new RegExp(`${marker}_START\\s*([\\s\\S]*?)\\s*${marker}_END`, "g"))].map((match) => match[1] ?? "");
}

function singleBlock(text: string, marker: string): string | undefined {
  const found = blocks(text, marker);
  return found.length === 1 ? found[0] : undefined;
}

function lineValue(text: string, key: string): string | undefined {
  return new RegExp(`^${key}:\\s*(.+)$`, "m").exec(text)?.[1]?.trim();
}

function normalizeChoice(value: string | undefined): string | undefined {
  const choice = value?.trim().toUpperCase();
  return choice && /^[A-Z]$/.test(choice) ? choice : undefined;
}
