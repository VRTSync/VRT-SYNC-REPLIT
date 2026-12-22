import { and, eq, desc, asc, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  hubAnswer,
  hubChange,
  hubCreate,
  hubCategory,
  type HubChange,
  type HubUpload,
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
import { dayNumber, todayInDenver } from "../scheduleDates";
import * as flow from "./flow";
import { dateLabel, eventText, laneLabel, money, reasonLabel, type Names } from "./history";
import { attachHubFile } from "./files";
import * as alerts from "./alerts";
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
            and(
              policy.visibleHubLink(),
              eq(hubItemCompanies.itemId, hubItems.id),
              eq(hubItemCompanies.companyId, a.companyId ?? ""),
            ),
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
  const links = await tx
    .select()
    .from(hubItemCompanies)
    .where(and(policy.visibleHubLink(), eq(hubItemCompanies.itemId, id)));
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
  const links = await tx
    .select()
    .from(hubItemCompanies)
    .where(and(policy.visibleHubLink(), eq(hubItemCompanies.itemId, parent.id)));
  return policy.hubViewer(a, parent, { ...ctx, companies: links })
    ? { id: parent.id, number: parent.number }
    : null;
}
export async function getItem(a: Actor, id: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction((tx) => itemView(tx, a, id, communityId), readonlySnapshot);
}
async function itemView(tx: Tx, a: Actor, id: string, communityId: string) {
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
    actions: policy.actionsFor(v, i, { limit, crewFeatures: !!ctx.company?.crewFeatures }, new Date()),
    canAddItemPhotos:
      !flow.isFinished(i) &&
      !policy.hubDenial("add_item_photos", v, i, { limit, crewFeatures: !!ctx.company?.crewFeatures }),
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
    lanes: policy.lanesFor(v, i, laneIds).map((key) => ({
      key,
      label: laneLabel(key, names),
      canWrite: policy.canWriteLane(v, key),
      unread: stats.find((l) => l.key === key)?.unread ?? 0,
    })),
  };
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

