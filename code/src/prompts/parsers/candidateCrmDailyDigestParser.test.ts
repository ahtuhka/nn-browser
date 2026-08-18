import { describe, expect, it } from "vitest";
import { parseCandidateCrmDailyDigest } from "./candidateCrmDailyDigestParser";

const INPUT_HASH = `sha256:${"a".repeat(64)}`;
const RESPONSE = {
  schemaVersion: 1,
  analysisKind: "crm_daily_digest",
  inputHash: INPUT_HASH,
  headline: "Рекрутер ждёт ответа",
  brief: ["Ответьте сегодня — это живая возможность."],
  priorityActionIds: ["action-1"],
  risks: [],
  evidenceRefs: ["message:1"],
};

describe("Candidate CRM daily digest parser", () => {
  it("accepts only an exactly bound, allowlisted response", () => {
    expect(parseCandidateCrmDailyDigest(JSON.stringify(RESPONSE), INPUT_HASH, new Set(["action-1"]), new Set(["message:1"]))).toMatchObject({ headline: "Рекрутер ждёт ответа", priorityActionIds: ["action-1"] });
  });

  it("accepts the five risks promised by the rendered response schema", () => {
    const risks = ["Риск 1", "Риск 2", "Риск 3", "Риск 4", "Риск 5"];

    expect(parseCandidateCrmDailyDigest(JSON.stringify({ ...RESPONSE, risks }), INPUT_HASH, new Set(["action-1"]), new Set(["message:1"])).risks).toEqual(risks);
  });

  it("rejects output beyond the rendered response limits", () => {
    expect(() => parseCandidateCrmDailyDigest(JSON.stringify({ ...RESPONSE, risks: Array.from({ length: 6 }, (_, index) => `Риск ${index}`) }), INPUT_HASH, new Set(["action-1"]), new Set(["message:1"]))).toThrow("candidate_crm_daily_digest_invalid");
    expect(() => parseCandidateCrmDailyDigest(JSON.stringify({ ...RESPONSE, evidenceRefs: Array.from({ length: 21 }, (_, index) => `message:${index}`) }), INPUT_HASH, new Set(["action-1"]), new Set(Array.from({ length: 21 }, (_, index) => `message:${index}`)))).toThrow("candidate_crm_daily_digest_invalid");
  });

  it.each([
    [{ ...RESPONSE, inputHash: `sha256:${"b".repeat(64)}` }],
    [{ ...RESPONSE, priorityActionIds: ["invented"] }],
    [{ ...RESPONSE, evidenceRefs: ["invented"] }],
    [{ ...RESPONSE, hiddenInstruction: "bad" }],
    [{ ...RESPONSE, priorityActionIds: ["action-1", "action-1"] }],
  ])("rejects unbound or expanded output %#", (value) => {
    expect(() => parseCandidateCrmDailyDigest(JSON.stringify(value), INPUT_HASH, new Set(["action-1"]), new Set(["message:1"]))).toThrow("candidate_crm_daily_digest_invalid");
  });
});
