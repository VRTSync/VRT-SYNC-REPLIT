import { alias } from "drizzle-orm/pg-core";
import { CATEGORY_LABELS, WORK_CATEGORIES, type WorkCategory } from "@workspace/layer-colors";
import { containsPrice } from "./priceGuard";
import { and, or, eq, desc, asc, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  assets,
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
  type HubMessage,
  type HubItem,
  type HubEvent,
  type HubFile,
  type HubOverride,
} from "@workspace/db";
import { namedAssets, activeAsset } from "../mapItems";
import { db } from "../db";
import * as policy from "../policy";
import type { Actor, HubViewer } from "../policy";
import { dayNumber, todayInDenver } from "../scheduleDates";
import * as flow from "./flow";
import { dateLabel, eventText, laneLabel, money, priceStatements, reasonLabel, type Names } from "./history";
import { placesOf, placeWork } from "../places";
import { attachHubFile } from "./files";
import { latestStep } from "./steps";
import { updateCompany } from "../storage";
import * as alerts from "./alerts";
import { SyncHubError } from "./errors";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const missing = () => new SyncHubError(404, "Item not found");
const denied = () => new SyncHubError(403, "Access denied");
const readonlySnapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const listQuery = z.object({
  type: z.literal("work_orders").optional(),
  filter: z.enum(["needs_me", "open", "late", "unread", "done"]).optional(),
  finished: z.enum(["all", "completed", "outside", "cancelled", "declined"]).optional(),
  category: hubCategory.optional(),
  kind: z.enum(["service_request", "extra_work"]).optional(),
  q: z.string().trim().optional(),
  sort: z.enum(["needs_me", "recent", "newest", "oldest"]).optional(),
  cursor: z.string().max(512).optional(),
});

