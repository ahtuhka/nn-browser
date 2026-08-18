import { describe, expect, it } from "vitest";
import {
  hhAccountFingerprintFromProviderIdentity,
  hhSubjectKeyFromProviderIdentity,
  parseHhCanonicalIdentityProbe,
} from "../adapters/hh/page-recognition/probes/hhCanonicalIdentityProbe";

const signedIn = { userType: "applicant", cryptedUserId: "a".repeat(64), hhid: "123456789" };
// Так страница выглядит сейчас: вход есть, номер аккаунта есть, а crypted-поле
// сайт больше не отдаёт.
const missingCrypted = { ...signedIn, cryptedUserId: "" };

describe("hh account fingerprint", () => {
  it("stays the same for the same account when the crypted field disappears", () => {
    expect(hhAccountFingerprintFromProviderIdentity(signedIn)).toBe(hhAccountFingerprintFromProviderIdentity(missingCrypted));
  });

  it("differs for another account", () => {
    expect(hhAccountFingerprintFromProviderIdentity({ ...signedIn, hhid: "987654321" }))
      .not.toBe(hhAccountFingerprintFromProviderIdentity(signedIn));
  });

  it("is refused for anyone who is not a signed-in applicant", () => {
    expect(hhAccountFingerprintFromProviderIdentity({ ...signedIn, userType: "anonymous", hhid: "" })).toBeNull();
    expect(hhAccountFingerprintFromProviderIdentity({ ...signedIn, userType: "employer" })).toBeNull();
    expect(hhAccountFingerprintFromProviderIdentity(null)).toBeNull();
  });

  it("carries the fingerprint out of the probe in both outcomes", () => {
    const ready = parseHhCanonicalIdentityProbe({ challenge: false, loginGate: false, identity: signedIn });
    expect(ready).toMatchObject({
      status: "ready",
      subjectKey: hhSubjectKeyFromProviderIdentity(signedIn),
      accountFingerprint: hhAccountFingerprintFromProviderIdentity(signedIn),
    });

    // Ключ собрать не из чего, но отпечаток есть — по нему аккаунт узнаётся.
    const unresolved = parseHhCanonicalIdentityProbe({ challenge: false, loginGate: false, identity: missingCrypted });
    expect(unresolved).toMatchObject({
      status: "unavailable",
      reason: "identity_unavailable",
      subjectKey: null,
      accountFingerprint: hhAccountFingerprintFromProviderIdentity(signedIn),
    });
  });
});
