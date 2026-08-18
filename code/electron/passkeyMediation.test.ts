import { afterEach, describe, expect, it, vi } from "vitest";
import { suppressAutomaticPasskeyMediation } from "./passkeyMediation";

const globals = globalThis as unknown as Record<string, unknown>;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

afterEach(() => {
  delete globals.CredentialsContainer;
  delete globals.PublicKeyCredential;
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  else delete globals.navigator;
  vi.useRealTimers();
});

describe("automatic passkey mediation", () => {
  it("keeps conditional requests silent without blocking explicit passkey requests", async () => {
    const originalGet = vi.fn(async () => "explicit-passkey");
    class TestCredentialsContainer {}
    Object.defineProperty(TestCredentialsContainer.prototype, "get", { configurable: true, value: originalGet });
    class TestPublicKeyCredential {
      static async isConditionalMediationAvailable() { return true; }
    }
    globals.CredentialsContainer = TestCredentialsContainer;
    globals.PublicKeyCredential = TestPublicKeyCredential;

    suppressAutomaticPasskeyMediation();

    expect(await TestPublicKeyCredential.isConditionalMediationAvailable()).toBe(true);
    const get = Object.getOwnPropertyDescriptor(TestCredentialsContainer.prototype, "get")?.value as (options: unknown) => Promise<unknown>;
    const conditional = get.call({}, { mediation: "conditional", publicKey: {} });
    expect(await Promise.race([conditional.then(() => "settled"), Promise.resolve("pending")])).toBe("pending");
    expect(originalGet).not.toHaveBeenCalled();
    await get.call({}, { mediation: "required", publicKey: {} });
    expect(originalGet).toHaveBeenCalledOnce();
  });

  it("installs during preload before CredentialsContainer becomes a window global", async () => {
    const originalGet = vi.fn(async () => "explicit-passkey");
    class TestCredentialsContainer {}
    Object.defineProperty(TestCredentialsContainer.prototype, "get", { configurable: true, value: originalGet });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { credentials: new TestCredentialsContainer() },
    });

    suppressAutomaticPasskeyMediation();

    const get = Object.getOwnPropertyDescriptor(TestCredentialsContainer.prototype, "get")?.value as (options: unknown) => Promise<unknown>;
    const conditional = get.call({}, { mediation: "conditional", publicKey: {} });
    expect(await Promise.race([conditional.then(() => "settled"), Promise.resolve("pending")])).toBe("pending");
    expect(originalGet).not.toHaveBeenCalled();
    await get.call({}, { mediation: "required", publicKey: {} });
    expect(originalGet).toHaveBeenCalledOnce();
  });

  it("waits briefly for the WebAuthn prototype during early document startup", async () => {
    vi.useFakeTimers();
    const originalGet = vi.fn(async () => "explicit-passkey");
    class TestCredentialsContainer {}
    Object.defineProperty(TestCredentialsContainer.prototype, "get", { configurable: true, value: originalGet });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });

    suppressAutomaticPasskeyMediation();
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { credentials: new TestCredentialsContainer() },
    });
    await vi.runAllTimersAsync();

    const get = Object.getOwnPropertyDescriptor(TestCredentialsContainer.prototype, "get")?.value as (options: unknown) => Promise<unknown>;
    const conditional = get.call({}, { mediation: "conditional", publicKey: {} });
    expect(await Promise.race([conditional.then(() => "settled"), Promise.resolve("pending")])).toBe("pending");
    expect(originalGet).not.toHaveBeenCalled();
  });
});
