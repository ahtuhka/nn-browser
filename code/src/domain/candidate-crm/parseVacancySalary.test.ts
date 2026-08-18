import { describe, expect, it } from "vitest";
import { parseVacancySalary } from "./parseVacancySalary";

describe("parseVacancySalary", () => {
  it("normalizes a Russian monthly range without losing tax semantics", () => {
    expect(parseVacancySalary("от 200 000 до 260 000 ₽ на руки")).toMatchObject({
      minimum: 200_000,
      maximum: 260_000,
      currency: "RUB",
      period: "unknown",
      gross: false,
      monthlyMidpoint: 230_000,
    });
  });

  it("normalizes annual pay and preserves open bounds", () => {
    expect(parseVacancySalary("от 2 400 000 ₽ в год, до вычета налогов")).toMatchObject({
      minimum: 2_400_000,
      maximum: null,
      period: "year",
      gross: true,
      monthlyMinimum: 200_000,
      monthlyMidpoint: 200_000,
    });
  });

  it("distinguishes an exact salary from an upper-only bound", () => {
    expect(parseVacancySalary("200 000 ₽ в месяц")).toMatchObject({
      minimum: 200_000,
      maximum: 200_000,
      monthlyMidpoint: 200_000,
    });
    expect(parseVacancySalary("до 250 000 ₽ в месяц")).toMatchObject({
      minimum: null,
      maximum: 250_000,
      monthlyMidpoint: 250_000,
    });
  });

  it("rejects absent and non-numeric salaries", () => {
    expect(parseVacancySalary("не указана")).toBeNull();
    expect(parseVacancySalary(undefined)).toBeNull();
  });
});
