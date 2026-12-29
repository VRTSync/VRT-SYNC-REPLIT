import { uploadFiles } from "../create/send";
import { cents } from "../create/validate";
import { instant } from "./validate";
import { placeOf } from "./Complete";
import type { Props } from "./Fields";
export async function payload(p: Props, urls: Map<string, string>, progress: (s: string) => void) {
  const { action: key, item: i, d, confirmation } = p,
    v = d.v;
  const { photos, quotePdf: pdf } = await uploadFiles(d.photos, d.pdf, urls, progress);
  const note = v.note?.trim() || undefined,
    reason = v.reason?.trim(),
    round = i.price?.round,
    plannedDate = v.plannedDate || null,
    crewUserId = v.crewUserId || null,
    instructions = crewUserId ? v.instructions?.trim() || undefined : undefined;
  switch (key) {
    case "route":
      return { companyId: v.companyId, note };
    case "reroute":
      return { companyId: v.companyId, reason, confirmAfterAcceptance: confirmation ? true : undefined };
    case "cancel":
      return { reason, note, confirmAcknowledged: confirmation ? true : undefined };
    case "not_ours":
      return { reason, note };
    case "handled_outside":
      return { reason, note, photos, pdf, vendor: v.vendor.trim(), doneOn: v.doneOn || undefined };
    case "reopen":
      return { reason, note, photos };
    case "acknowledge":
      return { plannedDate, crewUserId, crewInstructions: instructions, note };
    case "plan":
      return { plannedDate, note };
    case "assign_crew":
      return { crewUserId, instructions };
    case "send_price":
      return { priceCents: cents(v.price), reason, included: v.included?.trim() || undefined, quotePdf: pdf };
    case "crew_done":
    case "complete":
      return {
        completedOn: i.status.key === "work_done" ? undefined : v.completedOn,
        note,
        photos,
        invoicePdf: pdf,
        place: i.status.key === "work_done" ? undefined : placeOf(p),
      };
    case "override":
      return {
        round,
        action: v.action,
        authorizedByUserId: v.authorizedByUserId,
        authorizedVia: v.authorizedVia,
        authorizedAt: instant(v.authorizedAt),
        reason,
        proof: pdf,
        confirm: d.confirmed,
      };
    case "screen":
      return { round, rec: v.rec, note };
    case "approve":
      return { round, note };
    case "decline":
      return { round, mode: v.mode, note };
  }
}
