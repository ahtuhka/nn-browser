export function suppressAutomaticPasskeyMediation(): void {
  const install = () => {
    const credentialsPrototype = globalThis.CredentialsContainer?.prototype
      ?? (globalThis.navigator?.credentials ? Object.getPrototypeOf(globalThis.navigator.credentials) : undefined);
    const getDescriptor = credentialsPrototype && Object.getOwnPropertyDescriptor(credentialsPrototype, "get");
    const originalGet = getDescriptor?.value;
    if (!credentialsPrototype || typeof originalGet !== "function") return false;
    Object.defineProperty(credentialsPrototype, "get", {
      ...getDescriptor,
      value(this: CredentialsContainer, options?: CredentialRequestOptions) {
        if (options?.mediation === "conditional" && options.publicKey) return new Promise<Credential | null>(() => undefined);
        return Reflect.apply(originalGet, this, [options]) as Promise<Credential | null>;
      },
    });
    return true;
  };
  if (install()) return;
  let attempts = 0;
  const retry = () => {
    if (install() || ++attempts >= 50) return;
    setTimeout(retry, 0);
  };
  setTimeout(retry, 0);
}
