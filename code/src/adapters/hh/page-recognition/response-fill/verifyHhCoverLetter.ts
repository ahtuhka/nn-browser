export type HhCoverLetterVerification = {
  exactMatch: boolean;
  actualText: string | null;
  target: "pre_submit" | "followup" | "missing";
};

export function verifyHhCoverLetter(field: HTMLTextAreaElement | HTMLInputElement | null, expected: string, target: HhCoverLetterVerification["target"]): HhCoverLetterVerification {
  return { exactMatch: Boolean(field && field.value === expected), actualText: field?.value ?? null, target: field ? target : "missing" };
}
