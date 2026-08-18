import { describe, expect, it, vi } from "vitest";

import { resolveBrowserFavicon, type BrowserFaviconFetch } from "./browserFavicon";

const PAGE = "https://example.com/page";
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

describe("resolveBrowserFavicon", () => {
  it("accepts validated base64 and percent-encoded raster data URLs", async () => {
    const fetcher = vi.fn<BrowserFaviconFetch>();
    const base64 = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
    expect(await resolveBrowserFavicon([base64], PAGE, fetcher)).toBe(base64);
    expect(await resolveBrowserFavicon(["data:image/png,%89PNG%0D%0A%1A%0A%01"], PAGE, fetcher)).toBe(base64);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects unsafe, malformed, mismatched, and oversized data URLs", async () => {
    const oversized = Buffer.concat([Buffer.from(PNG), Buffer.alloc(256 * 1024)]).toString("base64");
    const fetcher = vi.fn<BrowserFaviconFetch>();
    for (const candidate of [
      "data:image/svg+xml,<svg/>",
      "data:text/html;base64,PGgxPm5vPC9oMT4=",
      "data:image/png;base64,PGgxPm5vPC9oMT4=",
      "data:image/png;base64,***",
      `data:image/png;base64,${oversized}`,
      "data:image/png;base64,iVBORw0KGgo=\n",
    ]) {
      expect(await resolveBrowserFavicon([candidate], PAGE, fetcher)).toBeNull();
    }
  });

  it("fetches only same-origin HTTP(S) candidates without redirects and chooses the first usable one", async () => {
    const fetcher = vi.fn<BrowserFaviconFetch>(async (input) => {
      if (input.endsWith("bad.png")) return response(Uint8Array.from([1, 2, 3]), "image/png");
      return response(PNG, "image/png");
    });
    const result = await resolveBrowserFavicon([
      "https://other.example/icon.png",
      "https://user:secret@example.com/icon.png",
      "file:///secret.ico",
      "/bad.png",
      "/good.png",
    ], PAGE, fetcher);

    expect(result).toBe(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenNthCalledWith(1, "https://example.com/bad.png", { redirect: "error" });
    expect(fetcher).toHaveBeenNthCalledWith(2, "https://example.com/good.png", { redirect: "error" });
  });

  it("accepts every supported raster MIME only when its signature matches", async () => {
    const fixtures: Array<[string, Uint8Array]> = [
      ["image/png", PNG],
      ["image/jpeg", Uint8Array.from([0xff, 0xd8, 0xff, 0x01])],
      ["image/gif", Buffer.from("GIF89a!")],
      ["image/webp", Buffer.from("RIFF1234WEBP")],
      ["image/x-icon", Uint8Array.from([0, 0, 1, 0, 1, 0])],
      ["image/vnd.microsoft.icon", Uint8Array.from([0, 0, 1, 0, 1, 0])],
    ];
    for (const [mimeType, bytes] of fixtures) {
      const fetcher: BrowserFaviconFetch = async () => response(bytes, `${mimeType}; charset=binary`);
      expect(await resolveBrowserFavicon(["/icon"], PAGE, fetcher)).toBe(`data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`);
    }
  });

  it("rejects bad responses, declared oversize bodies, and cross-origin response URLs", async () => {
    const crossOriginResponse = response(PNG, "image/png");
    Object.defineProperty(crossOriginResponse, "url", { value: "https://other.example/icon.png" });
    const cases = [
      new Response(PNG.buffer as ArrayBuffer, { status: 404, headers: { "content-type": "image/png" } }),
      response(PNG, "image/svg+xml"),
      response(PNG, "text/html"),
      response(PNG, "image/png", { "content-length": String(256 * 1024 + 1) }),
      response(PNG, "image/png", { "content-length": "invalid" }),
      crossOriginResponse,
    ];
    for (const candidate of cases) {
      expect(await resolveBrowserFavicon(["/icon.png"], PAGE, async () => candidate)).toBeNull();
    }
  });

  it("stops streaming bodies above 256 KiB even when content-length is absent", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PNG);
        controller.enqueue(new Uint8Array(256 * 1024));
      },
      cancel() { cancelled = true; },
    });
    const oversized = new Response(body, { headers: { "content-type": "image/png" } });

    expect(await resolveBrowserFavicon(["/huge.png"], PAGE, async () => oversized)).toBeNull();
    expect(cancelled).toBe(true);
  });

  it("shares one 256 KiB body budget across all candidates", async () => {
    const invalid = new Uint8Array(200 * 1024);
    const valid = new Uint8Array(100 * 1024);
    valid.set(PNG);
    const fetcher = vi.fn<BrowserFaviconFetch>()
      .mockResolvedValueOnce(response(invalid, "image/png"))
      .mockResolvedValueOnce(response(valid, "image/png", { "content-length": String(valid.byteLength) }));

    expect(await resolveBrowserFavicon(["/invalid.png", "/valid.png"], PAGE, fetcher)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid page URLs and continues after fetch failures", async () => {
    const fetcher = vi.fn<BrowserFaviconFetch>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(response(PNG, "image/png"));
    expect(await resolveBrowserFavicon(["/icon.png"], "file:///page", fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await resolveBrowserFavicon(["/first.png", "/second.png"], PAGE, fetcher)).not.toBeNull();
  });
});

function response(bytes: Uint8Array, mimeType: string, headers: Record<string, string> = {}): Response {
  return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
    headers: { "content-type": mimeType, ...headers },
  });
}
