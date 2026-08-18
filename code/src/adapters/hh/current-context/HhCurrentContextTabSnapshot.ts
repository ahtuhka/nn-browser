export type HhCurrentContextTabSnapshot = {
  tabId: number;
  url: string | null;
  title: string | null;
  active: boolean;
  windowId: number | null;
  index: number | null;
  status: "loading" | "complete" | "unloaded" | "unknown";
};

export function compareHhCurrentContextTabOrder(
  left: HhCurrentContextTabSnapshot,
  right: HhCurrentContextTabSnapshot,
): number {
  if (left.active !== right.active) return left.active ? -1 : 1;
  if (left.windowId !== right.windowId) return (left.windowId ?? 0) - (right.windowId ?? 0);
  return (left.index ?? 0) - (right.index ?? 0);
}
