import { useFixturePreviewCockpitController } from "./fixture-preview/useFixturePreviewCockpitController"
import { useRuntimeConnectedCockpitController } from "./runtime-connected/useRuntimeConnectedCockpitController"
import { hasChromeRuntime } from "./runtime-connected/chromeRuntimeCockpitPort"
import type { CockpitController } from "../ports/cockpitController"

function useFixtureCockpitController(): CockpitController {
  return useFixturePreviewCockpitController("fixture_preview")
}

const useSelectedCockpitController = hasChromeRuntime()
  ? useRuntimeConnectedCockpitController
  : useFixtureCockpitController

export function useCockpitController(): CockpitController {
  return useSelectedCockpitController()
}