// Action transactions re-read live identity, membership and approval limit under shared locks.
async function person(tx: Tx, id: string, communityId: string) {
  const [user] = await tx.select().from(users).where(eq(users.id, id)).for("share");
  const [member] = await tx
    .select()
    .from(communityMembers)
    .where(and(eq(communityMembers.userId, id), eq(communityMembers.communityId, communityId)))
    .for("share");
  return { user, member: !!member };
}
async function live(tx: Tx, a: Actor, communityId: string, detail = false) {
  const { user, member } = await person(tx, a.id, communityId);
  const [community] = await tx.select().from(communities).where(eq(communities.id, communityId)).for("share");
  const [company] = user?.companyId
    ? await tx.select().from(companies).where(eq(companies.id, user.companyId)).for("share")
    : [];
  const viewer =
    user?.isActive &&
    community &&
    policy.communityViewer(user, policy.hubAccess(user, communityId, member), company);
  if (!viewer) throw detail ? missing() : new SyncHubError(403, "You can't create work orders here.");
  return {
    viewer,
    actor: policy.actorFromUser(user),
    company,
    limit: community.approvalLimitCents,
    crewFeatures: !!company?.crewFeatures,
  };
}
async function locked(tx: Tx, a: Actor, id: string) {
  const [item] = await tx.select().from(hubItems).where(eq(hubItems.id, id)).for("update");
  if (!item) throw missing();
  const c = await live(tx, a, item.communityId, true);
  const links = await tx
    .select()
    .from(hubItemCompanies)
    .where(and(policy.visibleHubLink(), eq(hubItemCompanies.itemId, id)));
  const v = policy.hubViewer(c.actor, item, { access: true, company: c.company, companies: links });
  if (!v) throw missing();
  return { ...c, v, item };
}
async function options(tx: Tx, community: string, category: string) {
  const today = todayInDenver();
  const result = await tx.execute<{
    companyId: string;
    name: string;
    holdsCategory: boolean;
    extraContractorReason: string | null;
  }>(sql`
 SELECT c.id AS "companyId",c.name,count(h.id)>0 AS "holdsCategory",max(h.extra_contractor_reason) AS "extraContractorReason"
 FROM companies c LEFT JOIN contracts h ON h.contractor_company_id=c.id AND h.community_id=${community} AND h.is_active AND ${today}::date BETWEEN h.start_date AND h.end_date
 AND EXISTS (SELECT FROM contract_services s WHERE s.contract_id=h.id AND s.category=${category} AND s.archived_at IS NULL)
 WHERE c.kind='contractor' AND c.is_active AND EXISTS (SELECT FROM users u JOIN community_members m ON m.user_id=u.id WHERE u.company_id=c.id AND u.is_active AND u.role='contractor_manager' AND m.community_id=${community})
 GROUP BY c.id,c.name ORDER BY c.name,c.id`);
  if (result.rows.filter((o) => o.holdsCategory).length < 2)
    for (const o of result.rows) o.extraContractorReason = null;
  return result.rows;
}
export function routeOptions(a: Actor, community: string, category: unknown) {
  return db.transaction(async (tx) => {
    const c = await live(tx, a, community);
    if (!policy.hubRouter(c.viewer)) throw denied();
    return { options: await options(tx, community, hubCategory.parse(category)) };
  });
}
async function link(tx: Tx, itemId: string, companyId: string, now: Date) {
  await tx
    .insert(hubItemCompanies)
    .values({ itemId, companyId, addedAt: now })
    .onConflictDoUpdate({
      target: [hubItemCompanies.itemId, hubItemCompanies.companyId],
      set: { removedAt: null, addedAt: now },
    });
}
type Batch = { item: HubItem; events: HubEvent[] };
async function write<T>(fn: (tx: Tx, batches: Batch[]) => Promise<T>) {
  const batches: Batch[] = [];
  const result = await db.transaction((tx) => fn(tx, batches));
  for (const b of batches)
    try {
      await alerts.onEvents(b.events, b.item);
    } catch (err) {
      console.error("SyncHub post-commit alert failed", err);
    }
  return result;
}
// now() is constant within a PostgreSQL transaction; preserve multi-event order.
async function record(tx: Tx, b: Batch, actor: Actor, kind: string, data: Record<string, unknown>) {
  const [e] = await tx
    .insert(hubEvents)
    .values({ itemId: b.item.id, actorUserId: actor.id, kind, data, at: sql`clock_timestamp()` })
    .returning();
  b.events.push(e);
  return e;
}
async function save(tx: Tx, item: HubItem, patch: Partial<HubItem>) {
  const [updated] = await tx
    .update(hubItems)
    .set({ ...patch, updatedAt: new Date(), version: item.version + 1 })
    .where(eq(hubItems.id, item.id))
    .returning();
  return updated;
}
async function attachPhotos(tx: Tx, i: HubItem, kind: HubFile["kind"], uploads: HubUpload[], actor: Actor) {
  const ids = new Set<string>();
  for (const u of uploads) ids.add((await attachHubFile(tx, i, kind, u, actor)).id);
  return ids.size;
}
const invalid = (message: string) => new SyncHubError(400, message);
export function createItem(a: Actor, community: string, input: unknown) {
  const d = hubCreate.parse(input);
  return write(async (tx, batches) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${a.id}),hashtext(${d.clientKey}))`);
    const { actor, viewer, company } = await live(tx, a, community);
    if (!policy.canCreateHubItem(viewer)) throw new SyncHubError(403, "You can't create work orders here.");
    const [retry] = await tx
      .select()
      .from(hubEvents)
      .where(
        and(
          eq(hubEvents.kind, "sent"),
          eq(hubEvents.actorUserId, a.id),
          sql`${hubEvents.data}->>'clientKey'=${d.clientKey} AND ${hubEvents.at} > clock_timestamp()-interval '24 hours'`,
        ),
      )
      .orderBy(desc(hubEvents.at))
      .limit(1);
    if (retry) return itemView(tx, actor, retry.itemId, community);
    const choices = await options(tx, community, d.category),
      holders = choices.filter((o) => o.holdsCategory),
      auto = holders.length === 1 ? holders[0].companyId : null;
    const contractor = viewer.kind === "am",
      priced = contractor && d.type === "extra_work";
    if (priced && !d.priceCents) throw invalid("Enter a price for Extra Work.");
    if (!contractor && d.routeTo === "auto" && holders.length > 1)
      throw new SyncHubError(
        400,
        `Two contractors hold ${d.category[0].toUpperCase() + d.category.slice(1)} here. Pick one.`,
        { options: choices },
      );
    const companyId = contractor
      ? viewer.companyId
      : d.routeTo === "auto"
        ? auto
        : d.routeTo === "hold"
          ? null
          : d.routeTo;
    if (companyId && !choices.some((o) => o.companyId === companyId)) throw invalid("Pick a contractor here.");
    const now = new Date();
    let old: HubItem | undefined;
    if (d.followUpOfItemId) {
      const [parent] = await tx
        .select()
        .from(hubItems)
        .where(and(eq(hubItems.id, d.followUpOfItemId), eq(hubItems.communityId, community)))
        .for("update");
      if (!parent || !flow.isClosed(parent, now)) throw invalid("Pick a closed item here.");
      const links = await tx
        .select()
        .from(hubItemCompanies)
        .where(and(policy.visibleHubLink(), eq(hubItemCompanies.itemId, parent.id)));
      const parentViewer = policy.hubViewer(actor, parent, { access: true, company, companies: links });
      if (!policy.canStartHubFollowUp(parentViewer)) throw invalid("Pick a closed item here.");
      old = parent;
    }
    const [item] = await tx
      .insert(hubItems)
      .values({
        communityId: community,
        type: d.type,
        category: d.category,
        title: d.title,
        description: d.description,
        safety: d.safety,
        latitude: d.location?.lat,
        longitude: d.location?.lng,
        locationText: d.locationText,
        requireCompletionPhoto: d.requireCompletionPhoto,
        createdSide: contractor ? "contractor" : "hoa",
        createdBy: a.id,
        contractorCompanyId: companyId,
        routedAt: companyId ? now : null,
        routedBy: companyId ? a.id : null,
        followUpOfItemId: old?.id,
        status: priced ? "price_sent" : contractor ? "acknowledged" : companyId ? "submitted" : "needs_routing",
        ...(priced
          ? { priceCents: d.priceCents, priceRound: 1, priceSentAt: now, priceSentBy: a.id }
          : contractor
            ? { acknowledgedAt: now, acknowledgedBy: a.id }
            : {}),
      })
      .returning();
    if (companyId) await link(tx, item.id, companyId, now);
    await attachPhotos(tx, item, "item_photo", d.photos, actor);
    if (priced && d.quotePdf) await attachHubFile(tx, item, "quote_pdf", d.quotePdf, actor, { priceRound: 1 });
    const b: Batch = { item, events: [] };
    batches.push(b);
    await record(tx, b, actor, "sent", { toCompanyId: companyId, clientKey: d.clientKey });
    if (priced) await record(tx, b, actor, "price_sent", { cents: d.priceCents, round: 1 });
    if (viewer.kind === "hoa_admin" && companyId && auto !== companyId)
      await record(tx, b, actor, "routed", { toCompanyId: companyId });
    if (old) {
      const parent = { item: await save(tx, old, {}), events: [] };
      batches.push(parent);
      await record(tx, parent, actor, "follow_up", { itemId: item.id, number: item.number });
    }
    return itemView(tx, actor, item.id, community);
  });
}
async function insertActionMessage(
  tx: Tx,
  item: HubItem,
  lane: "company" | "everyone",
  body: string,
  actor: Actor,
  { crewVisible, eventId }: { crewVisible: boolean; eventId: string },
) {
  await tx.insert(hubMessages).values({
    itemId: item.id,
    lane,
    laneCompanyId: lane === "company" ? item.contractorCompanyId : null,
    authorUserId: actor.id,
    authorAsSupport: actor.role === "admin",
    body,
    crewVisible,
    clientKey: `action:${lane}:${eventId}`,
    createdAt: new Date(),
  });
}
const clearApproval = { approvedBy: null, approvedAt: null, approvalNote: null, approvedByOverrideId: null };
const clearReview = {
  ...clearApproval,
  screenedAt: null,
  screenedBy: null,
  screenRec: null,
  screenNote: null,
  revisionRequestedAt: null,
  revisionRequestedBy: null,
  revisionNote: null,
};
const clearAssignment = { acknowledgedAt: null, acknowledgedBy: null, plannedDate: null, crewUserId: null };
const clearPrice = { ...clearReview, priceCents: null, priceSentAt: null, priceSentBy: null };
function progress(i: HubItem) {
  return [
    i.acknowledgedAt && `Acknowledged ${dateLabel(i.acknowledgedAt)}`,
    i.plannedDate && `Planned for ${dateLabel(i.plannedDate)}`,
    i.crewUserId && "Assigned a crew",
    i.priceCents && `Sent a price of ${money(i.priceCents)}`,
    i.approvedAt && `Price approved ${dateLabel(i.approvedAt)}`,
  ].filter(Boolean);
}
export function changeItem(a: Actor, id: string, key: HubChange["key"], input: object) {
  const d = hubChange.parse({ ...input, key });
  return write(async (tx, batches) => {
    const c = await locked(tx, a, id),
      { actor, v, item: i, limit } = c,
      now = new Date(),
      today = todayInDenver(now);
    if (!policy.canChangeHubItem(v)) throw denied();
    if (i.version !== d.version)
      throw new SyncHubError(409, "Someone else just changed this item. Reload to see the change.", {
        version: i.version,
      });
    if ("round" in d && d.round !== i.priceRound)
      throw new SyncHubError(409, "The price changed. Reload to see the new price.");
    const denial = policy.hubDenial(key, v, i, c);
    if (denial) throw new SyncHubError(403, denial);
    if (!policy.hubMoment(key, i, c, now, d.key === "decline" && d.mode === "revise"))
      throw new SyncHubError(409, `This can't be done now: the item is ${flow.displayStatus(i, now).label}.`);
    const b: Batch = { item: i, events: [] };
    batches.push(b);
    const event = (kind: string, data: Record<string, unknown>) => record(tx, b, actor, kind, data);
    const remove = (returnEvent?: HubEvent) =>
      tx
        .update(hubItemCompanies)
        .set({ removedAt: returnEvent ? sql`(select at from hub_events where id=${returnEvent.id})` : now })
        .where(and(eq(hubItemCompanies.itemId, id), eq(hubItemCompanies.companyId, i.contractorCompanyId!)));
    const patch: Partial<HubItem> = {};
    const over = flow.overLimit(i, limit);
    if ("plannedDate" in d && d.plannedDate) {
      const days = dayNumber(d.plannedDate) - dayNumber(today);
      if (days < 0 || days > 365) throw invalid("Choose today through 365 days from today.");
    }
    switch (d.key) {
      case "route":
      case "reroute": {
        const toCompanyId = d.companyId,
          fromCompanyId = i.contractorCompanyId;
        if (
          toCompanyId === fromCompanyId ||
          !(await options(tx, i.communityId, i.category)).some((o) => o.companyId === toCompanyId)
        )
          throw invalid("Pick another contractor here.");
        if (d.key === "reroute") {
          const afterAcceptance = !!i.acknowledgedAt || ["price_sent", "approved"].includes(i.status);
          if (afterAcceptance && !d.confirmAfterAcceptance)
            throw new SyncHubError(409, "Confirm rerouting.", { needsConfirm: true, alreadyDone: progress(i) });
          await remove();
          Object.assign(patch, clearAssignment, clearPrice);
          await event("rerouted", { fromCompanyId, toCompanyId, reason: d.reason, afterAcceptance });
        } else {
          const e = await event("routed", { toCompanyId });
          if (d.note)
            await insertActionMessage(tx, i, "everyone", d.note, actor, { crewVisible: false, eventId: e.id });
        }
        await link(tx, id, toCompanyId, now);
        Object.assign(patch, {
          status: "submitted",
          contractorCompanyId: toCompanyId,
          routedAt: now,
          routedBy: a.id,
        });
        break;
      }
      case "not_ours": {
        await remove(await event("not_ours", { reason: d.reason, note: d.note }));
        Object.assign(patch, clearAssignment, clearPrice, {
          status: "needs_routing",
          contractorCompanyId: null,
          routedAt: null,
          routedBy: null,
        });
        break;
      }
      case "handled_outside": {
        if (d.doneOn && d.doneOn > today) throw invalid("Choose today or earlier.");
        await attachPhotos(tx, i, "outside_photo", d.photos, actor);
        if (d.pdf) await attachHubFile(tx, i, "outside_pdf", d.pdf, actor);
        Object.assign(patch, {
          status: "handled_outside",
          outsideBy: a.id,
          outsideAt: now,
          outsideReason: d.reason,
          outsideVendor: d.vendor,
          outsideNote: d.note,
          outsideDoneOn: d.doneOn,
        });
        await event("handled_outside", { reason: d.reason, vendor: d.vendor, note: d.note });
        break;
      }
      case "plan":
        patch.plannedDate = d.plannedDate;
        await event("planned", { plannedDate: d.plannedDate });
        break;
      case "acknowledge":
      case "assign_crew": {
        if (
          d.key === "acknowledge" &&
          (d.plannedDate || d.crewUserId || d.crewInstructions) &&
          !policy.canPlanOnAcknowledgement(i)
        )
          throw new SyncHubError(409, "Approve Extra Work before planning or assigning crew.");
        const instructions = d.key === "acknowledge" ? d.crewInstructions : d.instructions;
        if (d.crewUserId || instructions) {
          const why = policy.hubDenial("assign_crew", v, i, c);
          if (why) throw new SyncHubError(403, why);
        }
        if (d.crewUserId) {
          const { user, member } = await person(tx, d.crewUserId, i.communityId);
          if (!policy.isHubCrew(user, member, i))
            throw new SyncHubError(403, "That person isn't on your crew here.");
        }
        if (instructions && /\$\d/.test(instructions)) throw invalid("Leave prices out of crew instructions.");
        if (d.key === "acknowledge") {
          Object.assign(patch, {
            status: flow.acknowledgeTarget(i),
            acknowledgedAt: now,
            acknowledgedBy: a.id,
            plannedDate: d.plannedDate ?? null,
          });
          const e = await event("acknowledged", { plannedDate: d.plannedDate });
          if (d.note)
            await insertActionMessage(tx, i, "everyone", d.note, actor, { crewVisible: false, eventId: e.id });
        }
        if (d.key === "assign_crew" || d.crewUserId) {
          patch.crewUserId = d.crewUserId;
          await event("crew_assigned", { crewUserId: d.crewUserId });
        }
        if (instructions)
          await insertActionMessage(tx, i, "company", instructions, actor, {
            crewVisible: true,
            eventId: b.events.at(-1)!.id,
          });
        break;
      }
      case "send_price": {
        if (i.priceCents != null && !d.reason) throw invalid("Give a reason for changing the price.");
        const round = i.priceRound + 1;
        if (d.quotePdf) await attachHubFile(tx, i, "quote_pdf", d.quotePdf, actor, { priceRound: round });
        Object.assign(patch, clearReview, {
          status: "price_sent",
          priceRound: round,
          priceCents: d.priceCents,
          priceSentAt: now,
          priceSentBy: a.id,
        });
        await event("price_sent", { cents: d.priceCents, round, reason: d.reason });
        break;
      }
      case "screen":
        Object.assign(patch, { screenedAt: now, screenedBy: a.id, screenRec: d.rec, screenNote: d.note });
        await event("screened", { rec: d.rec, note: d.note });
        break;
      case "approve":
      case "decline":
      case "override": {
        let overrideId: string | undefined;
        if (d.key === "override") {
          const { user, member } = await person(tx, d.authorizedByUserId, i.communityId);
          if (!user?.isActive || !policy.hubAuthorizer(user, member, i.communityId, over))
            throw invalid(
              `That person can't approve this one; pick the ${over ? "HOA Admin" : "Property Manager"}.`,
            );
          const authorizedAt = new Date(d.authorizedAt);
          if (authorizedAt > now || +now - +authorizedAt > 30 * 86400000)
            throw invalid("Choose a time in the last 30 days.");
          const [o] = await tx
            .insert(hubOverrides)
            .values({
              itemId: id,
              staffUserId: a.id,
              action: d.action,
              priceRound: d.round,
              authorizedByUserId: user.id,
              authorizedVia: d.authorizedVia,
              authorizedAt,
              reason: d.reason,
              createdAt: now,
            })
            .returning();
          overrideId = o.id;
          if (d.proof) await attachHubFile(tx, i, "override_proof", d.proof, actor, { overrideId });
        }
        const note = d.key === "override" ? d.reason : d.note,
          approve = d.key === "override" ? d.action === "approve" : d.key === "approve";
        if (approve) {
          Object.assign(patch, {
            status: "approved",
            approvedAt: now,
            approvedBy: a.id,
            approvalNote: note,
            approvedByOverrideId: overrideId ?? null,
          });
          await event("approved", { cents: i.priceCents, note, overrideId });
        } else if (d.key === "decline" && d.mode === "revise") {
          Object.assign(patch, {
            status: "submitted",
            revisionRequestedAt: now,
            revisionRequestedBy: a.id,
            revisionNote: note,
          });
          await event("revision_asked", { note });
        } else {
          Object.assign(patch, { status: "declined", declinedAt: now, declinedBy: a.id, declineNote: note });
          await event("declined", { note, overrideId });
        }
        if (d.key === "approve" && !over) await event("alerted", { who: "hoa_admin", why: "pm_approved_alone" });
        if (d.key !== "override" && over && !i.screenedAt)
          await event("alerted", { who: "pm", why: "hoa_decided_unscreened" });
        break;
      }
      case "crew_done":
      case "complete": {
        const invoicing = i.status === "work_done",
          completedOn = invoicing ? i.completedOn : d.completedOn;
        if (
          !completedOn ||
          (!invoicing && (completedOn > today || dayNumber(today) - dayNumber(completedOn) > 30))
        )
          throw invalid("Choose today or up to 30 days earlier.");
        if (!invoicing && i.requireCompletionPhoto && !d.photos.length) throw invalid("Add at least one photo.");
        const invoice = d.key === "complete" && i.type === "extra_work";
        if (invoice) {
          if (!d.invoicePdf) throw invalid("Attach the final invoice PDF.");
          await attachHubFile(tx, i, "invoice_pdf", d.invoicePdf, actor);
        }
        let photoCount = await attachPhotos(tx, i, "completion_photo", d.photos, actor);
        if (invoicing) {
          const [previous] = await tx
            .select()
            .from(hubEvents)
            .where(and(eq(hubEvents.itemId, id), eq(hubEvents.kind, "crew_done")))
            .orderBy(desc(hubEvents.at))
            .limit(1);
          photoCount += Number(previous?.data.photoCount ?? 0);
        }
        patch.completedOn = completedOn;
        patch.completionNote = d.note ?? (invoicing ? i.completionNote : null);
        if (d.key === "crew_done") {
          Object.assign(patch, { status: "work_done", workDoneAt: now, workDoneBy: a.id });
          await event("crew_done", { photoCount });
        } else {
          Object.assign(patch, { status: "completed", completedBy: a.id, completedAt: now });
          await event("completed", { completedOn, photoCount, invoice });
        }
        break;
      }
      case "reopen":
        await attachPhotos(tx, i, "reopen_photo", d.photos, actor);
        Object.assign(patch, clearAssignment, {
          status: "submitted",
          reopenedAt: now,
          reopenedBy: a.id,
          reopenCount: i.reopenCount + 1,
          reopenReason: d.reason,
          reopenNote: d.note,
        });
        await event("reopened", { reason: d.reason, note: d.note });
        break;
      case "cancel":
        if (i.acknowledgedAt && policy.canSeeReopenDeadline(v) && !d.confirmAcknowledged)
          throw new SyncHubError(409, "Confirm cancellation.", { needsConfirm: true });
        Object.assign(patch, {
          status: "cancelled",
          cancelledAt: now,
          cancelledBy: a.id,
          cancelReason: d.reason,
          cancelNote: d.note,
        });
        await event("cancelled", { reason: d.reason, note: d.note });
        break;
      case "add_item_photos":
        await attachPhotos(tx, i, "item_photo", d.photos, actor);
        break;
    }
    b.item = await save(tx, i, patch);
    if (d.key === "not_ours") return { id, status: b.item.status, version: b.item.version };
    return itemView(tx, actor, id, i.communityId);
  });
}
export async function pendingOverrides(a: Actor) {
  const rows = await db
    .select({
      overrideId: hubOverrides.id,
      itemId: hubItems.id,
      number: hubItems.number,
      title: hubItems.title,
      community: communities.name,
      communityId: communities.id,
      // A pending approval can outlive rerouting and a later price round.
      priceCents: sql<number>`coalesce((select (e.data->>'cents')::int from hub_events e where e.item_id=${hubItems.id} and e.kind='approved' and e.data->>'overrideId'=${hubOverrides.id} limit 1),${hubItems.priceCents})`,
      action: hubOverrides.action,
      staffName: users.displayName,
      authorizedVia: hubOverrides.authorizedVia,
      authorizedAt: hubOverrides.authorizedAt,
      reason: hubOverrides.reason,
      proofFileId: hubFiles.id,
      member: communityMembers.id,
    })
    .from(hubOverrides)
    .innerJoin(hubItems, eq(hubItems.id, hubOverrides.itemId))
    .innerJoin(communities, eq(communities.id, hubItems.communityId))
    .innerJoin(users, eq(users.id, hubOverrides.staffUserId))
    .leftJoin(hubFiles, eq(hubFiles.overrideId, hubOverrides.id))
    .leftJoin(
      communityMembers,
      and(eq(communityMembers.userId, a.id), eq(communityMembers.communityId, communities.id)),
    )
    .where(and(eq(hubOverrides.authorizedByUserId, a.id), eq(hubOverrides.state, "pending")))
    .orderBy(hubOverrides.createdAt);
  return {
    overrides: rows.filter((r) => policy.hubAuthorizer(a, !!r.member, r.communityId)).map(({ member, ...r }) => r),
  };
}
export function answerOverride(a: Actor, overrideId: string, input: unknown) {
  const d = hubAnswer.parse(input);
  return write(async (tx, batches) => {
    const [ref] = await tx
      .select({ id: hubOverrides.itemId })
      .from(hubOverrides)
      .where(eq(hubOverrides.id, overrideId));
    if (!ref) throw missing();
    const { actor, item: i, v } = await locked(tx, a, ref.id);
    const [o] = await tx.select().from(hubOverrides).where(eq(hubOverrides.id, overrideId)).for("update");
    if (!policy.canAnswerHub(v, o.authorizedByUserId)) throw denied();
    if (o.state !== "pending") throw new SyncHubError(409, "Already answered.");
    const now = new Date(),
      confirm = d.answer === "confirm",
      approval = o.action === "approve";
    const undo =
      !confirm &&
      o.priceRound === i.priceRound &&
      (approval
        ? i.approvedByOverrideId === overrideId && flow.canTransition("take_back_override", i, now)
        : i.status === "declined");
    await tx
      .update(hubOverrides)
      .set({
        state: confirm ? "confirmed" : undo ? "taken_back" : "disputed",
        answeredAt: now,
        answerNote: d.note,
      })
      .where(eq(hubOverrides.id, overrideId));
    const item = await save(
      tx,
      i,
      undo
        ? { status: "price_sent", ...clearApproval, declinedAt: null, declinedBy: null, declineNote: null }
        : {},
    );
    const b = { item, events: [] };
    batches.push(b);
    const data = { overrideId, note: d.note };
    if (confirm || approval || !undo)
      await record(tx, b, actor, confirm ? "override_confirmed" : "override_disputed", data);
    if (undo) await record(tx, b, actor, "override_taken_back", data);
    return itemView(tx, actor, i.id, i.communityId);
  });
}
