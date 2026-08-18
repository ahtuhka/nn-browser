import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyDesktopAccountAutomationPreferences } from "../src/desktop/userSettings";
import { UserSettingsStore } from "./userSettingsStore";

const SPACE_ID = "11111111-1111-4111-8111-111111111111";
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function createStore(): Promise<{ path: string; store: UserSettingsStore }> {
  const directory = await mkdtemp(join(tmpdir(), "nn-user-settings-"));
  temporaryDirectories.push(directory);
  const path = join(directory, "user-settings.v1.json");
  const store = new UserSettingsStore(path);
  await store.initialize();
  return { path, store };
}

describe("UserSettingsStore", () => {
  it("persists an account off-switch across reloads", async () => {
    const { path, store } = await createStore();
    await store.update({
      section: "account_automation",
      value: {
        ...emptyDesktopAccountAutomationPreferences(),
        hh: { [SPACE_ID]: { resumeAutoRaiseEnabled: false } },
      },
    });

    const reloaded = new UserSettingsStore(path);
    await reloaded.initialize();

    expect(await reloaded.claimResumeUpkeepAttempt(SPACE_ID, 10_000)).toEqual({ allowed: false, reason: "disabled" });
  });

  it("keeps settings saved before ad blocking existed and reads the switch as off", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-user-settings-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "user-settings.v1.json");
    const cockpitSettings = {
      candidateProfile: { searchStrategy: "senior frontend", marketOffer: "", desiredPrice: "", stopFactors: "", contacts: "", coverLetterStylePreferences: null },
      savedFilterSettings: {
        unwantedEmployerRules: { mode: "all", employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" },
        unwantedKeywordRules: [],
      },
      workMode: {
        routeResponsePolicy: "respond_good_only",
        nativeTestAutomationPolicy: { mode: "disabled" },
        dailyResponseLimit: 40,
        responsePacingPolicy: { delayRangeSeconds: { min: 90, max: 90 } },
        schedulePolicy: { windowStartLocalTime: "09:00", windowEndLocalTime: "19:00" },
      },
      /* Ровно то, что лежит на дисках у пользователей до этой версии. */
      general: { themeMode: "light", soundsEnabled: true },
    };
    await writeFile(path, JSON.stringify({ schemaVersion: 1, revision: 3, cockpitSettings, workspaceFolder: null, accountAutomation: emptyDesktopAccountAutomationPreferences(), resumeUpkeepLastAttemptAt: {} }), "utf8");

    const store = new UserSettingsStore(path);
    await store.initialize();

    const restored = store.read().cockpitSettings;
    expect(restored?.candidateProfile.searchStrategy).toBe("senior frontend");
    expect(restored?.general).toEqual({ themeMode: "light", soundsEnabled: true, adBlockEnabled: false });
    /* Режим работы тоже появился позже. Тихий "collect" вместо догадки: он
       ничего не отправляет работодателям. */
    expect(restored?.workMode.runMode).toBe("collect");
    expect(restored?.workMode.dailyResponseLimit).toBe(40);
  });

  it("keeps a stored run mode across reloads", async () => {
    const { path, store } = await createStore();
    const cockpitSettings = {
      candidateProfile: { searchStrategy: "", marketOffer: "", desiredPrice: "", stopFactors: "", contacts: "", coverLetterStylePreferences: null },
      savedFilterSettings: { unwantedEmployerRules: { mode: "all" as const, employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" }, unwantedKeywordRules: [] },
      workMode: {
        runMode: "collect_plus_process_plus_respond" as const,
        routeResponsePolicy: "respond_good_only" as const,
        nativeTestAutomationPolicy: { mode: "disabled" as const },
        dailyResponseLimit: 40,
        responsePacingPolicy: { delayRangeSeconds: { min: 90, max: 90 } },
        schedulePolicy: { windowStartLocalTime: "09:00", windowEndLocalTime: "19:00" },
      },
      general: { themeMode: "light" as const, soundsEnabled: false, adBlockEnabled: false },
    };
    await store.update({ section: "cockpit", value: cockpitSettings });

    const reloaded = new UserSettingsStore(path);
    await reloaded.initialize();

    expect(reloaded.read().cockpitSettings?.workMode.runMode).toBe("collect_plus_process_plus_respond");
  });

  it("rejects a settings document whose run mode is not one of the three modes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-user-settings-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "user-settings.v1.json");
    const document = {
      schemaVersion: 1,
      revision: 1,
      cockpitSettings: {
        candidateProfile: { searchStrategy: "", marketOffer: "", desiredPrice: "", stopFactors: "", contacts: "", coverLetterStylePreferences: null },
        savedFilterSettings: { unwantedEmployerRules: { mode: "all", employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" }, unwantedKeywordRules: [] },
        workMode: {
          runMode: "collect_plus_respond",
          routeResponsePolicy: "respond_good_only",
          nativeTestAutomationPolicy: { mode: "disabled" },
          dailyResponseLimit: 40,
          responsePacingPolicy: { delayRangeSeconds: { min: 90, max: 90 } },
          schedulePolicy: { windowStartLocalTime: "09:00", windowEndLocalTime: "19:00" },
        },
        general: { themeMode: "light", soundsEnabled: true, adBlockEnabled: false },
      },
      workspaceFolder: null,
      accountAutomation: emptyDesktopAccountAutomationPreferences(),
      resumeUpkeepLastAttemptAt: {},
    };
    await writeFile(path, JSON.stringify(document), "utf8");

    const store = new UserSettingsStore(path);
    await store.initialize();

    expect(store.read().cockpitSettings).toBeNull();
  });

  it("still rejects a settings document whose ad block switch is not a boolean", async () => {
    const directory = await mkdtemp(join(tmpdir(), "nn-user-settings-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "user-settings.v1.json");
    const document = {
      schemaVersion: 1,
      revision: 1,
      cockpitSettings: {
        candidateProfile: { searchStrategy: "", marketOffer: "", desiredPrice: "", stopFactors: "", contacts: "", coverLetterStylePreferences: null },
        savedFilterSettings: { unwantedEmployerRules: { mode: "all", employerIdRules: [], employerNameTokenRules: [], booleanQuery: "" }, unwantedKeywordRules: [] },
        workMode: {
          routeResponsePolicy: "respond_good_only",
          nativeTestAutomationPolicy: { mode: "disabled" },
          dailyResponseLimit: 40,
          responsePacingPolicy: { delayRangeSeconds: { min: 90, max: 90 } },
          schedulePolicy: { windowStartLocalTime: "09:00", windowEndLocalTime: "19:00" },
        },
        general: { themeMode: "light", soundsEnabled: true, adBlockEnabled: "yes" },
      },
      workspaceFolder: null,
      accountAutomation: emptyDesktopAccountAutomationPreferences(),
      resumeUpkeepLastAttemptAt: {},
    };
    await writeFile(path, JSON.stringify(document), "utf8");

    const store = new UserSettingsStore(path);
    await store.initialize();

    expect(store.read().cockpitSettings).toBeNull();
  });

  it("atomically admits only one of two concurrent upkeep wakes", async () => {
    const { store } = await createStore();

    const claims = await Promise.all([
      store.claimResumeUpkeepAttempt(SPACE_ID, 10_000),
      store.claimResumeUpkeepAttempt(SPACE_ID, 10_000),
    ]);

    expect(claims).toEqual([
      { allowed: true },
      { allowed: false, reason: "not_due" },
    ]);
  });

  it("does not retry when the clock moves backwards", async () => {
    const { store } = await createStore();
    expect(await store.claimResumeUpkeepAttempt(SPACE_ID, 10_000)).toEqual({ allowed: true });
    expect(await store.claimResumeUpkeepAttempt(SPACE_ID, 9_000)).toEqual({ allowed: false, reason: "not_due" });
  });

  it("fails closed when both settings copies are corrupt", async () => {
    const { path } = await createStore();
    await writeFile(path, "{broken", "utf8");
    await writeFile(`${path}.bak`, "{also-broken", "utf8");
    const reloaded = new UserSettingsStore(path);
    await reloaded.initialize();

    expect(await reloaded.claimResumeUpkeepAttempt(SPACE_ID, 10_000)).toEqual({ allowed: false, reason: "settings_unreadable" });
  });
});
