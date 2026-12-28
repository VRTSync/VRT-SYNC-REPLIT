import { and, inArray, max } from "drizzle-orm";
import { hubEvents } from "@workspace/db";
import type { db } from "../db";
/** Steps that hand a work order to someone, or answer for it. Messages and reminders don't restart the clock. */
const STEPS = [
  "sent",
  "routed",
  "rerouted",
  "not_ours",
  "acknowledged",
  "planned",
  "price_sent",
  "screened",
  "approved",
  "declined",
  "revision_asked",
  "crew_done",
  "reopened",
  "override_taken_back",
];
export async function latestStep(tx: Pick<typeof db, "select">, ids: string[]) {
  const rows = ids.length
    ? await tx
        .select({ id: hubEvents.itemId, at: max(hubEvents.at) })
        .from(hubEvents)
        .where(and(inArray(hubEvents.itemId, ids), inArray(hubEvents.kind, STEPS)))
        .groupBy(hubEvents.itemId)
    : [];
  return new Map(rows.map((r) => [r.id, r.at!]));
}
