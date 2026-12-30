import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { communities, communityMembers, hubEvents, hubItems, notifications, users, type HubItem } from "@workspace/db";
import { db } from "../db";
import * as policy from "../policy";
import { sendPushToUser } from "../pushNotifications";
import { dayNumber, todayInDenver } from "../scheduleDates";
import * as flow from "./flow";
import { dateLabel, money } from "./history";
import { latestStep } from "./steps";
import { usersWithAlertOff } from "../storage";

/**
 * Days that count toward a reminder. Snow and safety count every day. Everything else rests on weekends, so a job
 * missed on Friday is one day late on Monday morning.
 */
const everyDay = (i: Pick<HubItem, "safety" | "category">) => i.safety || i.category === "snow";
const weekend = (day: number) => [0, 6].includes(new Date(day * 86_400_000).getUTCDay());
function elapsed(from: number, to: number, all: boolean) {
  if (all) return to - from;
  let count = 0;
  for (let d = from + 1; d <= to; d++) if (!weekend(d)) count++;
  return count;
}
/**
 * The latest reminder day at or before `days`: `first`, then every `every`. Comparing it with the last reminder sent
 * means a morning the server slept through is made up at the next one.
 */
const lastDue = (days: number, first: number, every: number) => (days < first ? 0 : days - ((days - first) % every));

type To = "pm" | "hoa_admin" | "am";
export type Reminder = { to: To; what: string; reason: "late" | "waiting"; days: number };
export type Sent = { at: Date; to: string; reason: string };
/** What is due for one work order this morning. `sent` holds its earlier reminders. */
export function remindersFor(
  i: HubItem,
  since: Date,
  limit: number,
  hasPm: boolean,
  sent: Sent[],
  now: Date,
): Reminder[] {
  const all = everyDay(i);
  const today = dayNumber(todayInDenver(now));
  if (!all && weekend(today)) return [];
  const due = (from: number, to: To, reason: Reminder["reason"], first: number, every: number) => {
    const day = lastDue(elapsed(from, today, all), first, every);
    return (
      day > 0 &&
      !sent.some((s) => {
        const at = dayNumber(todayInDenver(s.at));
        return s.to === to && s.reason === reason && s.at > since && elapsed(from, at, all) >= day;
      })
    );
  };
  const [firstWait, every] = i.safety ? [1, 1] : [2, 3];
  const side: To = hasPm ? "pm" : "hoa_admin";
  const plural = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

  const late = flow.daysLate(i, now);
  if (late) {
    const from = dayNumber(i.plannedDate!);
    const what = `${plural(late)} late. It was planned for ${dateLabel(i.plannedDate!)}.`;
    return [
      ...(due(from, "am", "late", 1, every)
        ? [{ to: "am" as const, what: `${what} Finish it or set a new date.`, reason: "late" as const, days: late }]
        : []),
      ...(due(from, side, "late", i.safety ? 1 : 3, every)
        ? [{ to: side, what, reason: "late" as const, days: late }]
        : []),
    ];
  }
  // A date that hasn't come yet is an answer. Leave people alone until it passes.
  if (flow.isScheduled(i)) return [];
  const from = dayNumber(todayInDenver(since));
  const days = today - from;
  const one = (to: To, what: string): Reminder[] =>
    due(from, to, "waiting", firstWait, every)
      ? [{ to, what: `${what}. Waiting ${plural(days)}.`, reason: "waiting", days }]
      : [];
  const price = money(i.priceCents ?? 0);
  switch (flow.waitingOn(i, limit)?.party) {
    case "routing":
      return one(side, "Needs a contractor");
    case "pm":
      // Without a Property Manager the HOA Admin approves at any price.
      return one(side, `Needs your approval: ${price}`);
    case "hoa_admin":
      return hasPm && !i.screenedAt
        ? one("pm", `Needs your review: ${price}`)
        : one("hoa_admin", `Needs your approval: ${price}`);
    case "crew":
    case "contractor": {
      if (i.status === "work_done") return one("am", "Needs the final invoice");
      if (i.type === "extra_work" && i.priceCents == null)
        return one("am", i.revisionRequestedAt ? "Needs a new price" : "Needs a price");
      return one("am", i.status === "submitted" ? "Needs you to acknowledge it" : "Needs a date");
    }
    default:
      return [];
  }
}

