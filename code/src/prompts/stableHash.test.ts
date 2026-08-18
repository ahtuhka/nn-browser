import { describe, expect, it } from "vitest";
import { stableHash } from "./stableHash";

describe("stableHash", () => {
  it("matches standard SHA-256 vectors", () => {
    expect(stableHash("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(stableHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(stableHash("Привет")).toBe("dd679c0b9fd408a04148aa7d30c9df393f67b7227f65693fffe0ed6d0f0ade59");
  });

  it("does not preserve the known 32-bit identity collision", () => {
    expect(stableHash("ajspybqz")).not.toBe(stableHash("olelwpsn"));
  });
});
