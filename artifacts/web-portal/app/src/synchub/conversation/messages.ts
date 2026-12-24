import type { PendingPhoto } from "../../schedule/api";
import type { HubItem } from "../api";
export type Lane = NonNullable<HubItem["lanes"]>[number];
export type Person = { userId: string; name: string; tag: string };
export type Step = { kind: "step"; text: string; at: string };
export type Quote = { id: string; authorName: string; excerpt?: string; deleted: boolean };
export type MessageRow = {
  kind: "message";
  id: string;
  at: string;
  author: { name: string; tag: string; isYou: boolean; initials: string };
  body: string | null;
  mentions: Pick<Person, "userId" | "name">[];
  photos: { fileId: string }[];
  edited: boolean;
  deleted: { by: string; at: string } | null;
  original?: { body: string; reason: string | null };
  crewVisible: boolean;
  replyTo: Quote | null;
  canEdit: boolean;
  canReply: boolean;
  canDelete: boolean;
};
export type Entry = MessageRow | Step;
export type TimelinePage = { messages: Entry[]; nextCursor: string | null };
export type Draft = {
  clientKey: string;
  body: string;
  lane: string;
  photos: PendingPhoto[];
  mentions: Person[];
  crewVisible: boolean;
  replyTo: Quote | null;
};
export function pendingMessage(d: Draft) {
  return { ...d, at: new Date().toISOString(), failed: false, urls: new Map<string, string>() };
}
export type Pending = ReturnType<typeof pendingMessage>;
export function reconcile(rows: (Pending | MessageRow)[], key: string, saved: MessageRow) {
  return rows
    .filter((r) => !("id" in r && r.id === saved.id))
    .map((r) => ("clientKey" in r && r.clientKey === key ? saved : r));
}
export function mergeTimeline(messages: Entry[], steps: Step[]) {
  return [...messages, ...steps].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
const zone = "America/Denver";
const date = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
const month = new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
export function formatMessageTime(at: string, now = new Date()) {
  const d = new Date(at),
    days = (Date.parse(date.format(now)) - Date.parse(date.format(d))) / 86400000;
  return (days === 0 ? "" : days === 1 ? "Yesterday " : month.format(d) + ", ") + clock.format(d);
}
export function highlightMentions(body: string, mentions: { name: string }[]) {
  const names = mentions
    .map((m) => m.name)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return names.length ? body.split(new RegExp("(@(?:" + names.join("|") + "))(?![\\p{L}\\p{N}_])", "gu")) : [body];
}
export function quote(m: MessageRow): Quote {
  return {
    id: m.id,
    authorName: m.author.name,
    excerpt: Array.from(m.body || "Photo")
      .slice(0, 120)
      .join(""),
    deleted: !!m.deleted,
  };
}
export const guardNote = "Leave prices out of anything the crew can see.";
