import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/*
  Разделение двух конфигураций electron-builder.

  Dev-путь (`desktop:pack`) обязан работать без канала обновлений и без
  сертификата. Релизный путь обязан, наоборот, останавливаться, пока их нет,
  и говорить, что именно заполнить. Проверяется на реальных файлах, потому что
  ценность здесь ровно в том, что́ произойдёт при запуске сборки.
*/

const projectRoot = resolve(import.meta.dirname, "..", "..");
const requireFromProject = createRequire(resolve(projectRoot, "package.json"));

function loadBuilderConfig(file: string): Record<string, unknown> {
  const path = resolve(projectRoot, file);
  delete requireFromProject.cache[requireFromProject.resolve(path)];
  return requireFromProject(path) as Record<string, unknown>;
}

const originalUpdateUrl = process.env.NN_UPDATE_URL;

afterEach(() => {
  if (originalUpdateUrl === undefined) delete process.env.NN_UPDATE_URL;
  else process.env.NN_UPDATE_URL = originalUpdateUrl;
});

describe("release channel configuration", () => {
  it("packs a development build without an update url or a signing certificate", () => {
    delete process.env.NN_UPDATE_URL;

    const config = loadBuilderConfig("electron-builder.dev.config.cjs");

    expect(config.forceCodeSigning).toBe(false);
    expect(config.publish).toBeUndefined();
    expect(config.appId).toBe("com.nn.browser");
    /* Неподписанная сборка не должна уметь выпускать установщик. */
    expect(config.artifactBuildStarted).toContain("rejectDesktopDevArtifacts");
    /* Ключевое для dev-безопасности: без `extends` electron-builder не подтянет
       релизную конфигурацию из package.json и не потребует NN_UPDATE_URL. */
    expect(config.extends).toBeUndefined();
  });

  it("refuses a distributable build without the public update url and says what to set", () => {
    delete process.env.NN_UPDATE_URL;

    expect(() => loadBuilderConfig("electron-builder.config.cjs")).toThrow(/NN_UPDATE_URL/);
    expect(() => loadBuilderConfig("electron-builder.config.cjs")).toThrow(/blockmap/);
  });

  it("publishes one generic channel once the update url is configured", () => {
    process.env.NN_UPDATE_URL = "https://updates.example.com/nn-browser/";

    const config = loadBuilderConfig("electron-builder.config.cjs");

    expect(config.forceCodeSigning).toBe(true);
    expect(config.publish).toEqual([{ provider: "generic", url: "https://updates.example.com/nn-browser/", channel: "latest" }]);
  });

  it("rejects an update origin that is not a credential-free public https directory", () => {
    for (const value of [
      "http://updates.example.com/",
      "https://user:secret@updates.example.com/",
      "https://updates.example.com/?token=1",
      "https://localhost/",
      "https://192.0.2.10/",
      "https://updates.internal/",
    ]) {
      process.env.NN_UPDATE_URL = value;
      expect(() => loadBuilderConfig("electron-builder.config.cjs")).toThrow();
    }
  });

  it("keeps the per-user one-click installer that makes updates land without a reinstall", () => {
    delete process.env.NN_UPDATE_URL;

    const config = loadBuilderConfig("electron-builder.dev.config.cjs");

    /* perMachine потребовал бы UAC на каждое обновление, а смена
       allowToChangeInstallationDirectory развела бы установки по разным папкам. */
    expect(config.nsis).toMatchObject({ oneClick: true, perMachine: false, allowToChangeInstallationDirectory: false, deleteAppDataOnUninstall: false });
    expect((config.win as { verifyUpdateCodeSignature?: boolean }).verifyUpdateCodeSignature).toBe(true);
  });

  it("still blocks a release while the Windows publisher subject is a placeholder", () => {
    const { readConfiguredPinnedPublisher, readPinnedPublisher } = requireFromProject(
      resolve(projectRoot, "scripts", "release", "readPinnedPublisher.cjs"),
    ) as { readConfiguredPinnedPublisher: () => string; readPinnedPublisher: () => string };

    expect(readPinnedPublisher()).toMatch(/^CN=/);
    expect(() => readConfiguredPinnedPublisher()).toThrow(/publisher subject/i);
  });
});

describe("published update artifacts", () => {
  const { assertPublishableUpdateArtifacts } = requireFromProject(
    resolve(projectRoot, "scripts", "release", "verifyWindowsArtifacts.cjs"),
  ) as { assertPublishableUpdateArtifacts: (artifactPaths: string[], expectsNsis: boolean) => string[] };

  const release = (name: string) => resolve(projectRoot, "release-desktop", name);
  const installer = release("NN-Browser-Setup-1.0.0.exe");

  it("accepts an installer published with its block map and channel manifest", () => {
    expect(assertPublishableUpdateArtifacts([installer, `${installer}.blockmap`, release("latest.yml")], true)).toEqual([installer]);
  });

  it("refuses a channel that would force a full download on every update", () => {
    expect(() => assertPublishableUpdateArtifacts([installer, release("latest.yml")], true)).toThrow(/block map/i);
  });

  it("refuses a build that produced no update channel manifest", () => {
    expect(() => assertPublishableUpdateArtifacts([installer, `${installer}.blockmap`], true)).toThrow(/latest\.yml/);
  });

  it("refuses an NSIS build that produced no installer at all", () => {
    expect(() => assertPublishableUpdateArtifacts([], true)).toThrow(/no executable installer/i);
  });

  it("leaves non-NSIS builds alone", () => {
    expect(assertPublishableUpdateArtifacts([], false)).toEqual([]);
  });
});