/** Safe to run as often as you like: what was already sent is in the work order's history. */
export async function sendReminders(now = new Date(), push: typeof sendPushToUser = sendPushToUser) {
  const alerts = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('synchub-reminders'))`);
    const rows = await tx
      .select({
        item: hubItems,
        community: { id: communities.id, name: communities.name, limit: policy.decisionLimit() },
      })
      .from(hubItems)
      .innerJoin(communities, eq(communities.id, hubItems.communityId))
      .where(
        and(
          inArray(hubItems.type, ["service_request", "extra_work"]),
          notInArray(hubItems.status, ["completed", "cancelled", "declined", "handled_outside"]),
        ),
      );
    if (!rows.length) return [];
    const ids = rows.map((r) => r.item.id);
    const earlier = await tx
      .select({ id: hubEvents.itemId, at: hubEvents.at, data: hubEvents.data })
      .from(hubEvents)
      .where(and(eq(hubEvents.kind, "reminded"), inArray(hubEvents.itemId, ids)));
    const sent = new Map<string, Sent[]>();
    for (const { id, at, data } of earlier)
      sent.set(id, [...(sent.get(id) ?? []), { at, to: String(data.to), reason: String(data.reason) }]);
    const since = await latestStep(tx, ids);
    const people = await tx
      .select({
        id: users.id,
        role: users.role,
        companyId: users.companyId,
        hoa: users.hoaCommunityId,
        community: communityMembers.communityId,
      })
      .from(users)
      .leftJoin(communityMembers, eq(communityMembers.userId, users.id))
      .where(
        and(eq(users.isActive, true), inArray(users.role, ["property_manager", "hoa_admin", "contractor_manager"])),
      );
    const at = (role: string, id: string) =>
      people.filter((p) => p.role === role && (role === "hoa_admin" ? p.hoa : p.community) === id);
    const out: { userId: string; item: HubItem; community: { id: string; name: string }; r: Reminder }[] = [];
    for (const { item, community } of rows) {
      const pms = at("property_manager", community.id);
      const due = remindersFor(
        item,
        since.get(item.id) ?? item.createdAt,
        community.limit,
        !!pms.length,
        sent.get(item.id) ?? [],
        now,
      ).flatMap((r) => {
        const to =
          r.to === "pm"
            ? pms
            : r.to === "hoa_admin"
              ? at("hoa_admin", community.id)
              : at("contractor_manager", community.id).filter(
                  (p) => p.companyId && p.companyId === item.contractorCompanyId,
                );
        return to.length ? [{ r, ids: [...new Set(to.map((p) => p.id))] }] : [];
      });
      if (!due.length) continue;
      await tx
        .insert(hubEvents)
        .values(
          due.map(({ r }) => ({
            itemId: item.id,
            at: now,
            kind: "reminded",
            data: { to: r.to, reason: r.reason, days: r.days, companyId: item.contractorCompanyId },
          })),
        );
      for (const { r, ids } of due) for (const userId of ids) out.push({ userId, item, community, r });
    }
    // One alert per person and property each morning, however many work orders need them.
    const groups = new Map<string, typeof out>();
    for (const p of out) {
      const key = p.userId + " " + p.community.id;
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
    const alerts = [...groups.values()].map((list) => {
      const [{ userId, item, community, r }] = list;
      const single = list.length === 1;
      const lates = list.filter((p) => p.r.reason === "late").length;
      const kinds = [lates && `${lates} late`, list.length - lates && `${list.length - lates} waiting`]
        .filter(Boolean)
        .join(", ");
      const numbers =
        list
          .map((p) => p.item.number)
          .sort((a, b) => a - b)
          .slice(0, 5)
          .map((n) => "#" + n)
          .join(", ") + (list.length > 5 ? " and more" : "");
      return {
        recipientUserId: userId,
        communityId: community.id,
        type: "synchub.reminder",
        title: single
          ? Array.from(`#${item.number} ${item.title}`).slice(0, 60).join("")
          : `${list.length} work orders need attention`,
        body: `${community.name} · ${single ? r.what : `${kinds}: ${numbers}`}`,
        hubItemId: single ? item.id : null,
      };
    });
    // Saved together with the history, so a server that stops halfway can't record a reminder nobody got.
    if (alerts.length) await tx.insert(notifications).values(alerts);
    return alerts;
  });
  // Their choice on Account settings stops only the push. The bell row above is always saved.
  const off = await usersWithAlertOff([...new Set(alerts.map((a) => a.recipientUserId))], "hubReminders").catch((err: unknown) => {
    console.error("SyncHub alert choices could not load", err);
    return new Set<string>();
  });
  for (const { recipientUserId, communityId, title, body, hubItemId } of alerts) {
    if (off.has(recipientUserId)) continue;
    void Promise.resolve(
      push(recipientUserId, {
        title,
        body,
        data: { type: "synchub", communityId, ...(hubItemId ? { itemId: hubItemId } : {}) },
      }),
    ).catch((err: unknown) => console.error("SyncHub reminder push failed", recipientUserId, err));
  }
  return alerts;
}

let checked = 0;
/**
 * The live server sleeps when nobody is using it, so timers alone can miss a morning. Every request also asks, at most
 * once every 10 minutes. Nothing goes out before 8 in the morning or after 8 at night, Denver time.
 */
export function remindIfDue(now = new Date(), send: (now: Date) => Promise<unknown> = sendReminders) {
  const hour = Number(now.toLocaleString("en-US", { timeZone: "America/Denver", hour: "2-digit", hourCycle: "h23" }));
  if (hour < 8 || hour >= 20 || now.getTime() - checked < 10 * 60_000) return;
  checked = now.getTime();
  void send(now).catch((err: unknown) => console.error("SyncHub reminders failed", err));
}
