import { describe, expect, it } from "vitest";
import type { SettingsDialogState } from "../../../../interface/external-surfaces/settings-dialog/settingsDialogModel";
import {
  clearFixturePreviewCockpitStorage,
  persistFixturePreviewSettings,
  subscribeStoredSettings,
} from "../../../../interface/src/adapters/fixture-preview/fixturePreviewUiStorage";

describe("shared settings storage", () => {
  it("notifies every mounted settings surface and stops after unsubscribe", () => {
    const first = { marker: "first" } as unknown as SettingsDialogState;
    const second = { marker: "second" } as unknown as SettingsDialogState;
    const firstSurface: Array<SettingsDialogState | null> = [];
    const secondSurface: Array<SettingsDialogState | null> = [];
    const unsubscribeFirst = subscribeStoredSettings((settings) => firstSurface.push(settings));
    const unsubscribeSecond = subscribeStoredSettings((settings) => secondSurface.push(settings));

    persistFixturePreviewSettings(first);
    unsubscribeFirst();
    persistFixturePreviewSettings(second);
    unsubscribeSecond();
    clearFixturePreviewCockpitStorage("settings");

    expect(firstSurface).toEqual([first]);
    expect(secondSurface).toEqual([first, second]);
  });
});
