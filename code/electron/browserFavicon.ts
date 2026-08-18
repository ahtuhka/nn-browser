const MAX_FAVICON_BYTES = 256 * 1024;

const RASTER_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;

export type BrowserFaviconFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function resolveBrowserFavicon(
  candidates: readonly string[],
  pageUrl: string,
  fetcher: BrowserFaviconFetch,
  signal?: AbortSignal,
): Promise<string | null> {
  const page = safeHttpUrl(pageUrl);
  if (!page) return null;
  let remainingBytes = MAX_FAVICON_BYTES;

  for (const candidate of candidates) {
    if (signal?.aborted || remainingBytes <= 0) break;
    if (typeof candidate !== "string" || !candidate || CONTROL_CHARACTER_PATTERN.test(candidate)) continue;

    if (candidate.toLowerCase().startsWith("data:")) {
      const decoded = parseRasterDataUrl(candidate, remainingBytes);
      if (!decoded) continue;
      remainingBytes -= decoded.byteLength;
      if (decoded.dataUrl) return decoded.dataUrl;
      continue;
    }

    const url = safeHttpUrl(candidate, page);
    if (!url || url.origin !== page.origin) continue;

    try {
      const response = await fetcher(url.href, { redirect: "error", ...(signal ? { signal } : {}) });
      if (!response.ok || !safeResponseUrl(response.url, page.origin)) continue;

      const mimeType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
      if (!RASTER_MIME_TYPES.has(mimeType)) continue;

      const declaredLength = response.headers.get("content-length");
      if (declaredLength !== null && (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > remainingBytes)) continue;

      const body = await readBoundedBody(response.body, remainingBytes);
      remainingBytes -= Math.min(remainingBytes, body.byteLength);
      if (!body.bytes || !matchesRasterSignature(mimeType, body.bytes)) continue;
      return toDataUrl(mimeType, body.bytes);
    } catch {
      // A bad candidate must not prevent later favicon candidates from being tried.
    }
  }

  return null;
}

function safeHttpUrl(value: string, base?: URL): URL | null {
  if (!value || CONTROL_CHARACTER_PATTERN.test(value)) return null;
  try {
    const url = base ? new URL(value, base) : new URL(value);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function safeResponseUrl(value: string, expectedOrigin: string): boolean {
  if (!value) return true;
  const url = safeHttpUrl(value);
  return url?.origin === expectedOrigin;
}

function parseRasterDataUrl(value: string, maxBytes: number): { dataUrl: string | null; byteLength: number } | null {
  const comma = value.indexOf(",");
  if (comma < 0) return null;
  const metadata = value.slice(5, comma).split(";");
  const mimeType = metadata[0]?.trim().toLowerCase() ?? "";
  if (!RASTER_MIME_TYPES.has(mimeType) || metadata.length > 2) return null;
  const base64 = metadata.length === 2 && metadata[1].toLowerCase() === "base64";
  if (metadata.length === 2 && !base64) return null;

  const bytes = base64
    ? decodeBase64(value.slice(comma + 1), maxBytes)
    : decodePercentEncoded(value.slice(comma + 1), maxBytes);
  if (!bytes) return null;
  return {
    dataUrl: matchesRasterSignature(mimeType, bytes) ? toDataUrl(mimeType, bytes) : null,
    byteLength: bytes.byteLength,
  };
}

function decodeBase64(value: string, maxBytes: number): Uint8Array | null {
  if (!value || value.length > Math.ceil(maxBytes / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.byteLength <= maxBytes ? bytes : null;
}

function decodePercentEncoded(value: string, maxBytes: number): Uint8Array | null {
  const bytes: number[] = [];
  for (let index = 0; index < value.length;) {
    if (value[index] === "%") {
      const encoded = value.slice(index + 1, index + 3);
      if (!/^[\da-f]{2}$/iu.test(encoded)) return null;
      bytes.push(Number.parseInt(encoded, 16));
      index += 3;
    } else {
      const codePoint = value.codePointAt(index);
      if (codePoint === undefined) return null;
      bytes.push(...new TextEncoder().encode(String.fromCodePoint(codePoint)));
      index += codePoint > 0xffff ? 2 : 1;
    }
    if (bytes.length > maxBytes) return null;
  }
  return bytes.length ? Uint8Array.from(bytes) : null;
}

async function readBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ bytes: Uint8Array | null; byteLength: number }> {
  if (!body) return { bytes: null, byteLength: 0 };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { bytes: null, byteLength: length };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!length) return { bytes: null, byteLength: 0 };
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, byteLength: length };
}

function matchesRasterSignature(mimeType: string, bytes: Uint8Array): boolean {
  if (mimeType === "image/png") return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mimeType === "image/jpeg") return startsWith(bytes, [0xff, 0xd8, 0xff]);
  if (mimeType === "image/gif") return ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a";
  if (mimeType === "image/webp") return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP";
  return startsWith(bytes, [0x00, 0x00, 0x01, 0x00]) && bytes.byteLength >= 6;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.byteLength >= signature.length && signature.every((byte, index) => bytes[index] === byte);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.byteLength < offset + length) return "";
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function toDataUrl(mimeType: string, bytes: Uint8Array): string {
  return `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
}