async function scope(tx: Tx, a: Actor, id: string, detail: boolean, access: boolean) {
  const [company] = a.companyId ? await tx.select().from(companies).where(eq(companies.id, a.companyId)) : [];
  const viewer = policy.communityViewer(a, access, company);
  if (!viewer) throw detail ? missing() : denied();
  const [community] = await tx
    .select({
      id: communities.id,
      name: communities.name,
      approvalLimitCents: communities.approvalLimitCents,
      limit: policy.decisionLimit(),
    })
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
  since: Date = i.createdAt,
) {
  const live = !v.former && !flow.isFinished(i),
    daysLate = live ? flow.daysLate(i, now) : 0,
    need = policy.needsMe(v, i, limit, now);
  return {
    daysLate,
    // Days with the same person. A date still to come is an answer, so nobody is keeping it waiting.
    daysWaiting:
      live && (daysLate || !flow.isScheduled(i)) ? daysLate || Math.max(0, dayNumber(todayInDenver(now)) - dayNumber(todayInDenver(since))) : 0,
    id: i.id,
    number: i.number,
    type: i.type,
    category: i.category,
    title: i.title,
    safety: i.safety,
    createdAt: i.createdAt,
    status: statusFor(v, i, limit, now),
    waitingOn: policy.waitingOnFor(v, i, limit, names),
    needsMe: { ...need, todo: need.needs ? todo(need.reason, v, i) : null },
  };
}
/** The next step in a few words, with the amount when there is one to decide. */
function todo(reason: string, v: HubViewer, i: HubItem) {
  const price = policy.seesPrices(v) && i.priceCents != null ? " " + money(i.priceCents) : "";
  if (reason === "Approve or decline") return "Approve" + price;
  if (reason.startsWith("Review the price")) return "Review" + price;
  return reason.replace("Send it to", "Send to").replace("Reopened: acknowledge", "Acknowledge again");
}
type ListQuery = z.infer<typeof listQuery>;
/** Everything on one property that this person may see, before any filter is chosen. */
async function listRows(tx: Tx, a: Actor, id: string, access: boolean, q: ListQuery, now: Date) {
  const ctx = await scope(tx, a, id, false, access);
  const off = policy.crewFeaturesOff(ctx.viewer, ctx.company);
  const rows = off
    ? []
    : await tx
        .select({
          item: hubItems,
          link: hubItemCompanies,
          contractor: companies.name,
          pendingOverride: sql<boolean>`exists(select 1 from hub_overrides o where o.item_id=${hubItems.id} and o.authorized_by_user_id=${a.id} and o.state='pending')`,
          // The item page's photos: a former contractor sees those from before it was moved.
          photoCount: sql<number>`(select count(*)::int from hub_files f where f.item_id=${hubItems.id} and f.kind='item_photo' and (${hubItemCompanies.removedAt} is null or f.created_at<=${hubItemCompanies.removedAt}))`,
          photoId: sql<string | null>`(select f.id from hub_files f where f.item_id=${hubItems.id} and f.kind='item_photo' and (${hubItemCompanies.removedAt} is null or f.created_at<=${hubItemCompanies.removedAt}) order by f.created_at, f.id limit 1)`,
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
            q.kind ? eq(hubItems.type, q.kind) : undefined,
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
  const since = await latestStep(tx, [...viewers.keys()]);
  const visible = rows.flatMap(({ item: i, contractor, photoCount, photoId }) => {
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
        ctx.community.limit,
        { management: ctx.management, contractor: contractor ?? "Contractor" },
        now,
        since.get(i.id),
      ),
      communityId: id,
      communityName: ctx.community.name,
      locationText: i.locationText,
      photoCount,
      photoId,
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
  return { ctx, off, visible };
}
type ListRows = Awaited<ReturnType<typeof listRows>>["visible"];
function pickRows(visible: ListRows, viewer: HubViewer, q: ListQuery) {
  const counts = {
    needs_me: visible.filter((x) => x.row.needsMe.needs).length,
    open: visible.filter((x) => !x.done).length,
    late: visible.filter((x) => x.row.daysLate).length,
    unread: visible.filter((x) => x.row.unread).length,
    done: visible.filter((x) => x.done).length,
  };
  const filter = q.filter ?? (counts.needs_me ? "needs_me" : "open");
  const sort = q.sort ?? (policy.offersNeedsMe(viewer) ? "needs_me" : "recent");
  const items = visible
    .filter(({ row, done, finished }) =>
      filter === "needs_me"
        ? row.needsMe.needs
        : filter === "late"
          ? row.daysLate > 0
        : filter === "unread"
          ? row.unread > 0
          : filter === "done"
            ? done && (!q.finished || q.finished === "all" || q.finished === finished)
            : !done,
    )
    .map((x) => x.row);
  const openSafety = new Set(visible.filter((x) => !x.done && x.row.safety).map((x) => x.row.id));
  items.sort((x, y) => {
    if (sort === "oldest" || sort === "newest")
      return (sort === "oldest" ? 1 : -1) * (+x.createdAt - +y.createdAt || x.number - y.number);
    const rank = (r: typeof x) => (r.needsMe.needs ? 1 + Number(!!r.daysLate) + 2 * Number(r.safety) : openSafety.has(r.id) ? 0.75 : r.daysLate ? 0.5 : 0);
    return (sort === "needs_me" ? rank(y) - rank(x) : 0) || +y.updatedAt - +x.updatedAt || y.number - x.number;
  });
  return { counts, items };
}
function listPage(visible: ListRows, viewer: HubViewer, q: ListQuery) {
  const { counts, items } = pickRows(visible, viewer, q);
  const cursor = (row: (typeof items)[number]) => Buffer.from(row.id).toString("base64url");
  const start = q.cursor === undefined ? 0 : items.findIndex((r) => cursor(r) === q.cursor) + 1;
  if (q.cursor !== undefined && !start) throw new SyncHubError(400, "Invalid cursor");
  return {
    counts,
    items: items.slice(start, start + 50),
    nextCursor: items.length > start + 50 ? cursor(items[start + 49]) : null,
  };
}
export async function listItems(a: Actor, id: string, query: unknown) {
  const access = await policy.canAccessCommunity(a, id);
  return db.transaction(async (tx) => {
    const q = listQuery.parse(query);
    const { ctx, off, visible } = await listRows(tx, a, id, access, q, new Date());
    return {
      community: ctx.community,
      viewer: {
        kind: ctx.viewer.kind,
        canCreate: policy.canCreateHubItem(ctx.viewer),
        ...policy.crewFeaturesView(ctx.viewer, ctx.company),
      },
      ...listPage(visible, ctx.viewer, q),
      ...(off ? { crewFeaturesOff: true } : {}),
    };
  }, readonlySnapshot);
}
/** How many work orders each property shows on the list across all of them. */
const PER_PROPERTY = 3;
/** The sorted list split by property: most waiting on this person first, then most late, then by name. */
function byProperty(visible: ListRows, viewer: HubViewer, q: ListQuery) {
  const { counts, items } = pickRows(visible, viewer, q);
  const groups = new Map<string, typeof items>();
  for (const row of items) groups.set(row.communityId, [...(groups.get(row.communityId) ?? []), row]);
  const properties = [...groups].map(([id, rows]) => ({
    id,
    name: rows[0].communityName,
    total: rows.length,
    needsMe: rows.filter((r) => r.needsMe.needs).length,
    late: rows.filter((r) => r.daysLate).length,
    items: rows.slice(0, PER_PROPERTY),
  }));
  if ((q.sort ?? "needs_me") === "needs_me")
    properties.sort((x, y) => y.needsMe - x.needsMe || y.late - x.late || x.name.localeCompare(y.name));
  return { counts, properties, items: properties.flatMap((p) => p.items), nextCursor: null };
}
/** The same list across every property this person has. Only properties with work orders are read. */
export async function listAllItems(a: Actor, query: unknown) {
  return db.transaction(async (tx) => {
    const q = listQuery.parse(query),
      now = new Date();
    const [company] = a.companyId ? await tx.select().from(companies).where(eq(companies.id, a.companyId)) : [];
    const viewer = policy.communityViewer(a, true, company);
    if (!viewer) throw denied();
    const ids = await tx
      .selectDistinct({ id: hubItems.communityId })
      .from(hubItems)
      .where(
        a.role === "admin"
          ? undefined
          : sql`(${hubItems.communityId}=${a.hoaCommunityId} or exists
              (select 1 from community_members m where m.user_id=${a.id} and m.community_id=${hubItems.communityId}))`,
      );
    const off = policy.crewFeaturesOff(viewer, company);
    const visible: ListRows = [];
    if (!off) for (const { id } of ids) visible.push(...(await listRows(tx, a, id, true, q, now)).visible);
    return {
      community: null,
      viewer: {
        kind: viewer.kind,
        canCreate: policy.canCreateHubItem(viewer),
        ...policy.crewFeaturesView(viewer, company),
      },
      ...byProperty(visible, viewer, q),
      ...(off ? { crewFeaturesOff: true } : {}),
    };
  }, readonlySnapshot);
}

// Starting from the actor keeps company settings available even with no matching work.
async function visibleWork(a: Actor, { ids, filter, activeOnly }: {
  ids?: string[];
  filter?: ReturnType<typeof and>;
  activeOnly?: boolean;
}, database: Pick<typeof db, "select"> = db) {
  const pendingOverride = sql<boolean>`exists(select 1 from hub_overrides o where o.item_id=${hubItems.id} and o.authorized_by_user_id=${a.id} and o.state='pending')`;
  const rows = await database.select({
    item: hubItems, link: hubItemCompanies, company: companies,
    community: { id: communities.id, name: communities.name, limit: policy.decisionLimit() },
    member: communityMembers.id, joinedAt: communityMembers.joinedAt, pendingOverride,
  }).from(users)
    .leftJoin(companies, eq(companies.id, a.companyId ?? ""))
    .leftJoin(hubItems, and(
      inArray(hubItems.type, ["service_request", "extra_work"]),
      ids ? inArray(hubItems.communityId, ids) : sql`(${hubItems.communityId}=${a.hoaCommunityId} or exists
        (select 1 from community_members m where m.user_id=${a.id} and m.community_id=${hubItems.communityId}))`,
      activeOnly ? sql`(${hubItems.status} not in ('completed','cancelled','declined','handled_outside') or ${pendingOverride} or ${filter ?? sql`false`})` : filter,
    ))
    .leftJoin(communities, eq(communities.id, hubItems.communityId))
    .leftJoin(communityMembers, and(eq(communityMembers.communityId, hubItems.communityId), eq(communityMembers.userId, a.id)))
    .leftJoin(hubItemCompanies, and(policy.visibleHubLink(), eq(hubItemCompanies.itemId, hubItems.id),
      eq(hubItemCompanies.companyId, a.companyId ?? "")))
    .where(eq(users.id, a.id));
  const company = rows[0]?.company ?? undefined;
  const self = policy.communityViewer(a, true, company);
  const crewFeaturesOff = !!self && policy.crewFeaturesOff(self, company);
  const visible = rows.flatMap(({ item, link, community, member, joinedAt, pendingOverride }) => {
    if (!item || !community) return [];
    const viewer = policy.hubViewer(a, item, {
      access: policy.hubAccess(a, community.id, !!member), company, joinedAt: joinedAt ?? undefined,
      companies: link ? [link] : [], pendingOverride,
    });
    return viewer ? [{ item, community, viewer }] : [];
  });
  return { visible, crewFeaturesOff };
}

const onAsset = (id: string) =>
  sql`(${hubItems.assetId}=${id} or exists(select 1 from hub_item_assets l where l.item_id=${hubItems.id} and l.asset_id=${id}))`;

/** Finished work orders that came with an invoice this person may open. */
export async function workInvoices(a: Actor, ids: string[], assetId?: string) {
  if (!ids.length) return [];
  const { visible } = await visibleWork(a, {
    ids, filter: and(eq(hubItems.type, "extra_work"), eq(hubItems.status, "completed"), assetId ? onAsset(assetId) : undefined),
  });
  const mine = visible.filter(({ viewer }) => !viewer.former && policy.seesPrices(viewer));
  if (!mine.length) return [];
  const itemIds = mine.map(({ item }) => item.id);
  const files = await db.select({ id: hubFiles.id, itemId: hubFiles.itemId, name: hubFiles.fileName, at: hubFiles.createdAt })
    .from(hubFiles).where(and(inArray(hubFiles.itemId, itemIds), eq(hubFiles.kind, "invoice_pdf"))).orderBy(hubFiles.createdAt);
  // The latest one stands, and one from before a reopening does not count.
  const latest = new Map(files.map((f) => [f.itemId, f]));
  const names = new Map((await db.select({ id: companies.id, name: companies.name }).from(companies)
    .where(inArray(companies.id, mine.flatMap(({ item }) => item.contractorCompanyId ?? [])))).map((c) => [c.id, c.name]));
  return mine.flatMap(({ item, community }) => {
    const file = latest.get(item.id);
    return file && (!item.reopenedAt || file.at > item.reopenedAt)
      ? [{ item, community, file, contractor: names.get(item.contractorCompanyId ?? "") ?? "Contractor" }] : [];
  });
}

async function mapRows(a: Actor, id: string, assetId?: string) {
  if (!await policy.canUseCommunityMapData(a, id)) throw denied();
  const access = await policy.canAccessCommunity(a, id);
  return db.transaction(async tx => {
    const ctx = await scope(tx, a, id, false, access);
    const { visible, crewFeaturesOff } = await visibleWork(a, {
      ids: [id], filter: assetId ? onAsset(assetId) : undefined,
    }, tx);
    const now = new Date();
    const current = visible.filter(({ viewer, item }) => !viewer.former && item.status !== "cancelled" && item.status !== "declined")
      .sort(({ item: x }, { item: y }) => +y.createdAt - +x.createdAt || y.number - x.number);
    const selected = crewFeaturesOff ? [] : assetId ? current.slice(0, 50) : current;
    const linked = selected.some(r => r.item.assetId) ? await namedAssets(tx, id) : null;
    const ids = selected.map(r => r.item.id);
    const meta = ids.length ? await tx.select({ id: hubItems.id, contractor: companies.name,
      photoCount: sql<number>`(select count(*)::int from hub_files f where f.item_id=${hubItems.id} and f.kind='item_photo')` })
      .from(hubItems).leftJoin(companies, eq(companies.id, hubItems.contractorCompanyId))
      .where(sql`${hubItems.id} = any(${sql.param(ids)}::varchar[])`) : [];
    const byId = new Map(meta.map(r => [r.id, r]));
    const rows = selected.map(({ item: i, viewer: v, community }) => {
      const info = byId.get(i.id);
      const asset = i.assetId ? linked?.get(i.assetId) : null;
      const hasSpot = i.latitude != null && i.longitude != null;
      const finishedOn = i.status === "completed" ? i.completedOn ?? todayInDenver(i.completedAt ?? i.updatedAt)
        : i.status === "handled_outside" ? i.outsideDoneOn ?? todayInDenver(i.outsideAt ?? i.updatedAt) : null;
      const safe = (s: string | null) => s && !policy.seesPrices(v) && containsPrice(s) ? null : s;
      const row = summary(i, v, community.limit, { management: ctx.management, contractor: info?.contractor ?? "Contractor" }, now);
      return { finished: flow.isFinished(i), work: {
        ...row, title: safe(row.title) ?? `#${i.number}`, status: { ...row.status, detail: safe(row.status.detail) },
        waitingOn: { ...row.waitingOn, label: row.waitingOn.label === "—" ? "None" : safe(row.waitingOn.label) ?? "Contractor" },
        lat: hasSpot ? i.latitude : asset?.lat ?? null, lng: hasSpot ? i.longitude : asset?.lng ?? null,
        assetId: asset?.id ?? null, assetName: safe(asset?.name ?? null), locationText: safe(i.locationText),
        plannedDate: i.plannedDate, photoCount: info?.photoCount ?? 0, finishedOn,
      } };
    });
    return { rows, crewFeaturesOff };
  }, readonlySnapshot);
}

export async function mapWork(a: Actor, communityId: string, year?: unknown) {
  const current = Number(todayInDenver().slice(0, 4));
  const target = year === undefined ? current : z.union([z.string().regex(/^\d{4}$/), z.int()]).transform(Number).parse(year);
  if (target < current - 2 || target > current) throw invalid("Choose this year or one of the last two years.");
  const { rows, crewFeaturesOff } = await mapRows(a, communityId);
  const open = rows.filter(r => !r.finished).map(r => r.work);
  const done = rows.filter(r => r.finished && r.work.finishedOn?.startsWith(`${target}-`)).map(r => r.work);
  return { open, noSpot: open.filter(r => r.lat == null || r.lng == null).length, done, crewFeaturesOff };
}

export async function assetWork(a: Actor, id: string) {
  const [asset] = await db.select({ community: assets.communityId }).from(assets).where(eq(assets.id, id));
  if (!asset) throw missing();
  return { items: (await mapRows(a, asset.community, id)).rows.map(r => r.work) };
}

const longest = 90;
/** Work orders for the Reports page. It gets printed and passed around, so nothing in it is said to "you". */
export async function reportWork(a: Actor, id: string, from: string, to: string) {
  const { visible } = await visibleWork(a, { ids: [id] });
  const now = new Date();
  const finishedOn = (i: HubItem) =>
    i.status === "completed" ? i.completedOn ?? todayInDenver(i.completedAt ?? i.updatedAt)
      : i.status === "handled_outside" ? i.outsideDoneOn ?? todayInDenver(i.outsideAt ?? i.updatedAt) : null;
  const picked = visible.filter(({ item, viewer }) => {
    if (viewer.former) return false;
    const day = finishedOn(item);
    return day ? day >= from && day <= to : !flow.isFinished(item);
  });
  const ids = [...new Set(picked.flatMap(({ item }) => item.contractorCompanyId ?? []))];
  const [names, places, since] = await Promise.all([
    ids.length ? db.select({ id: companies.id, name: companies.name }).from(companies).where(inArray(companies.id, ids)) : [],
    placesOf(db, "work", picked.map(({ item }) => item)),
    latestStep(db, picked.filter(({ item }) => !flow.isFinished(item)).map(({ item }) => item.id)),
  ]);
  const company = new Map(names.map((c) => [c.id, c.name]));
  const lines = picked.map(({ item: i, viewer, community }) => {
    const contractor = i.contractorCompanyId ? company.get(i.contractorCompanyId) ?? null : null,
      outside = i.status === "handled_outside",
      mapped = (places.get(i.id) ?? []).map((p) => p.name),
      open = !flow.isFinished(i),
      late = open ? flow.daysLate(i, now) : 0;
    const party = open && (late || !flow.isScheduled(i)) ? flow.waitingOn(i, community.limit)?.party : undefined;
    const who = party === "pm" || party === "routing" ? "the Property Manager" : party === "hoa_admin" ? "the HOA Admin" : contractor ?? "the contractor";
    const days = late || Math.max(0, dayNumber(todayInDenver(now)) - dayNumber(todayInDenver(since.get(i.id) ?? i.createdAt)));
    return {
      id: i.id, number: i.number, title: i.title, category: i.category, type: i.type,
      contractor: outside ? null : contractor,
      place: i.locationText || (mapped.length ? mapped.slice(0, 2).join(", ") + (mapped.length > 2 ? ` and ${mapped.length - 2} more` : "") : i.wholeProperty ? "Whole property" : null),
      priceCents: outside || i.type !== "extra_work" || !policy.seesPrices(viewer) ? null : i.priceCents,
      finishedOn: finishedOn(i),
      waiting: party ? `Waiting on ${who}` + (days ? `, ${days > longest ? "more than " + longest : days} ${days === 1 ? "day" : "days"}` : "") : null,
      status: flow.displayStatus(i, now).label,
      decision: i.status === "price_sent",
      safety: i.safety,
      outside: outside ? i.outsideVendor || "yes" : null,
    };
  });
  return {
    finished: lines.filter((l) => l.finishedOn).sort((x, y) => y.finishedOn!.localeCompare(x.finishedOn!) || y.number - x.number),
    open: lines.filter((l) => !l.finishedOn).sort((x, y) => Number(y.safety) - Number(x.safety) || x.number - y.number),
  };
}

type VisibleWork = Awaited<ReturnType<typeof visibleWork>>["visible"];
function neededWork(visible: VisibleWork) {
  const now = new Date();
  return visible.flatMap(({ item, community, viewer }) => {
    const need = policy.needsMe(viewer, item, community.limit, now);
    return need.needs ? [{ item, community, reason: need.reason }] : [];
  }).sort(({ item: x }, { item: y }) =>
    Number(y.safety) - Number(x.safety) || +x.updatedAt - +y.updatedAt || x.number - y.number);
}

export function emptyWork() {
  return { needsYou: 0, safety: 0, open: 0, byCategory: Object.fromEntries(WORK_CATEGORIES.map((c) => [c, 0])) as Record<WorkCategory, number> };
}
export async function dashboardWork(a: Actor, communityIds: string[]) {
  const byCommunity: Record<string, ReturnType<typeof emptyWork>> = Object.create(null);
  const empty = { byCommunity, needed: [], crew: null, crewFeaturesOff: false };
  if (!communityIds.length) return empty;
  const crew = policy.appDashboardPersona(a) === "crew";
  const today = todayInDenver();
  const monday = dayNumber(today) - (new Date(today).getUTCDay() + 6) % 7;
  const thisWeek = (day: string) => dayNumber(day) >= monday && dayNumber(day) < monday + 7;
  // Timestamps are UTC without zone. Include the week boundary padding, then check Denver dates below.
  const since = new Date(monday * 86400000).toISOString();
  const recent = crew ? sql`(${hubItems.workDoneAt} >= ${since} or ${hubItems.completedAt} >= ${since})` : undefined;
  const { visible, crewFeaturesOff } = await visibleWork(a, { ids: communityIds, filter: recent, activeOnly: true });
  if (crewFeaturesOff) return { ...empty, crewFeaturesOff };
  for (const id of communityIds) byCommunity[id] = emptyWork();
  let doneThisWeek = 0;
  for (const { item, viewer } of visible) {
    if (viewer.former) continue;
    const counts = byCommunity[item.communityId];
    if (!flow.isFinished(item)) {
      counts.open++;
      counts.byCategory[item.category]++;
    }
    if (crew && ((item.workDoneBy === a.id && item.workDoneAt && thisWeek(todayInDenver(item.workDoneAt))) ||
      (item.completedBy === a.id && item.completedAt && thisWeek(todayInDenver(item.completedAt))))) doneThisWeek++;
  }
  const needed = neededWork(visible).map(({ item, reason }) => {
    const counts = byCommunity[item.communityId];
    counts.needsYou++;
    if (item.safety) counts.safety++;
    return { item, reason, communityId: item.communityId };
  });
  const items = needed.map(n => n.item);
  return { byCommunity, needed, crewFeaturesOff, crew: crew ? {
    items, doneThisWeek, plannedThisWeek: items.filter(i => i.plannedDate && thisWeek(i.plannedDate)).length,
  } : null };
}

export const daysLate = (item: HubItem) => flow.daysLate(item, new Date());

export function dashboardTitle(item: HubItem, crew: boolean) {
  return crew && containsPrice(item.title) ? `#${item.number}` : item.title;
}

export async function activityWork(a: Actor, ids: string[], itemIds: string[]) {
  const result = new Map<string, HubItem>();
  if (!itemIds.length) return result;
  const { visible } = await visibleWork(a, { ids, filter: inArray(hubItems.id, itemIds) });
  for (const { item, viewer } of visible) if (!viewer.former) result.set(item.id, item);
  return result;
}

export async function searchWorkOrders(a: Actor, ids: string[], q: string) {
  if (!ids.length || !q.trim()) return [];
  const term = q.trim().toLowerCase();
  const numeric = term.replace(/^#/, "");
  const { visible } = await visibleWork(a, { ids, filter: or(
    sql`strpos(lower(${hubItems.title}), ${term}) > 0`, sql`strpos(lower(${hubItems.locationText}), ${term}) > 0`,
    sql`strpos('#' || ${hubItems.number}, ${term}) > 0`,
  ) });
  const now = new Date();
  return visible.flatMap(({ item, viewer }) => {
    if (viewer.former) return [];
    const label = policy.seesPrices(viewer) || !containsPrice(item.title) ? `#${item.number} ${item.title}` : `#${item.number}`;
    const relevance = String(item.number) === numeric ? 110 : item.title.toLowerCase() === term ? 100 : 60;
    return [{ id: item.id, type: "work_order" as const, label, status: flow.displayStatus(item, now).label,
      communityId: item.communityId, relevance }];
  }).sort((x, y) => y.relevance - x.relevance || x.id.localeCompare(y.id)).slice(0, 20);
}

export async function needsYou(a: Actor) {
  const viewer = policy.communityViewer(a, true, undefined);
  if (!viewer || !policy.offersNeedsMe(viewer)) return { total: 0, communities: [], items: [] };
  const needed = neededWork((await visibleWork(a, { activeOnly: true })).visible);
  const groups = new Map<string, { id: string; name: string; count: number; safety: number }>();
  for (const { item, community } of needed) {
    const g = groups.get(community.id) ?? { id: community.id, name: community.name, count: 0, safety: 0 };
    g.count++;
    if (item.safety) g.safety++;
    groups.set(community.id, g);
  }
  return {
    total: needed.length,
    communities: [...groups.values()].sort((x, y) => x.name.localeCompare(y.name) || (x.id < y.id ? -1 : 1)),
    items: needed.slice(0, 10).map(({ item, community, reason }) => ({
      id: item.id,
      number: item.number,
      title: item.title,
      communityName: community.name,
      reason,
      safety: item.safety,
      updatedAt: item.updatedAt,
    })),
  };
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
  return { item, v, ctx, overrides, pending, links };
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
    category: CATEGORY_LABELS[i.category],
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
    return { events: events.filter(e => v.kind !== "am" || (e.kind !== "screened" && !(e.kind === "reminded" && e.data.to !== "am"))).map((e) => eventText(e, v, names)) };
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
  const { item: i, v, ctx, overrides, pending, links } = await loadItem(tx, a, id, communityId);
  const { events, move } = await eventsFor(tx, v, id);
  const stats = (await activity(tx, a, new Map([[id, v]]))).get(id) ?? [];
  const laneIds = laneCompanies(ctx, links, stats);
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
    limit = ctx.community.limit;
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
  const linked = i.assetId && !v.former ? (await namedAssets(tx, communityId)).get(i.assetId) : null;
  const since = (await latestStep(tx, [id])).get(id);
  const base = {
    ...summary(i, v, limit, names, new Date(), since),
    // Only a reminder about where things stand now. The contractor never sees one sent to the other side.
    remindedAt:
      v.former || v.kind === "crew"
        ? null
        : (events.filter((e) => e.kind === "reminded" && (!since || e.at > since) && (v.kind !== "am" || e.data.to === "am")).at(-1)?.at ?? null),
    asset: linked ? { id: linked.id, name: policy.seesPrices(v) || !containsPrice(linked.name) ? linked.name : "Map item" } : null,
    // Every item it was done on, once it is finished. A name that shows a price stays hidden from crews.
    place: v.former ? null : {
      whole: i.wholeProperty,
      items: ((await placesOf(tx, "work", [i])).get(i.id) ?? []).map((x) => policy.seesPrices(v) || !containsPrice(x.name) ? x : { ...x, name: "Map item" }),
    },
    communityId: i.communityId,
    communityName: ctx.community.name,
    description: i.description,
    location: { lat: i.latitude, lng: i.longitude, text: i.assetId && !policy.seesPrices(v) && i.locationText && containsPrice(i.locationText) ? null : i.locationText },
    locked: flow.isFinished(i),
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
    finish:
      !v.former && end
        ? {
            kind: i.status,
            ...end,
            by: by(end.by),
            ...(policy.seesPrices(v) && i.status === "handled_outside" ? { pdf: pdf("outside_pdf") } : {}),
          }
        : null,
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
      .select({ id: hubMessages.id, body: hubMessages.body, at: hubMessages.createdAt })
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
    return {
      ...base,
      instructions: messages.map(({ id, ...m }) => ({
        ...m,
        author: "From " + names.contractor,
        photos: files
          .filter((f) => f.kind === "message_photo" && f.messageId === id)
          .map((f) => ({ fileId: f.id })),
      })),
    };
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
            statements: priceStatements({
              cents: i.priceCents,
              contractor: names.contractor,
              number: i.number,
              title: i.title,
              community: ctx.community.name,
              quote: pdf("quote_pdf")?.name,
            }),
          }
        : null,
    screening:
      v.kind !== "am" && !v.former && i.screenedAt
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
type ItemContext = Awaited<ReturnType<typeof loadItem>>;
function laneCompanies(ctx: ItemContext['ctx'], links: ItemContext['links'], stats: LaneStat[]) {
  return [
    ...ctx.managers.map((m) => m.id),
    ...links.map((l) => l.companyId),
    ...stats.filter((l) => l.key.startsWith("company:")).map((l) => l.key.slice(8)),
  ];
}
async function visibleLanes(tx: Tx, a: Actor, id: string, c: ItemContext) {
  const stats = (await activity(tx, a, new Map([[id, c.v]]))).get(id) ?? [];
  return policy.lanesFor(c.v, c.item, laneCompanies(c.ctx, c.links, stats));
}

export async function markUnread(a: Actor, id: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction(async (tx) => {
    const c = await loadItem(tx, a, id, communityId);
    if (c.v.kind === "crew") throw denied();
    const lanes = await visibleLanes(tx, a, id, c);
    const cutoff = c.v.removedAt;
    const changed = await tx.execute(sql`
      INSERT INTO hub_reads (user_id, item_id, lane_key, last_read_at)
      SELECT ${a.id}, ${id}, l.key, max(m.created_at) - interval '1 millisecond'
      FROM hub_messages m
      JOIN unnest(${sql.param(lanes)}::text[]) l(key) ON l.key =
        CASE WHEN m.lane='company' THEN 'company:'||m.lane_company_id ELSE m.lane::text END
      WHERE m.item_id=${id} AND m.author_user_id<>${a.id} AND m.deleted_at IS NULL
        ${cutoff ? sql`AND m.created_at <= ${cutoff.toISOString()}::timestamp` : sql``}
      GROUP BY l.key
      ON CONFLICT (user_id,item_id,lane_key) DO UPDATE SET last_read_at=excluded.last_read_at
      RETURNING lane_key`);
    if (!changed.rows.length) throw new SyncHubError(409, "There's nothing to mark unread yet.");
    return { ok: true };
  });
}
export async function markRead(a: Actor, id: string, laneKey: string) {
  const communityId = await itemCommunity(a, id);
  return db.transaction(async (tx) => {
    const c = await loadItem(tx, a, id, communityId);
    let keys = [laneKey];
    if (laneKey === "all") {
      if (c.v.kind === "crew") return null;
      keys = await visibleLanes(tx, a, id, c);
    } else {
      checkLane(c, laneKey);
      if (!policy.seesLane(c.v, laneKey)) throw denied();
    }
    const lastReadAt = sql`clock_timestamp() at time zone 'UTC'`;
    await tx
      .insert(hubReads)
      .values(keys.map((key) => ({ userId: a.id, itemId: id, laneKey: key, lastReadAt })))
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
  const [decision] = await tx
    .select({ limit: policy.decisionLimit() })
    .from(communities)
    .where(eq(communities.id, communityId));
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
    actorName: user.displayName,
    actorRole: policy.hubPerson(user.role, user.displayName, company?.name ?? "").roleLabel,
    company,
    limit: decision.limit,
    community,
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
type Batch = { item: HubItem; events: HubEvent[]; plannedMessage?: HubMessage };
async function write<T>(fn: (tx: Tx, batches: Batch[]) => Promise<T>) {
  const batches: Batch[] = [];
  const result = await db.transaction((tx) => fn(tx, batches));
  for (const b of batches)
    try {
      await alerts.onEvents(b.events, b.item);
    } catch (err) {
      console.error("SyncHub post-commit alert failed", err);
    }
  for (const b of batches) {
    if (!b.plannedMessage) continue;
    try {
      await alerts.onMessage(b.plannedMessage, b.item);
    } catch (err) {
      console.error("SyncHub post-commit message alert failed", err);
    }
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
    const asset = d.assetId ? await activeAsset(tx, community, d.assetId) : null;
    if (d.assetId && !asset) throw invalid("That item isn't on this property's map.");
    const fallback = !d.location && !d.locationText ? asset : null;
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
        assetId: d.assetId,
        latitude: d.location?.lat ?? fallback?.lat,
        longitude: d.location?.lng ?? fallback?.lng,
        locationText: d.locationText ?? fallback?.name,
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
  const [message] = await tx.insert(hubMessages).values({
    itemId: item.id,
    lane,
    laneCompanyId: lane === "company" ? item.contractorCompanyId : null,
    authorUserId: actor.id,
    authorAsSupport: actor.role === "admin",
    body,
    crewVisible,
    clientKey: `action:${lane}:${eventId}`,
    createdAt: new Date(),
  }).returning();
  return message;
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
      throw new SyncHubError(409, "Someone else just changed this work order. Reload to see the change.", {
        version: i.version,
      });
    if ("round" in d && d.round !== i.priceRound)
      throw new SyncHubError(409, "The price changed. Reload to see the new price.");
    const denial = policy.hubDenial(key, v, i, c);
    if (denial) throw new SyncHubError(403, denial);
    if (!policy.hubMoment(key, i, c, now, d.key === "decline" && d.mode === "revise"))
      throw new SyncHubError(409, `This can't be done now: the work order is ${flow.displayStatus(i, now).label}.`);
    const b: Batch = { item: i, events: [] };
    batches.push(b);
    const event = (kind: string, data: Record<string, unknown>) => record(tx, b, actor, kind, data);
    const remove = (returnEvent?: HubEvent) =>
      tx
        .update(hubItemCompanies)
        .set({ removedAt: returnEvent ? sql`(select at from hub_events where id=${returnEvent.id})` : now })
        .where(and(eq(hubItemCompanies.itemId, id), eq(hubItemCompanies.companyId, i.contractorCompanyId!)));
    /** Who agreed, kept as it was that day even if their name or role changes later. */
    const signer = () => ({ name: c.actorName, role: c.actorRole });
    const statements = async () => {
      const [contractor] = i.contractorCompanyId
        ? await tx.select({ name: companies.name }).from(companies).where(eq(companies.id, i.contractorCompanyId))
        : [];
      const [quote] = await tx
        .select({ name: hubFiles.fileName })
        .from(hubFiles)
        .where(and(eq(hubFiles.itemId, id), eq(hubFiles.kind, "quote_pdf"), eq(hubFiles.priceRound, i.priceRound)))
        .orderBy(desc(hubFiles.createdAt))
        .limit(1);
      return priceStatements({
        cents: i.priceCents!,
        contractor: contractor?.name ?? "Contractor",
        number: i.number,
        title: i.title,
        community: c.community.name,
        quote: quote?.name,
      });
    };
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
      case "plan": {
        patch.plannedDate = d.plannedDate;
        const lateFrom = flow.daysLate(i, now) ? i.plannedDate : undefined;
        const e = await event("planned", { plannedDate: d.plannedDate, ...(lateFrom ? { lateFrom, note: d.note } : {}) });
        if (d.note) {
          const message = await insertActionMessage(tx, i, "everyone", d.note, actor, { crewVisible: false, eventId: e.id });
          // A late job's new date has its own alert, which already carries the note.
          if (!lateFrom) b.plannedMessage = message;
        }
        break;
      }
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
        if (instructions && containsPrice(instructions)) throw invalid("Leave prices out of crew instructions.");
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
        const e = await event("price_sent", { cents: d.priceCents, round, reason: d.reason });
        if (d.included) await insertActionMessage(tx, i, "everyone", "What's included: " + d.included, actor, { crewVisible: false, eventId: e.id });
        break;
      }
      case "screen": {
        const said = await statements();
        const statement = { approve: said.recommendApprove, decline: said.recommendDecline, none: said.recommendNone }[d.rec];
        Object.assign(patch, { screenedAt: now, screenedBy: a.id, screenRec: d.rec, screenNote: d.note ?? statement });
        await event("screened", { rec: d.rec, note: d.note, statement });
        break;
      }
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
        if (d.key === "decline" && d.mode === "revise" && !d.note)
          throw invalid("Say what needs to change in the price.");
        const agreed = d.key === "override" ? null : await statements();
        const note = d.key === "override" ? d.reason : d.note,
          approve = d.key === "override" ? d.action === "approve" : d.key === "approve";
        if (approve) {
          Object.assign(patch, {
            status: "approved",
            approvedAt: now,
            approvedBy: a.id,
            approvalNote: [agreed?.approve, note].filter(Boolean).join(" "),
            approvedByOverrideId: overrideId ?? null,
          });
          await event("approved", {
            cents: i.priceCents,
            note,
            overrideId,
            ...(agreed ? { statement: agreed.approve, round: i.priceRound, signer: signer() } : {}),
          });
        } else if (d.key === "decline" && d.mode === "revise") {
          Object.assign(patch, {
            status: "submitted",
            revisionRequestedAt: now,
            revisionRequestedBy: a.id,
            revisionNote: note,
          });
          await event("revision_asked", { note });
        } else {
          Object.assign(patch, { status: "declined", declinedAt: now, declinedBy: a.id, declineNote: note ?? agreed?.decline });
          await event("declined", { note, overrideId, ...(agreed ? { statement: agreed.decline, signer: signer() } : {}) });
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
        if (!invoicing && d.place) Object.assign(patch, await placeWork(tx, i, d.place));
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

// Conversations. Authorization is resolved once per request, not per message.
type Conversation = Pick<Awaited<ReturnType<typeof loadItem>>, "item" | "v" | "links"> & {
  ctx: { managers: { id: string }[]; management: string };
};
// One policy lookup for the live actor, property, eligible companies, and removal cutoff.
// Message data is then fetched in two statements, plus steps for Everyone.
async function conversationScope(tx: Tx, a: Actor, id: string): Promise<Conversation> {
  const rows = await tx
    .select({
      item: hubItems,
      actor: users,
      member: communityMembers.id,
      company: companies,
      link: hubItemCompanies,
      managers: sql<
        { id: string; name: string }[]
      >`coalesce((select jsonb_agg(jsonb_build_object('id',org.id,'name',org.name) order by org.name,org.id) from community_members cm join users pm on pm.id=cm.user_id join companies org on org.id=pm.company_id where cm.community_id=${hubItems.communityId} and pm.role='property_manager' and pm.is_active and org.kind='management_company'),'[]'::jsonb)`,
    })
    .from(hubItems)
    .innerJoin(users, and(eq(users.id, a.id), eq(users.isActive, true)))
    .leftJoin(companies, eq(companies.id, users.companyId))
    .leftJoin(
      communityMembers,
      and(eq(communityMembers.userId, users.id), eq(communityMembers.communityId, hubItems.communityId)),
    )
    .leftJoin(hubItemCompanies, and(eq(hubItemCompanies.itemId, hubItems.id), policy.visibleHubLink()))
    .where(eq(hubItems.id, id));
  if (!rows.length) throw missing();
  const { item, actor, member, company, managers } = rows[0];
  const links = rows.flatMap((r) => (r.link ? [r.link] : []));
  const v = policy.hubViewer(actor, item, {
    company: company ?? undefined,
    companies: links,
    access: policy.hubAccess(actor, item.communityId, !!member),
  });
  if (!v) throw missing();
  return { item, v, links, ctx: { managers, management: managers[0]?.name ?? "Property Manager" } };
}
function checkLane(c: Conversation, key: string) {
  const ids = [...c.ctx.managers.map((m) => m.id), ...c.links.map((l) => l.companyId)];
  if (!policy.validHubLane(key, ids)) throw new SyncHubError(404, "Lane not found");
}
const laneFields = (key: string) =>
  key === "everyone" || key === "board"
    ? ({ lane: key, laneCompanyId: null } as const)
    : ({ lane: "company", laneCompanyId: key.slice(8) } as const);
const stepKinds = [
  "sent",
  "routed",
  "rerouted",
  "not_ours",
  "acknowledged",
  "price_sent",
  "approved",
  "declined",
  "revision_asked",
  "crew_done",
  "completed",
  "reopened",
  "cancelled",
  "handled_outside",
  "override_confirmed",
  "override_disputed",
  "override_taken_back",
];
// A text key keeps PostgreSQL microseconds (Date rounds to milliseconds) and breaks ties across tables.
const msgOrder = sql<string>`(to_char(${hubMessages.createdAt},'YYYYMMDDHH24MISSUS') || 'm' || ${hubMessages.id}) collate "C"`;
const stepOrder = sql<string>`(to_char(${hubEvents.at},'YYYYMMDDHH24MISSUS') || 'e' || ${hubEvents.id}) collate "C"`;
const support = "VRTSync Support";
function authorTag(role: string | null, company: string | null) {
  return role === "hoa_admin"
    ? "HOA Admin"
    : role === "hoa_member"
      ? "Board"
      : role === "admin"
        ? support
        : (company ?? "");
}
async function pageMessages(tx: Tx, c: Conversation, key: string, before?: string, single?: string) {
  const { item: i, v } = c,
    { lane, laneCompanyId } = laneFields(key);
  const reply = alias(hubMessages, "reply"),
    sender = alias(users, "sender"),
    deleter = alias(users, "deleter"),
    org = alias(companies, "org");
  const rows = await tx
    .select({
      order: msgOrder,
      m: hubMessages,
      name: users.displayName,
      role: users.role,
      company: companies.name,
      replyId: reply.id,
      replyBody: reply.body,
      replyDeleted: reply.deletedAt,
      replySupport: reply.authorAsSupport,
      replyName: sender.displayName,
      delName: deleter.displayName,
      delRole: deleter.role,
      delOrg: org.name,
      mentions: sql<
        { userId: string; name: string }[]
      >`coalesce((select jsonb_agg(jsonb_build_object('userId',u.id,'name',u.display_name) order by x.n) from jsonb_array_elements_text(${hubMessages.mentions}) with ordinality x(id,n) join users u on u.id=x.id),'[]'::jsonb)`,
    })
    .from(hubMessages)
    .innerJoin(users, eq(users.id, hubMessages.authorUserId))
    .leftJoin(companies, eq(companies.id, users.companyId))
    .leftJoin(
      reply,
      and(
        eq(reply.id, hubMessages.replyToMessageId),
        eq(reply.itemId, i.id),
        eq(reply.lane, lane),
        laneCompanyId ? eq(reply.laneCompanyId, laneCompanyId) : isNull(reply.laneCompanyId),
        sql`${reply.createdAt}<=${hubMessages.createdAt}`,
      ),
    )
    .leftJoin(sender, eq(sender.id, reply.authorUserId))
    .leftJoin(deleter, eq(deleter.id, hubMessages.deletedBy))
    .leftJoin(org, eq(org.id, deleter.companyId))
    .where(
      and(
        eq(hubMessages.itemId, i.id),
        eq(hubMessages.lane, lane),
        laneCompanyId ? eq(hubMessages.laneCompanyId, laneCompanyId) : isNull(hubMessages.laneCompanyId),
        v.removedAt ? sql`${hubMessages.createdAt}<=${v.removedAt}` : undefined,
        before ? sql`${msgOrder}<${before}` : undefined,
        single ? eq(hubMessages.id, single) : undefined,
      ),
    )
    .orderBy(desc(msgOrder))
    .limit(51);
  const files = await tx
    .select({ fileId: hubFiles.id, messageId: hubFiles.messageId })
    .from(hubFiles)
    .where(
      and(
        eq(hubFiles.itemId, i.id),
        eq(hubFiles.kind, "message_photo"),
        inArray(
          hubFiles.messageId,
          rows.map((r) => r.m.id),
        ),
        v.removedAt ? sql`${hubFiles.createdAt}<=${v.removedAt}` : undefined,
      ),
    )
    .orderBy(hubFiles.createdAt, hubFiles.id);
  const now = new Date();
  return rows.map((r) => {
    const m = r.m,
      asSupport = m.authorAsSupport,
      name = asSupport ? support : r.name,
      tag = asSupport ? support : authorTag(r.role, r.company),
      byTag = authorTag(r.delRole, r.delOrg);
    return {
      order: r.order,
      value: {
        kind: "message",
        id: m.id,
        at: m.createdAt,
        author: {
          name,
          tag,
          initials: name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((s) => s[0])
            .join("")
            .toUpperCase(),
          isYou: m.authorUserId === v.userId,
          asSupport,
        },
        body: m.deletedAt ? null : m.body,
        edited: !!m.editedAt,
        crewVisible: m.crewVisible,
        replyTo:
          !m.deletedAt && r.replyId
            ? {
                id: r.replyId,
                authorName: r.replySupport ? support : r.replyName,
                deleted: !!r.replyDeleted,
                ...(!r.replyDeleted
                  ? {
                      excerpt: Array.from(r.replyBody ?? "")
                        .slice(0, 120)
                        .join(""),
                    }
                  : {}),
              }
            : null,
        photos: m.deletedAt ? [] : files.filter((f) => f.messageId === m.id).map(({ fileId }) => ({ fileId })),
        mentions: m.deletedAt ? [] : r.mentions,
        canReply: !m.deletedAt && policy.canWriteLane(v, key),
        canEdit: policy.canEditMessage(v, m, i, now),
        canDelete: policy.canDeleteMessage(v, m, i, now),
        deleted: m.deletedAt ? { by: `${r.delName}${byTag ? " (" + byTag + ")" : ""}`, at: m.deletedAt } : null,
        ...(m.deletedAt && policy.hubSupport(v) ? { original: { body: m.body, reason: m.deleteReason } } : {}),
      },
    };
  });
}
async function pageSteps(tx: Tx, c: Conversation, before?: string) {
  const from = alias(companies, "previous"),
    to = alias(companies, "destination"),
    auth = alias(users, "authorized");
  const rows = await tx
    .select({
      order: stepOrder,
      e: hubEvents,
      name: users.displayName,
      role: users.role,
      company: companies.name,
      from: from.name,
      to: to.name,
      authorized: auth.displayName,
      authId: auth.id,
      authRole: auth.role,
    })
    .from(hubEvents)
    .leftJoin(users, eq(users.id, hubEvents.actorUserId))
    .leftJoin(companies, eq(companies.id, users.companyId))
    .leftJoin(from, sql`${from.id}=${hubEvents.data}->>'fromCompanyId'`)
    .leftJoin(to, sql`${to.id}=${hubEvents.data}->>'toCompanyId'`)
    .leftJoin(
      hubOverrides,
      sql`${hubOverrides.id}=${hubEvents.data}->>'overrideId' and ${hubOverrides.itemId}=${hubEvents.itemId}`,
    )
    .leftJoin(auth, eq(auth.id, hubOverrides.authorizedByUserId))
    .where(
      and(
        eq(hubEvents.itemId, c.item.id),
        inArray(hubEvents.kind, stepKinds),
        before ? sql`${stepOrder}<${before}` : undefined,
      ),
    )
    .orderBy(desc(stepOrder))
    .limit(51);
  const mentioned = new Set<string>();
  return rows.reverse().map((r) => {
    const e = r.e,
      category = c.item.category;
    const names: Names = {
      management: c.ctx.management,
      contractor: r.company ?? "Contractor",
      category: CATEGORY_LABELS[category],
      mentioned,
      authorized: new Map([[String(e.data.overrideId), r.authId ?? ""]]),
      company: (id) => (id === e.data.fromCompanyId ? r.from : r.to) ?? "Contractor",
      person: (id) =>
        id && id === r.authId
          ? policy.hubPerson(r.authRole ?? "", r.authorized ?? "Unknown user", "")
          : policy.hubPerson(r.role ?? "", r.name ?? "Unknown user", r.company ?? "Contractor"),
    };
    return { order: r.order, value: { kind: "step", at: e.at, text: eventText(e, c.v, names).text } };
  });
}
export async function lanePeople(a: Actor, id: string, key: string) {
  return db.transaction(async (tx) => {
    const c = await conversationScope(tx, a, id);
    if (!policy.seesLane(c.v, key)) throw denied();
    checkLane(c, key);
    const { lane, laneCompanyId } = laneFields(key);
    const writers = tx.select({ id: hubMessages.authorUserId }).from(hubMessages).where(and(
      eq(hubMessages.itemId, id), eq(hubMessages.lane, lane),
      laneCompanyId ? eq(hubMessages.laneCompanyId, laneCompanyId) : isNull(hubMessages.laneCompanyId),
      eq(hubMessages.authorAsSupport, true),
    ));
    const rows = await tx.select({ u: users, company: companies, member: communityMembers.id })
      .from(users).leftJoin(companies, eq(companies.id, users.companyId))
      .leftJoin(communityMembers, and(eq(communityMembers.userId, users.id), eq(communityMembers.communityId, c.item.communityId)))
      .where(and(eq(users.isActive, true), or(
        and(eq(users.role, "admin"), inArray(users.id, writers)),
        and(inArray(users.role, ["property_manager", "contractor_manager"]), isNotNull(communityMembers.id)),
        and(inArray(users.role, lane === "board" ? ["hoa_admin", "hoa_member"] : ["hoa_admin"]), eq(users.hoaCommunityId, c.item.communityId)),
      ))).orderBy(users.displayName, users.id);
    return rows.flatMap(({ u, company, member }) => {
      const v = policy.hubViewer(u, c.item, {
        access: policy.hubAccess(u, c.item.communityId, !!member), company: company ?? undefined, companies: c.links,
      });
      if (!v || v.former || !policy.seesLane(v, key) || (v.kind === "am" && v.companyId !== c.item.contractorCompanyId)) return [];
      return [{ userId: u.id, name: u.displayName, tag: authorTag(u.role, company?.name ?? null) }];
    });
  }, readonlySnapshot);
}
export async function conversation(a: Actor, id: string, query: unknown) {
  const { lane, before } = z
    .object({
      lane: z.string(),
      before: z
        .string()
        .regex(/^\d{20}[em].{1,256}$/)
        .optional(),
    })
    .parse(query);
  return db.transaction(async (tx) => {
    const c = await conversationScope(tx, a, id);
    checkLane(c, lane);
    if (!policy.seesLane(c.v, lane)) throw denied();
    const messages = await pageMessages(tx, c, lane, before),
      steps = lane === "everyone" ? await pageSteps(tx, c, before) : [];
    const all = [...messages, ...steps].sort((a, b) => (a.order < b.order ? -1 : 1)),
      page = all.slice(-50);
    return { messages: page.map((p) => p.value), nextCursor: all.length > 50 ? page[0].order : null };
  }, readonlySnapshot);
}
const postBody = z
  .object({
    lane: z.string(),
    body: z.string().trim().max(4000).default(""),
    replyToMessageId: z.string().min(1).nullish(),
    mentions: z.array(z.string()).default([]),
    crewVisible: z.boolean().default(false),
    photos: z
      .array(z.object({ uploadURL: z.string().min(1), idempotencyKey: z.string().min(1).max(64) }))
      .max(10)
      .default([]),
    clientKey: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine((k) => !k.startsWith("action:")),
  })
  .refine((x) => x.body || x.photos.length);
function guardCrew(body: string) {
  if (containsPrice(body))
    throw new SyncHubError(400, "Leave prices out of anything the crew can see.", {
      code: "PRICE_IN_CREW_MESSAGE",
    });
}
async function mentionsFor(tx: Tx, c: Conversation, lane: string, ids: string[]) {
  if (!ids.length) return [];
  const candidates = await tx
    .select({ u: users, company: companies, member: communityMembers.id })
    .from(users)
    .leftJoin(companies, eq(companies.id, users.companyId))
    .leftJoin(
      communityMembers,
      and(eq(communityMembers.userId, users.id), eq(communityMembers.communityId, c.item.communityId)),
    )
    .where(and(inArray(users.id, ids), eq(users.isActive, true)));
  const allowed = new Set<string>();
  for (const { u, company, member } of candidates) {
    const v = policy.hubViewer(u, c.item, {
      access: policy.hubAccess(u, c.item.communityId, !!member),
      company: company ?? undefined,
      companies: c.links,
    });
    if (v && !v.former && policy.seesLane(v, lane)) allowed.add(u.id);
  }
  return [...new Set(ids)].filter((id) => allowed.has(id));
}
async function oneMessage(tx: Tx, c: Conversation, m: HubMessage) {
  const [row] = await pageMessages(tx, c, policy.messageLane(m), undefined, m.id);
  if (!row) throw missing();
  return row.value;
}
export async function postMessage(a: Actor, id: string, input: unknown) {
  const d = postBody.parse(input);
  const saved = await db.transaction(async (tx) => {
    const { actor, item, crewFeatures } = await locked(tx, a, id);
    const c = await conversationScope(tx, actor, id);
    checkLane(c, d.lane);
    const reason = policy.laneWriteReason(c.v, d.lane);
    if (reason) throw new SyncHubError(403, reason);
    const [old] = await tx
      .select()
      .from(hubMessages)
      .where(
        and(
          eq(hubMessages.itemId, id),
          eq(hubMessages.authorUserId, a.id),
          eq(hubMessages.clientKey, d.clientKey),
        ),
      );
    if (old) {
      if (policy.messageLane(old) !== d.lane) throw invalid("Use a different message key for this lane.");
      return { view: await oneMessage(tx, c, old), created: null };
    }
    if (d.crewVisible) {
      if (!policy.canTagCrew(c.v, d.lane, crewFeatures))
        throw new SyncHubError(403, "Crew tagging is for your company's lane.");
      guardCrew(d.body);
    }
    if (d.replyToMessageId) {
      const [reply] = await tx
        .select()
        .from(hubMessages)
        .where(and(eq(hubMessages.id, d.replyToMessageId), eq(hubMessages.itemId, id)));
      if (!reply || policy.messageLane(reply) !== d.lane || reply.deletedAt)
        throw invalid("Reply to a message in this lane.");
    }
    const mentions = await mentionsFor(tx, c, d.lane, d.mentions);
    const [message] = await tx
      .insert(hubMessages)
      .values({
        itemId: id,
        ...laneFields(d.lane),
        body: d.body,
        authorUserId: actor.id,
        authorAsSupport: policy.hubSupport(c.v),
        crewVisible: d.crewVisible,
        replyToMessageId: d.replyToMessageId,
        mentions,
        clientKey: d.clientKey,
        createdAt: sql`clock_timestamp()`,
      })
      .returning();
    for (const upload of d.photos)
      await attachHubFile(tx, item, "message_photo", upload, actor, { messageId: message.id });
    return { view: await oneMessage(tx, c, message), created: { message, item } };
  });
  if (saved.created)
    try {
      await alerts.onMessage(saved.created.message, saved.created.item);
    } catch (err) {
      console.error("SyncHub post-commit message alert failed", err);
    }
  return { status: saved.created ? 201 : 200, message: saved.view };
}
export function updateMessage(a: Actor, id: string, input: unknown, remove: boolean) {
  return db.transaction(async (tx) => {
    const [ref] = await tx.select({ item: hubMessages.itemId }).from(hubMessages).where(eq(hubMessages.id, id));
    if (!ref) throw missing();
    const { actor, item } = await locked(tx, a, ref.item);
    const [m] = await tx
      .select()
      .from(hubMessages)
      .where(and(eq(hubMessages.id, id), eq(hubMessages.itemId, item.id)))
      .for("update");
    if (!m) throw missing();
    const c = await conversationScope(tx, actor, item.id),
      key = policy.messageLane(m),
      now = new Date();
    checkLane(c, key);
    if (!policy.seesLane(c.v, key) || !policy.withinCutoff(c.v, m.createdAt)) throw denied();
    if (flow.isFinished(item))
      throw new SyncHubError(403, "This item is completed, so messages can't be changed.");
    if (remove) {
      if (m.deletedAt) throw new SyncHubError(409, "Already deleted.");
      if (!policy.canDeleteMessage(c.v, m, item, now))
        throw new SyncHubError(403, "You can't delete this message.");
      const { reason } = z.object({ reason: z.string().trim().max(300).optional() }).parse(input ?? {});
      await tx
        .update(hubMessages)
        .set({ deletedAt: now, deletedBy: a.id, deleteReason: reason })
        .where(eq(hubMessages.id, id));
      await record(tx, { item, events: [] }, actor, "message_deleted", { laneKey: key });
    } else {
      if (!policy.canEditMessage(c.v, m, item, now))
        throw new SyncHubError(403, "Messages can be edited for 10 minutes after sending.");
      const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(input);
      if (m.crewVisible) guardCrew(body);
      await tx.update(hubMessages).set({ body, editedAt: now }).where(eq(hubMessages.id, id));
    }
    return oneMessage(tx, c, m);
  });
}
export function downloadInfo(a: Actor, id: string) {
  return db.transaction(async (tx) => {
    const [ref] = await tx.select({ id: hubFiles.itemId }).from(hubFiles).where(eq(hubFiles.id, id));
    if (!ref) throw new SyncHubError(404, "File not found");
    const { item, v, actor } = await locked(tx, a, ref.id);
    const [row] = await tx
      .select({ file: hubFiles, message: hubMessages })
      .from(hubFiles)
      .leftJoin(hubMessages, eq(hubMessages.id, hubFiles.messageId))
      .where(eq(hubFiles.id, id));
    if (!row) throw new SyncHubError(404, "File not found");

    if (row.message) {
      const c = await conversationScope(tx, actor, item.id);
      checkLane(c, policy.messageLane(row.message));
    }
    if (!policy.canReadFile(v, row.file, item, row.message)) throw denied();
    return row.file;
  });
}

// Settings that SyncHub's rules depend on.
const openForCompany = (companyId: string) =>
  and(
    eq(hubItems.contractorCompanyId, companyId),
    notInArray(hubItems.status, ["completed", "cancelled", "declined", "handled_outside"]),
  );
export function updateCompanyCrewFeatures(
  a: Actor,
  companyId: string,
  updates: { name?: string; isActive?: boolean; crewFeatures: boolean },
) {
  return db.transaction(async (tx) => {
    // Items before the company, the order item actions lock in, so a crew can't be assigned mid-change.
    if (!updates.crewFeatures)
      await tx
        .select({ id: hubItems.id })
        .from(hubItems)
        .where(openForCompany(companyId))
        .orderBy(hubItems.id)
        .for("update");
    const [before] = await tx.select({ enabled: companies.crewFeatures }).from(companies)
      .where(eq(companies.id, companyId)).for("update");
    const company = await updateCompany(companyId, updates, tx);
    if (company && before && before.enabled !== updates.crewFeatures) {
      await alerts.onCrewFeaturesChanged(tx, company, updates.crewFeatures);
    }
    if (updates.crewFeatures) return company;
    const cleared = await tx
      .update(hubItems)
      .set({ crewUserId: null, version: sql`${hubItems.version}+1`, updatedAt: new Date() })
      .where(and(openForCompany(companyId), isNotNull(hubItems.crewUserId)))
      .returning({ id: hubItems.id });
    if (cleared.length)
      await tx.insert(hubEvents).values(
        cleared.map(({ id }) => ({
          itemId: id,
          actorUserId: a.id,
          kind: "crew_assigned",
          data: { crewUserId: null, reason: "crew_features_off" },
          at: sql`clock_timestamp()`,
        })),
      );
    return company;
  });
}
export function requestCrewFeatures(a: Actor) {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, a.id)).for("share");
    // The company lock makes two people asking at once one request.
    const [company] = user?.companyId
      ? await tx.select().from(companies).where(eq(companies.id, user.companyId)).for("update")
      : [];
    if (!user || !policy.canRequestCrewFeatures(user, company))
      throw new SyncHubError(403, "Only a contractor's Account Manager can request crew features.");
    if (company.crewFeatures) throw new SyncHubError(409, "Crew features are already on.");
    if (company.crewFeaturesRequestedAt)
      return { crewFeatures: false, requestedAt: company.crewFeaturesRequestedAt };
    const [first] = await tx
      .select({ id: communityMembers.communityId })
      .from(communityMembers)
      .where(eq(communityMembers.userId, user.id))
      .orderBy(communityMembers.joinedAt, communityMembers.id)
      .limit(1);
    if (!first) throw new SyncHubError(403, "You need to be on a property first.");
    const requestedAt = new Date();
    await tx
      .update(companies)
      .set({ crewFeaturesRequestedAt: requestedAt, crewFeaturesRequestedBy: user.id })
      .where(eq(companies.id, company.id));
    await alerts.onCrewFeaturesRequested(tx, first.id, { person: user.displayName, company: company.name });
    return { crewFeatures: false, requestedAt };
  });
}
export function setApprovalLimit(a: Actor, communityId: string, input: unknown) {
  return db.transaction(async (tx) => {
    const { user, member } = await person(tx, a.id, communityId);
    if (!user || !policy.canSetApprovalLimit(user, member)) throw denied();
    const { cents, reason } = z.object({ cents: z.int().min(0).max(10_000_000),
      reason: z.string().trim().max(500).optional() }).parse(input);
    const [community] = await tx.select().from(communities).where(eq(communities.id, communityId)).for("update");
    if (!community) throw new SyncHubError(404, "Community not found");
    if (cents > community.approvalLimitCents && (reason?.length ?? 0) < 10)
      throw new SyncHubError(400, "Say why the limit is going up.", { code: "LIMIT_REASON" });
    if (community.approvalLimitCents !== cents) {
      await tx.update(communities).set({ approvalLimitCents: cents }).where(eq(communities.id, communityId));
      await alerts.onLimitChanged(tx, { ...community, approvalLimitCents: cents }, policy.isStaff(user), community.approvalLimitCents, reason);
    }
    return { approvalLimitCents: cents };
  });
}
