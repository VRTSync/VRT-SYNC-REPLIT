import { and, eq, desc, asc, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  communities,
  communityMembers,
  companies,
  users,
  hubItems,
  hubItemCompanies,
  hubEvents,
  hubFiles,
  hubMessages,
  hubOverrides,
  hubReads,
  hubBannerSeen,
  type HubItem,
  type HubEvent,
  type HubFile,
  type HubOverride,
} from "@workspace/db";
import { db } from "../db";
import * as policy from "../policy";
import type { Actor, HubViewer } from "../policy";
import { todayInDenver } from "../scheduleDates";
import * as flow from "./flow";
import { dateLabel, eventText, laneLabel, money, reasonLabel, type Names } from "./history";
import { SyncHubError } from "./errors";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const missing = () => new SyncHubError(404, "Item not found");
const denied = () => new SyncHubError(403, "Access denied");
const readonlySnapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const listQuery = z.object({
  type: z.literal("work_orders").optional(),
  filter: z.enum(["needs_me", "open", "unread", "done"]).optional(),
  finished: z.enum(["all", "completed", "outside", "cancelled", "declined"]).optional(),
  category: z.enum(["landscape", "irrigation", "tree", "snow"]).optional(),
  q: z.string().trim().optional(),
  sort: z.enum(["needs_me", "recent", "newest", "oldest"]).optional(),
  cursor: z.string().max(512).optional(),
});

async function scope(tx: Tx, a: Actor, id: string, detail: boolean, access: boolean) {
  const [company] = a.companyId ? await tx.select().from(companies).where(eq(companies.id, a.companyId)) : [];
  const viewer = policy.communityViewer(a, access, company);
  if (!viewer) throw detail ? missing() : denied();
  const [community] = await tx
    .select({ id: communities.id, name: communities.name, approvalLimitCents: communities.approvalLimitCents })
    .from(communities)
    .where(eq(communities.id, id));
  if (!community) throw detail ? missing() : new SyncHubError(404, "Community not found");
  const managers = await tx
    .select({ id: companies.id, name: companies.name })
    .from(communityMembers)
    .innerJoin(users, eq(users.id, communityMembers.userId))
    .innerJoin(companies, eq(companies.id, users.companyId))
    .where(
      and(
        eq(communityMembers.communityId, id),
        eq(users.role, "property_manager"),
        eq(users.isActive, true),
        eq(companies.kind, "management_company"),
      ),
    )
    .orderBy(companies.name, companies.id);
  const [membership] = detail
    ? await tx
        .select({ joinedAt: communityMembers.joinedAt })
        .from(communityMembers)
        .where(and(eq(communityMembers.communityId, id), eq(communityMembers.userId, a.id)))
    : [];
  return {
    community,
    access,
    company,
    viewer,
    managers,
    joinedAt: membership?.joinedAt,
    management: managers[0]?.name ?? "Property Manager",
  };
}

