import { normalizeAutomationSafetyText } from "./detectExplicitAiAssistanceProhibition";

export type BindingAcceptanceRisk = {
  category: "financial_obligation" | "binding_contract" | "screening_consent";
  excerpt: string;
};

const SUBMISSION_BOUNDARY = /(?:by\s+(?:applying|submitting)|(?:the\s+)?(?:application|submission).{0,30}(?:constitutes|authorizes?|means|is\s+acceptance)|нажимая.{0,35}отклик|подач[аеи]\s+отклика|отправляя\s+(?:форму|анкету)|отправк[аеи]\s+(?:формы|анкеты))/iu;
const ACCEPTANCE_ACTION = /(?:accept|agree|authorize|consent|constitutes|binding|акцепт|принима|соглаша|согласие|уполномоч)/iu;
const FINANCIAL = /(?:payroll\s+(?:loan|deduction)|personal\s+guarantee|loan|credit|debt|займ|кредит|удержан.{0,25}зарплат|личн.{0,20}поручительств)/iu;
const CONTRACT = /(?:service\s+bond|employment\s+bond|binding\s+(?:contract|agreement)|contract|offer|liquidated\s+damages|penalty|штраф|договор|оферт|контракт)/iu;
const SCREENING = /(?:background\s+check|security\s+check|security\s+screening|credit\s+check|проверк.{0,30}(?:безопасност|кредитн|биограф))/iu;

export function classifyBindingAcceptanceRisk(...values: Array<string | null | undefined>): BindingAcceptanceRisk | null {
  const text = normalizeAutomationSafetyText(...values);
  if (!text || !SUBMISSION_BOUNDARY.test(text) || !ACCEPTANCE_ACTION.test(text)) return null;
  const category = FINANCIAL.test(text)
    ? "financial_obligation"
    : CONTRACT.test(text)
      ? "binding_contract"
      : SCREENING.test(text)
        ? "screening_consent"
        : null;
  return category ? { category, excerpt: boundedExcerpt(text) } : null;
}

function boundedExcerpt(text: string): string {
  const match = SUBMISSION_BOUNDARY.exec(text);
  SUBMISSION_BOUNDARY.lastIndex = 0;
  const start = Math.max(0, (match?.index ?? 0) - 40);
  const excerpt = text.slice(start, start + 260).trim();
  return excerpt.length < text.length ? `${excerpt}…` : excerpt;
}
