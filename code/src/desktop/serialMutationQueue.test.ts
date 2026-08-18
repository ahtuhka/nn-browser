import { describe, expect, it } from "vitest";
import { SerialMutationQueue } from "./serialMutationQueue";

describe("desktop mutation queue", () => {
  it("serializes async updates without losing one and drains after a failure", async () => {
    const queue = new SerialMutationQueue();
    let revision = 0;
    const increment = () => queue.run(async () => {
      const current = revision;
      await Promise.resolve();
      revision = current + 1;
    });

    expect(queue.isIdle()).toBe(true);
    await Promise.all([increment(), increment()]);
    expect(revision).toBe(2);
    await expect(queue.run(async () => { throw new Error("expected"); })).rejects.toThrow("expected");
    await queue.waitForIdle();
    expect(queue.isIdle()).toBe(true);
    await increment();
    expect(revision).toBe(3);
  });
});
