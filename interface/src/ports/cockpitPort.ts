import type { CockpitUiCommand, CockpitUiState } from "../model/cockpitUiState"
import type { CockpitRuntimeViewProjection } from "../model/cockpitRuntimeViewProjection"

export type CockpitSnapshot = CockpitUiState

export type CockpitPort = {
  getInitialSnapshot(): Promise<CockpitSnapshot> | CockpitSnapshot
  dispatch(command: CockpitUiCommand, snapshot: CockpitSnapshot): Promise<CockpitSnapshot> | CockpitSnapshot
  selectCockpitRuntimeViewProjection(snapshot: CockpitSnapshot): CockpitRuntimeViewProjection
  subscribe?(listener: (snapshot: CockpitSnapshot) => void): () => void
}
