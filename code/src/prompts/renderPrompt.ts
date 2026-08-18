import type { PromptTemplateId } from "./PromptTemplateId";
import { PROMPT_ASSET_PATHS, PROMPT_ASSET_TEXTS } from "./approvedPromptAssetManifest.generated";
import { sha256Hash } from "./stableHash";

export { stableHash } from "./stableHash";

export type PromptRenderResult = {
  templateId: PromptTemplateId;
  text: string;
  promptHash: string;
  disabledReason?: string;
};

type NodeLikeGlobal = {
  process?: {
    cwd?: () => string;
    versions?: { node?: string };
  };
};

type ChromeLikeGlobal = {
  chrome?: {
    runtime?: {
      getURL?: (path: string) => string;
    };
  };
};

export async function renderMissingAuthorApprovedPrompt(templateId: PromptTemplateId): Promise<PromptRenderResult> {
  return renderAuthorApprovedPrompt(templateId);
}

export async function renderAuthorApprovedPrompt(templateId: PromptTemplateId, snippets: Record<string, string> = {}): Promise<PromptRenderResult> {
  const templatePath = PROMPT_ASSET_PATHS[templateId];
  const template = templatePath ? await loadPromptAssetText(templatePath) : "";
  const placeholders = [...template.matchAll(/\{\{([^}]+)\}\}/g)].map((match) => match[1]!);
  const unresolved = placeholders.filter((key) => !Object.hasOwn(snippets, key));
  const text = template.replace(/\{\{([^}]+)\}\}/g, (placeholder, key: string) =>
    Object.hasOwn(snippets, key) ? snippets[key]! : placeholder);
  const missingPromptPath = missingAuthorApprovedPromptPath(template);
  return {
    templateId,
    text,
    promptHash: await sha256Hash(text),
    disabledReason: !templatePath || !template
      ? "missing_author_approved_prompt_text"
      : missingPromptPath
        ? `missing_author_approved_prompt_text:${missingPromptPath}`
        : unresolved.length
          ? `unresolved_prompt_snippets:${[...new Set(unresolved)].join(",")}`
          : undefined,
  };
}

export async function loadPromptAssetText(relativePath: string): Promise<string> {
  const normalizedPath = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const embedded = PROMPT_ASSET_TEXTS[normalizedPath];
  if (embedded !== undefined) return embedded;
  if (isNodeRuntime()) return loadPromptAssetTextFromDisk(normalizedPath);
  try {
    const response = await fetch(promptAssetUrl(normalizedPath));
    if (!response.ok) return "";
    return (await response.text()).replace(/\r\n/g, "\n");
  } catch {
    return "";
  }
}

async function loadPromptAssetTextFromDisk(relativePath: string): Promise<string> {
  const [{ readFileSync }, { resolve }] = await Promise.all([
    import(/* @vite-ignore */ "node:fs"),
    import(/* @vite-ignore */ "node:path"),
  ]);
  const cwd = ((globalThis as NodeLikeGlobal).process?.cwd?.() ?? ".");
  return readFileSync(resolve(cwd, "prompts", relativePath), "utf8").replace(/\r\n/g, "\n");
}

function isNodeRuntime(): boolean {
  return Boolean((globalThis as NodeLikeGlobal).process?.versions?.node);
}

function promptAssetUrl(normalizedPath: string): string {
  const chromeUrl = (globalThis as ChromeLikeGlobal).chrome?.runtime?.getURL?.(`prompts/${normalizedPath}`);
  if (chromeUrl) return chromeUrl;
  const moduleDir = new URL(".", import.meta.url);
  return new URL(["prompts", normalizedPath].join("/"), moduleDir).href;
}

function missingAuthorApprovedPromptPath(text: string): string | null {
  return /^MISSING_AUTHOR_APPROVED_PROMPT_TEXT:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? null;
}
