import { EventEmitter } from "node:events";
import type { Event, RenderProcessGoneDetails, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";

import { BrowserFailureController } from "./browserFailureState";

describe("BrowserFailureController", () => {
  it("ignores subframe failures and aborted main-frame navigations", () => {
    const fixture = createFixture();
    emitLoadFailure(fixture.webContents, { isMainFrame: false });
    emitLoadFailure(fixture.webContents, { errorCode: -3 });

    expect(fixture.controller.snapshot()).toBeNull();
    expect(fixture.onChange).not.toHaveBeenCalled();
    fixture.controller.dispose();
  });

  it("does not emit a redundant clear state after an ordinary successful load", () => {
    const fixture = createFixture();
    fixture.webContents.emit("did-finish-load");
    expect(fixture.onChange).not.toHaveBeenCalled();
    fixture.controller.dispose();
  });

  it("normalizes a main-frame load failure and exposes an actionable retry", () => {
    const fixture = createFixture();
    emitLoadFailure(fixture.webContents, {
      errorCode: -105,
      errorDescription: "ERR_NAME_NOT_RESOLVED",
      validatedURL: "https://user:password@example.com/private?token=secret#fragment",
    });

    expect(fixture.controller.snapshot()).toEqual({
      kind: "load-failed",
      retryable: true,
      errorCode: -105,
      errorDescription: "ERR_NAME_NOT_RESOLVED",
      validatedURL: "https://example.com",
      isMainFrame: true,
    });
    expect(fixture.controller.retry()).toBe(true);
    expect(fixture.webContents.reload).toHaveBeenCalledOnce();
    expect(fixture.controller.snapshot()).toBeNull();
    fixture.controller.dispose();
  });

  it("normalizes renderer exits and does not retry a clean exit", () => {
    const fixture = createFixture();
    emitRendererGone(fixture.webContents, { reason: "crashed", exitCode: 9 });

    expect(fixture.controller.snapshot()).toEqual({
      kind: "renderer-gone",
      retryable: true,
      reason: "crashed",
      exitCode: 9,
    });
    expect(fixture.controller.retry()).toBe(true);

    emitRendererGone(fixture.webContents, { reason: "clean-exit", exitCode: 0 });
    expect(fixture.controller.snapshot()).toMatchObject({ retryable: false, reason: "clean-exit" });
    expect(fixture.controller.retry()).toBe(false);
    fixture.controller.dispose();
  });

  it("refuses retry after destruction and clears failure after a successful load", () => {
    const fixture = createFixture();
    emitLoadFailure(fixture.webContents);
    fixture.webContents.destroyed = true;
    expect(fixture.controller.retry()).toBe(false);
    expect(fixture.webContents.reload).not.toHaveBeenCalled();

    fixture.webContents.emit("did-finish-load");
    expect(fixture.controller.snapshot()).toBeNull();
    fixture.controller.dispose();
  });

  it("sanitizes untrusted descriptions and removes every listener on disposal", () => {
    const fixture = createFixture();
    emitLoadFailure(fixture.webContents, {
      errorDescription: "password=hunter2\n",
      validatedURL: "file:///private",
    });
    expect(fixture.controller.snapshot()).toMatchObject({
      errorDescription: "ERR_FAILED",
      validatedURL: null,
    });

    fixture.controller.dispose();
    expect(fixture.webContents.listenerCount("did-fail-load")).toBe(0);
    expect(fixture.webContents.listenerCount("did-finish-load")).toBe(0);
    expect(fixture.webContents.listenerCount("render-process-gone")).toBe(0);
    expect(fixture.controller.retry()).toBe(false);
  });
});

class FakeWebContents extends EventEmitter {
  destroyed = false;
  reload = vi.fn();
  isDestroyed = () => this.destroyed;
}

function createFixture() {
  const webContents = new FakeWebContents();
  const onChange = vi.fn();
  const controller = new BrowserFailureController(webContents as unknown as WebContents, onChange);
  return { webContents, onChange, controller };
}

function emitLoadFailure(
  webContents: EventEmitter,
  overrides: {
    errorCode?: number;
    errorDescription?: string;
    validatedURL?: string;
    isMainFrame?: boolean;
  } = {},
): void {
  webContents.emit(
    "did-fail-load",
    {} as Event,
    overrides.errorCode ?? -105,
    overrides.errorDescription ?? "ERR_NAME_NOT_RESOLVED",
    overrides.validatedURL ?? "https://example.com/private",
    overrides.isMainFrame ?? true,
    1,
    2,
  );
}

function emitRendererGone(webContents: EventEmitter, details: RenderProcessGoneDetails): void {
  webContents.emit("render-process-gone", {} as Event, details);
}
