import { describe, expect, it } from "vitest";

import { validateLoginForm } from "../../../../interface/src/auth/LoginGate";

describe("panel login gate validation", () => {
  it("accepts a real-looking email and any non-empty password", () => {
    expect(validateLoginForm("ivan@mail.ru", "1")).toEqual({});
    expect(validateLoginForm("  user+work@example.co.uk  ", "любой пароль")).toEqual({});
  });

  it("rejects empty and malformed credentials", () => {
    expect(validateLoginForm("", "")).toMatchObject({ email: expect.any(String), password: expect.any(String) });
    expect(validateLoginForm("not-an-email", "password")).toMatchObject({ email: expect.any(String) });
    expect(validateLoginForm("user@example.com", "")).toMatchObject({ password: expect.any(String) });
  });
});
