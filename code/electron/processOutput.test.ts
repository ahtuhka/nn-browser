import { describe, expect, it } from "vitest";
import { rethrowUnlessBrokenPipe } from "./processOutput";

describe("process output guard", () => {
  it("ignores a detached launcher's closed pipe without hiding other stream failures", () => {
    expect(() => rethrowUnlessBrokenPipe(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }))).not.toThrow();
    expect(() => rethrowUnlessBrokenPipe(Object.assign(new Error("stream failed"), { code: "EIO" }))).toThrow("stream failed");
  });
});