// Aggregate per lane in PostgreSQL; no message text or per-item round trips on lists.
type LaneStat = { item: string; key: string; unread: number; latest: Date | null };
async function activity(tx: Tx, a: Actor, viewers: Map<string, HubViewer>) {
  const result = new Map<string, LaneStat[]>();
  if (!viewers.size) return result;
  const ids = [...viewers.keys()];
  const cuts = [...viewers.values()].map((v) => v.removedAt?.toISOString() ?? null);
  const rows = await tx.execute<LaneStat>(sql`
 SELECT i.id AS item,s.key,s.unread,s.latest FROM unnest(${sql.param(ids)}::varchar[],${sql.param(cuts)}::timestamp[]) i(id,cutoff)
 CROSS JOIN LATERAL (
 SELECT lane.key, count(*) FILTER (WHERE m.deleted_at IS NULL AND m.author_user_id<>${a.id} AND (r.last_read_at IS NULL OR m.created_at>r.last_read_at))::int AS unread,
 max(m.created_at) FILTER (WHERE m.deleted_at IS NULL) AS latest
 FROM hub_messages m CROSS JOIN LATERAL (SELECT CASE WHEN m.lane='company' THEN 'company:'||m.lane_company_id ELSE m.lane::text END AS key) lane
 LEFT JOIN hub_reads r ON r.item_id=m.item_id AND r.user_id=${a.id} AND r.lane_key=lane.key
 WHERE m.item_id=i.id AND (i.cutoff IS NULL OR m.created_at<=i.cutoff) GROUP BY lane.key) s`);
  for (const row of rows.rows) {
    if (!policy.seesLane(viewers.get(row.item)!, row.key)) continue;
    if (!result.has(row.item)) result.set(row.item, []);
    result.get(row.item)!.push(row);
  }
  return result;
}
function finish(i: HubItem) {
  switch (i.status) {
    case "cancelled":
      return { at: i.cancelledAt, by: i.cancelledBy, reason: i.cancelReason, note: i.cancelNote, vendor: null };
    case "declined":
      return { at: i.declinedAt, by: i.declinedBy, reason: null, note: i.declineNote, vendor: null };
    case "handled_outside":
      return {
        at: i.outsideAt,
        by: i.outsideBy,
        reason: i.outsideReason,
        note: i.outsideNote,
        vendor: i.outsideVendor,
      };
    default:
      return null;
  }
}
function statusFor(v: HubViewer, i: HubItem, limit: number, now: Date) {
  if (v.former) return { key: "moved", label: "Moved to another contractor", tone: "grey", detail: null };
  const status = flow.displayStatus(i, now),
    end = finish(i),
    until = flow.reopenUntil(i);
  let detail: string | null = null;
  if (end)
    detail = [status.label + (end.at ? " " + dateLabel(end.at) : ""), reasonLabel(end.reason), end.vendor]
      .filter(Boolean)
      .join(" · ");
  else if (until && i.completedAt)
    detail =
      `Completed ${dateLabel(i.completedAt)}` +
      (policy.canSeeReopenDeadline(v) && !flow.isClosed(i, now) ? ` · can reopen until ${dateLabel(until)}` : "");
  else if (flow.isReopened(i) && i.reopenedAt) detail = `Reopened ${dateLabel(i.reopenedAt)}`;
  else if (policy.seesPrices(v) && i.priceCents != null && ["approved", "price_sent"].includes(i.status))
    detail = `${money(i.priceCents)} · ${flow.overLimit(i, limit) ? "over" : "at or under"} the ${money(limit)} limit`;
  return { ...status, detail };
}
function summary(
  i: HubItem,
  v: HubViewer,
  limit: number,
  names: { management: string; contractor: string },
  now: Date,
) {
  return {
    id: i.id,
    number: i.number,
    type: i.type,
    category: i.category,
    title: i.title,
    safety: i.safety,
    createdAt: i.createdAt,
    status: statusFor(v, i, limit, now),
    waitingOn: policy.waitingOnFor(v, i, limit, names),
    needsMe: policy.needsMe(v, i, limit, now),
  };
}
export async function listItems(a: Actor, id: string, query: unknown) {
  const access = await policy.canAccessCommunity(a, id);
  return db.transaction(async (tx) => {
    const ctx = await scope(tx, a, id, false, access),
      q = listQuery.parse(query),
      now = new Date();
    const off = policy.crewFeaturesOff(ctx.viewer, ctx.company);
    const rows = off
      ? []
      : await tx
          .select({
            item: hubItems,
            link: hubItemCompanies,
            contractor: companies.name,
            pendingOverride: sql<boolean>`exists(select 1 from hub_overrides o where o.item_id=${hubItems.id} and o.authorized_by_user_id=${a.id} and o.state='pending')`,
          })
          .from(hubItems)
          .leftJoin(
            hubItemCompanies,
            and(eq(hubItemCompanies.itemId, hubItems.id), eq(hubItemCompanies.companyId, a.companyId ?? "")),
          )
          .leftJoin(companies, eq(companies.id, hubItems.contractorCompanyId))
          .where(
            and(
              eq(hubItems.communityId, id),
              inArray(hubItems.type, ["service_request", "extra_work"]),
              q.category ? eq(hubItems.category, q.category) : undefined,
            ),
          );
    const viewers = new Map<string, HubViewer>();
    for (const { item, link, pendingOverride } of rows) {
      const v = policy.hubViewer(a, item, { ...ctx, companies: link ? [link] : [], pendingOverride });
      if (
        v &&
        (!q.q ||
          [item.title, item.description, item.locationText, `#${item.number}`].some((x) =>
            x?.toLowerCase().includes(q.q!.toLowerCase()),
          ))
      )
        viewers.set(item.id, v);
    }
    const stats = await activity(tx, a, viewers);
    const visible = rows.flatMap(({ item: i, contractor }) => {
      const v = viewers.get(i.id);
      if (!v) return [];
      const lanes = stats.get(i.id) ?? [];
      const unread = lanes.reduce((n, l) => n + l.unread, 0);
      const updatedAt = new Date(
        lanes.reduce(
          (max, l) => (l.latest ? Math.max(max, new Date(l.latest).getTime()) : max),
          +(v.removedAt ?? i.updatedAt),
        ),
      );
      const row = {
        ...summary(
          i,
          v,
          ctx.community.approvalLimitCents,
          { management: ctx.management, contractor: contractor ?? "Contractor" },
          now,
        ),
        updatedAt,
        unread,
        reopened: !v.former && flow.isReopened(i),
      };
      return [
        {
          row,
          // Reroutes happen before completion. Later finishes are outside the former viewer’s snapshot.
          done: !v.former && flow.isFinished(i),
          finished: v.former ? "moved" : i.status === "handled_outside" ? "outside" : i.status,
        },
      ];
    });
    const counts = {
      needs_me: visible.filter((x) => x.row.needsMe.needs).length,
      open: visible.filter((x) => !x.done).length,
      unread: visible.filter((x) => x.row.unread).length,
      done: visible.filter((x) => x.done).length,
    };
    const filter = q.filter ?? (counts.needs_me ? "needs_me" : "open");
    const sort = q.sort ?? (policy.offersNeedsMe(ctx.viewer) ? "needs_me" : "recent");
    const items = visible
      .filter(({ row, done, finished }) =>
        filter === "needs_me"
          ? row.needsMe.needs
          : filter === "unread"
            ? row.unread > 0
            : filter === "done"
              ? done && (!q.finished || q.finished === "all" || q.finished === finished)
              : !done,
      )
      .map((x) => x.row);
    items.sort((x, y) => {
      if (sort === "oldest" || sort === "newest")
        return (sort === "oldest" ? 1 : -1) * (+x.createdAt - +y.createdAt || x.number - y.number);
      const rank = (r: typeof x) => (r.needsMe.needs ? 1 + Number(r.safety) : 0);
      return (sort === "needs_me" ? rank(y) - rank(x) : 0) || +y.updatedAt - +x.updatedAt || y.number - x.number;
    });
    const cursor = (row: (typeof items)[number]) => Buffer.from(row.id).toString("base64url");
    const start = q.cursor === undefined ? 0 : items.findIndex((r) => cursor(r) === q.cursor) + 1;
    if (q.cursor !== undefined && !start) throw new SyncHubError(400, "Invalid cursor");
    return {
      community: ctx.community,
      viewer: { kind: ctx.viewer.kind, canCreate: policy.canCreateHubItem(ctx.viewer) },
      counts,
      items: items.slice(start, start + 50),
      nextCursor: items.length > start + 50 ? cursor(items[start + 49]) : null,
      ...(off ? { crewFeaturesOff: true } : {}),
    };
  }, readonlySnapshot);
}

