import { api } from "../api";
/** A work order started from an unusual month on the Water page. It travels in the browser's history, like a circle drawn on the Map. */
export interface WaterStart { property: string; meterId: string; month: string; title: string; description: string; where: string }
export function readWater(property: string): WaterStart | undefined {
  const w = (history.state as { water?: WaterStart } | null)?.water;
  return w && w.property === property && w.meterId && w.month ? w : undefined;
}
/** Ties the month to the work order. The work order is already sent, so a failure here never shows as one. */
export const checking = (w: WaterStart, itemId: string) =>
  api("/api/app/water/work", { method: "PUT", body: { meterId: w.meterId, month: w.month, itemId } }).catch(() => undefined);
