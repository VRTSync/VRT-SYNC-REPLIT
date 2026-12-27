import type { ActionKey, HubItem } from "../api";
import type { PendingPhoto } from "../../schedule/api";
import { containsPrice } from "../priceGuard";
import { cents } from "../create/validate";
export type Draft = {
  v: Record<string, string>;
  photos: PendingPhoto[];
  pdf: PendingPhoto | null;
  confirmed: boolean;
};
const denver = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Denver",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const localTime = (d = new Date()) => denver.format(d).replace(" ", "T");
export const today = () => localTime().slice(0, 10);
export const shift = (day: string, n: number) =>
  new Date(Date.parse(day + "T00:00Z") + 86400000 * n).toISOString().slice(0, 10);
export function workingDays(day: string) {
  const days: string[] = [];
  while (days.length < 3) {
    day = shift(day, 1);
    if (new Date(day).getUTCDay() % 6) days.push(day);
  }
  return days;
}
export function instant(value: string) {
  for (const offset of ["-06:00", "-07:00"]) {
    const d = new Date(value + offset);
    if (Number.isFinite(+d) && localTime(d) === value) return d.toISOString();
  }
  return "";
}
export function validate(key: ActionKey, i: HubItem, d: Draft, confirm: boolean, now = new Date()) {
  const e: Record<string, string> = {},
    day = localTime(now).slice(0, 10),
    v = d.v;
  function need(k: string, label: string, min = 1) {
    if ((v[k]?.trim().length || 0) < min) e[k] = label;
  }
  if (confirm && !d.confirmed) e.confirm = "Confirmation";
  if (["route", "reroute"].includes(key)) need("companyId", "Contractor");
  if (["cancel", "handled_outside", "not_ours", "reopen"].includes(key))
    need("reason", key === "reopen" ? "What's wrong" : "Reason");
  // Approving, declining and reviewing save a plain statement of their own, so typing is optional there.
  if (
    ["cancel", "handled_outside", "not_ours", "reopen"].includes(key) ||
    (key === "decline" && v.mode === "revise") ||
    v.note?.trim()
  )
    need(
      "note",
      (key === "decline" ? "What needs to change" : key === "not_ours" ? "Details" : "Note") + " (at least 3 characters)",
      3,
    );
  if (key === "reroute" || (key === "send_price" && i.price))
    need("reason", "Reason (at least 10 characters)", 10);
  if (key === "handled_outside") {
    need("vendor", "Who did the work (at least 2 characters)", 2);
    if (v.doneOn > day) e.doneOn = "Done on cannot be in the future";
  }
  if (key === "plan" && !i.plannedDate && !v.plannedDate) e.plannedDate = "Date";
  if (key === "plan" || key === "acknowledge") {
    if (
      (v.plannedDate && (v.plannedDate < day || v.plannedDate > shift(day, 365))) ||
      (v.pick === "yes" && !v.plannedDate)
    )
      e.plannedDate = "Choose today through 365 days from today";
  }
  if (key === "assign_crew" && v.crewUserId === undefined) e.crewUserId = "Crew or No crew";
  if (v.crewUserId && containsPrice(v.instructions || ""))
    e.instructions = "Leave prices out of crew instructions.";
  if (key === "send_price" && !(cents(v.price || "") >= 1 && cents(v.price) <= 10000000))
    e.price = "Price ($0.01 to $100,000)";
  if (key === "decline") need("mode", "Decision");
  if (key === "screen") need("rec", "Recommendation");
  if (key === "override") {
    need("authorizedByUserId", "Who authorized it");
    need("action", "Action");
    need("authorizedVia", "How");
    need("reason", "Full reason (at least 20 characters)", 20);
    const at = Date.parse(instant(v.authorizedAt));
    if (!Number.isFinite(at) || at > +now || at < +now - 30 * 86400000)
      e.authorizedAt = "When (last 30 days, not future)";
  }
  if (key === "complete" || key === "crew_done") {
    if (i.status.key !== "work_done") {
      if (!v.completedOn || v.completedOn > day || v.completedOn < shift(day, -30))
        e.completedOn = "Completed on (today or previous 30 days)";
      if (i.requireCompletionPhoto && !d.photos.length) e.photos = "Photos";
    }
    if (key === "complete" && i.type === "extra_work" && !d.pdf) e.pdf = "Final invoice PDF";
  }
  if (d.photos.length > 10 || d.photos.some((p) => !p.file.type.startsWith("image/")))
    e.photos = "Choose up to 10 images";
  if (d.pdf && (d.pdf.file.type !== "application/pdf" || d.pdf.file.size > 20971520))
    e.pdf = "Choose a PDF up to 20 MB";
  return e;
}