// Community policy uses the shared pool. Resolve it before borrowing a
// transaction connection, then verify the item still belongs to that property.
async function itemCommunity(a: Actor, id: string) {
  const [row] = await db.select({ id: hubItems.communityId }).from(hubItems).where(eq(hubItems.id, id));
  if (!row || !(await policy.canAccessCommunity(a, row.id))) throw missing();
  return row.id;
}
async function loadItem(tx: Tx, a: Actor, id: string, communityId: string) {
  const [item] = await tx.select().from(hubItems).where(eq(hubItems.id, id));
  if (!item || item.communityId !== communityId) throw missing();
  const ctx = await scope(tx, a, item.communityId, true, true);
  const links = await tx.select().from(hubItemCompanies).where(eq(hubItemCompanies.itemId, id));
  const overrides = await tx
    .select()
    .from(hubOverrides)
    .where(eq(hubOverrides.itemId, id))
    .orderBy(desc(hubOverrides.createdAt));
  const pending = overrides.find((o) => o.state === "pending" && o.authorizedByUserId === a.id);
  const v = policy.hubViewer(a, item, { ...ctx, companies: links, pendingOverride: !!pending });
  if (!v) throw missing();
  return { item, v, ctx, overrides, pending };
}
async function eventsFor(tx: Tx, v: HubViewer, id: string) {
  const events = await tx
    .select()
    .from(hubEvents)
    .where(eq(hubEvents.itemId, id))
    .orderBy(asc(hubEvents.at), asc(hubEvents.id));
  const move = policy.removalEvent(v, events);
  return { move, events: events.filter((e) => policy.withinCutoff(v, e.at) || e === move) };
}
async function namesFor(
  tx: Tx,
  i: HubItem,
  management: string,
  events: HubEvent[],
  overrides: HubOverride[],
  files: HubFile[] = [],
  laneIds: string[] = [],
): Promise<Names> {
  const peopleIds = [
    i.createdBy,
    i.screenedBy,
    i.approvedBy,
    i.completedBy,
    i.workDoneBy,
    i.reopenedBy,
    i.declinedBy,
    i.outsideBy,
    i.cancelledBy,
    ...files.map((f) => f.uploadedBy),
    ...overrides.map((o) => o.authorizedByUserId),
    ...events.flatMap((e) => [e.actorUserId, e.data.crewUserId]),
  ].filter((id): id is string => typeof id === "string");
  const people = await tx
    .select({ id: users.id, name: users.displayName, role: users.role, companyId: users.companyId })
    .from(users)
    .where(inArray(users.id, [...new Set(peopleIds)]));
  const ids = [
    i.contractorCompanyId,
    ...laneIds,
    ...people.map((p) => p.companyId),
    ...events.flatMap((e) => [e.data.toCompanyId, e.data.fromCompanyId, String(e.data.laneKey ?? "").slice(8)]),
  ].filter((id): id is string => typeof id === "string" && !!id);
  const orgs = await tx
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(inArray(companies.id, [...new Set(ids)]));
  const labels = new Map(orgs.map((c) => [c.id, c.name]));
  const company = (id: unknown) => labels.get(String(id)) ?? "Contractor";
  const persons = new Map(people.map((p) => [p.id, policy.hubPerson(p.role, p.name, company(p.companyId))]));
  return {
    person: (id) => persons.get(String(id)) ?? { name: "Unknown user", roleLabel: "User", crew: false },
    company,
    management,
    contractor: company(i.contractorCompanyId),
    category: i.category[0].toUpperCase() + i.category.slice(1),
    authorized: new Map(overrides.map((o) => [o.id, o.authorizedByUserId])),
    mentioned: new Set(),
  };
}
export async function getHistory(a: Actor, id: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction(async (tx) => {
    const { item, v, ctx, overrides } = await loadItem(tx, a, id, communityId);
    if (!policy.seesHistory(v)) throw denied();
    const { events } = await eventsFor(tx, v, id);
    const names = await namesFor(tx, item, ctx.management, events, overrides);
    return { events: events.map((e) => eventText(e, v, names)) };
  }, readonlySnapshot);
}
async function followUp(tx: Tx, a: Actor, item: HubItem, ctx: Awaited<ReturnType<typeof scope>>) {
  if (!item.followUpOfItemId) return null;
  const [parent] = await tx
    .select()
    .from(hubItems)
    .where(and(eq(hubItems.id, item.followUpOfItemId), eq(hubItems.communityId, item.communityId)));
  if (!parent) return null;
  const links = await tx.select().from(hubItemCompanies).where(eq(hubItemCompanies.itemId, parent.id));
  return policy.hubViewer(a, parent, { ...ctx, companies: links })
    ? { id: parent.id, number: parent.number }
    : null;
}
export async function getItem(a: Actor, id: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction(async (tx) => {
    const { item: i, v, ctx, overrides, pending } = await loadItem(tx, a, id, communityId);
    const { events, move } = await eventsFor(tx, v, id);
    const stats = (await activity(tx, a, new Map([[id, v]]))).get(id) ?? [];
    const laneIds = [
      ...ctx.managers.map((m) => m.id),
      ...stats.filter((l) => l.key.startsWith("company:")).map((l) => l.key.slice(8)),
    ];
    const files = (
      await tx.select().from(hubFiles).where(eq(hubFiles.itemId, id)).orderBy(hubFiles.createdAt)
    ).filter((f) => policy.withinCutoff(v, f.createdAt));
    const names = await namesFor(tx, i, ctx.management, events, overrides, files, laneIds);
    const by = (user: string | null) => (user ? names.person(user).name : null);
    const seen = await tx
      .select({ id: hubBannerSeen.eventId })
      .from(hubBannerSeen)
      .innerJoin(hubEvents, eq(hubEvents.id, hubBannerSeen.eventId))
      .where(and(eq(hubBannerSeen.userId, a.id), eq(hubEvents.itemId, id)));
    const banner = events
      .slice()
      .reverse()
      .find((e) => policy.seesBanner(v, e, move) && !seen.some((s) => s.id === e.id));
    const creator = names.person(i.createdBy),
      limit = ctx.community.approvalLimitCents;
    const end = finish(i),
      until = flow.reopenUntil(i),
      override = pending ?? overrides[0];
    const pdf = (kind: HubFile["kind"]) => {
      const f = files
        .slice()
        .reverse()
        .find((f) => f.kind === kind && (kind !== "quote_pdf" || f.priceRound === i.priceRound));
      return f ? { fileId: f.id, name: f.fileName } : null;
    };
    const photos = files
      .filter((f) => policy.seesHubPhoto(v, i, events, f.kind))
      .map((f) => ({ fileId: f.id, kind: f.kind, by: by(f.uploadedBy), at: f.createdAt }));
    const companyId = v.former ? v.companyId : i.contractorCompanyId;
    const base = {
      ...summary(i, v, limit, names, new Date()),
      communityId: i.communityId,
      communityName: ctx.community.name,
      description: i.description,
      location: { lat: i.latitude, lng: i.longitude, text: i.locationText },
      requireCompletionPhoto: i.requireCompletionPhoto,
      createdBy: { name: creator.name, roleLabel: creator.roleLabel, side: i.createdSide },
      contractor: companyId ? { companyId, name: names.company(companyId) } : null,
      crew: !v.former && i.crewUserId ? { label: names.contractor + " crew", isYou: i.crewUserId === a.id } : null,
      plannedDate: v.former ? null : i.plannedDate,
      completion:
        !v.former && (i.completedAt || i.workDoneAt)
          ? {
              on: i.completedOn,
              at: i.completedAt ?? i.workDoneAt,
              by: by(i.completedBy ?? i.workDoneBy),
              note: i.completionNote,
              photoCount: photos.filter((f) => f.kind === "completion_photo").length,
              ...(policy.seesPrices(v) ? { invoicePdf: pdf("invoice_pdf") } : {}),
              reopenUntil: until ? todayInDenver(until) : null,
            }
          : null,
      reopen:
        !v.former && i.reopenedAt
          ? {
              count: i.reopenCount,
              at: i.reopenedAt,
              by: by(i.reopenedBy),
              reason: i.reopenReason,
              note: i.reopenNote,
            }
          : null,
      finish: !v.former && end ? { kind: i.status, ...end, by: by(end.by) } : null,
      former: v.former
        ? {
            removedAt: v.removedAt,
            toCompany: move ? names.company(move.data.toCompanyId) : null,
            reason: move?.data.reason ?? null,
          }
        : null,
      rerouteBanner: banner ? { eventId: banner.id, text: eventText(banner, v, names).text } : null,
      photos,
      actions: [],
      followUpOf: await followUp(tx, a, i, ctx),
      version: v.former ? null : i.version,
    };
    if (policy.seesCrewInstructions(v)) {
      const messages = await tx
        .select({ body: hubMessages.body, at: hubMessages.createdAt })
        .from(hubMessages)
        .where(
          and(
            eq(hubMessages.itemId, id),
            eq(hubMessages.lane, "company"),
            eq(hubMessages.laneCompanyId, v.companyId!),
            eq(hubMessages.crewVisible, true),
            isNull(hubMessages.deletedAt),
          ),
        )
        .orderBy(hubMessages.createdAt);
      return { ...base, instructions: messages.map((m) => ({ ...m, author: "From " + names.contractor })) };
    }
    return {
      ...base,
      price:
        !v.former && i.priceCents != null
          ? {
              cents: i.priceCents,
              round: i.priceRound,
              sentAt: i.priceSentAt,
              overLimit: flow.overLimit(i, limit),
              limitCents: limit,
              quotePdf: pdf("quote_pdf"),
            }
          : null,
      screening:
        !v.former && i.screenedAt
          ? { rec: i.screenRec, note: i.screenNote, by: by(i.screenedBy), at: i.screenedAt }
          : null,
      approval:
        !v.former && i.approvedAt
          ? { at: i.approvedAt, by: by(i.approvedBy), note: i.approvalNote, byOverride: !!i.approvedByOverrideId }
          : null,
      override: !v.former && override ? { state: override.state, confirmForYou: !!pending } : null,
      lanes: policy
        .lanesFor(v, i, laneIds)
        .map((key) => ({
          key,
          label: laneLabel(key, names),
          canWrite: policy.canWriteLane(v, key),
          unread: stats.find((l) => l.key === key)?.unread ?? 0,
        })),
    };
  }, readonlySnapshot);
}
export async function markRead(a: Actor, id: string, laneKey: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction(async (tx) => {
    const { v } = await loadItem(tx, a, id, communityId);
    if (!policy.seesLane(v, laneKey)) throw denied();
    const lastReadAt = sql`clock_timestamp() at time zone 'UTC'`;
    await tx
      .insert(hubReads)
      .values({ userId: a.id, itemId: id, laneKey, lastReadAt })
      .onConflictDoUpdate({ target: [hubReads.userId, hubReads.itemId, hubReads.laneKey], set: { lastReadAt } });
    return { ok: true };
  });
}
export async function markBannerSeen(a: Actor, id: string, eventId: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction(async (tx) => {
    const { v } = await loadItem(tx, a, id, communityId);
    const { events, move } = await eventsFor(tx, v, id);
    const e = events.find((e) => e.id === eventId && e.kind === "rerouted");
    if (!e) throw new SyncHubError(400, "Invalid reroute event");
    if (!policy.seesBanner(v, e, move)) throw denied();
    await tx.insert(hubBannerSeen).values({ userId: a.id, eventId }).onConflictDoNothing();
    return { ok: true };
  });
}
