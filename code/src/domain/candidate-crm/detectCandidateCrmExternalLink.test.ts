import { describe, expect, it } from "vitest";
import { candidateCrmMessageHasExternalLink } from "./detectCandidateCrmExternalLink";

describe("candidateCrmMessageHasExternalLink", () => {
  it("recognizes direct external links and HH away redirects", () => {
    expect(candidateCrmMessageHasExternalLink({ text: "Созвон: https://meet.google.com/abc-defg-hij" })).toBe(true);
    expect(candidateCrmMessageHasExternalLink({ text: "Откройте https://hh.ru/away?to=https%3A%2F%2Fexample.com%2Ftest" })).toBe(true);
  });

  it("reads structured resource hrefs without treating ordinary HH links as external", () => {
    expect(candidateCrmMessageHasExternalLink({
      structuredResources: [{ kind: "ACTION", attributes: { href: "https://calendar.example.org/interview/42" } }],
    })).toBe(true);
    expect(candidateCrmMessageHasExternalLink({
      text: "https://hh.ru/applicant/negotiations",
      structuredResources: [{ kind: "VACANCY", attributes: { href: "https://hh.ru/vacancy/42" } }],
    })).toBe(false);
  });

  it("ignores malformed text and link-check flags without URL evidence", () => {
    expect(candidateCrmMessageHasExternalLink({ text: "https://", shouldCheckLinks: true })).toBe(false);
    expect(candidateCrmMessageHasExternalLink({ shouldCheckLinks: true })).toBe(false);
  });
});
