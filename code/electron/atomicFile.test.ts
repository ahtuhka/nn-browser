import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { replaceFilePreservingTarget, writeFileAtomic } from "./atomicFile";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("atomic file writes", () => {
  it("replaces a file durably without leaving temporary files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-atomic-file-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "settings.json");
    await writeFile(path, "old", "utf8");

    await writeFileAtomic(path, "new");

    expect(await readFile(path, "utf8")).toBe("new");
    expect(await readdir(directory)).toEqual(["settings.json"]);
  });

  it("restores the previous target when the replacement fails after a Windows conflict", async () => {
    const conflict = Object.assign(new Error("occupied"), { code: "EEXIST" });
    const replacementFailure = new Error("replacement failed");
    const rename = vi.fn()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(replacementFailure)
      .mockResolvedValueOnce(undefined);
    const unlink = vi.fn().mockResolvedValue(undefined);

    await expect(replaceFilePreservingTarget("new", "current", { rename, unlink })).rejects.toBe(replacementFailure);

    expect(rename).toHaveBeenCalledTimes(4);
    expect(rename.mock.calls[1]?.[0]).toBe("current");
    expect(rename.mock.calls[2]).toEqual(["new", "current"]);
    expect(rename.mock.calls[3]?.[1]).toBe("current");
    expect(unlink).not.toHaveBeenCalled();
  });
});
