import type { Event, RenderProcessGoneDetails, WebContents } from "electron";

const ERR_ABORTED = -3;
const ERROR_DESCRIPTION = /^ERR_[A-Z0-9_]+$/u;
const RENDERER_REASONS: ReadonlySet<RenderProcessGoneDetails["reason"]> = new Set([
  "clean-exit",
  "abnormal-exit",
  "killed",
  "crashed",
  "oom",
  "launch-failed",
  "integrity-failure",
  "memory-eviction",
]);

export type BrowserFailureState =
  | {
      kind: "load-failed";
      retryable: true;
      errorCode: number;
      errorDescription: string;
      validatedURL: string | null;
      isMainFrame: true;
    }
  | {
      kind: "renderer-gone";
      retryable: boolean;
      reason: RenderProcessGoneDetails["reason"];
      exitCode: number;
    };

export class BrowserFailureController {
  readonly #webContents: WebContents;
  readonly #onChange: (state: BrowserFailureState | null) => void;
  readonly #didFailLoad: (
    event: Event,
    errorCode: number,
    errorDescription: string,
    validatedURL: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number,
  ) => void;
  readonly #didFinishLoad: () => void;
  readonly #renderProcessGone: (event: Event, details: RenderProcessGoneDetails) => void;
  #state: BrowserFailureState | null = null;
  #disposed = false;

  constructor(
    webContents: WebContents,
    onChange: (state: BrowserFailureState | null) => void,
  ) {
    this.#webContents = webContents;
    this.#onChange = onChange;
    this.#didFailLoad = (
      _event,
      errorCode,
      errorDescription,
      validatedURL,
      isMainFrame,
    ) => {
      if (!isMainFrame || errorCode === ERR_ABORTED) return;
      this.#setState({
        kind: "load-failed",
        retryable: true,
        errorCode: normalizeInteger(errorCode),
        errorDescription: normalizeErrorDescription(errorDescription),
        validatedURL: normalizeFailureURL(validatedURL),
        isMainFrame: true,
      });
    };
    this.#didFinishLoad = () => this.#setState(null);
    this.#renderProcessGone = (_event, details) => {
      const reason = normalizeRendererReason(details.reason);
      this.#setState({
        kind: "renderer-gone",
        retryable: reason !== "clean-exit",
        reason,
        exitCode: normalizeInteger(details.exitCode),
      });
    };
    webContents.on("did-fail-load", this.#didFailLoad);
    webContents.on("did-finish-load", this.#didFinishLoad);
    webContents.on("render-process-gone", this.#renderProcessGone);
  }

  snapshot(): BrowserFailureState | null {
    return this.#state ? { ...this.#state } : null;
  }

  retry(): boolean {
    if (this.#disposed || !this.#state?.retryable || this.#webContents.isDestroyed()) return false;
    this.#setState(null);
    this.#webContents.reload();
    return true;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#webContents.removeListener("did-fail-load", this.#didFailLoad);
    this.#webContents.removeListener("did-finish-load", this.#didFinishLoad);
    this.#webContents.removeListener("render-process-gone", this.#renderProcessGone);
  }

  #setState(state: BrowserFailureState | null): void {
    if (this.#disposed) return;
    if (state === null && this.#state === null) return;
    this.#state = state;
    this.#onChange(this.snapshot());
  }
}

function normalizeFailureURL(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function normalizeErrorDescription(value: string): string {
  return ERROR_DESCRIPTION.test(value) && value.length <= 80 ? value : "ERR_FAILED";
}

function normalizeRendererReason(value: RenderProcessGoneDetails["reason"]): RenderProcessGoneDetails["reason"] {
  return RENDERER_REASONS.has(value) ? value : "abnormal-exit";
}

function normalizeInteger(value: number): number {
  return Number.isSafeInteger(value) ? value : -1;
}
