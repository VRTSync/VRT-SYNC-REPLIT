import { groupOf, LAYER_GROUP_KEYS, LAYER_GROUPS, WORK_CATEGORIES, type LayerGroupKey, type WorkCategory } from "@workspace/layer-colors";
import type { Express, Request, Response } from "express";
import { and, eq, inArray, sql, desc, isNull } from "drizzle-orm";
import { assets, assetTypes, mapLayers, notifications, type Community, type HubItem } from "@workspace/db";
import { db } from "../db";
import { requireAuth } from "../auth";
import * as storage from "../storage";
import * as policy from "../policy";
import * as hub from "../synchub/storage";
import { containsPrice } from "../synchub/priceGuard";
import {
  emptyScheduleCounts,
  loadDashboardScheduleData,
  scheduleCounts,
  type DashboardScheduleWindow,
  type ScheduleCounts,
} from "../scheduleStorage";
import { dayNumber, todayInDenver } from "../scheduleDates";
import { getCachedAdminDashboard } from "./adminOverview";
import { route } from "./handler";

type Tone = "safety" | "overdue" | "open" | "wait" | "done" | "count" | "count2" | "neutral";
type LayerGroup = LayerGroupKey;

type StripItem = {
  key: string;
  value: string;
  label: string;
  tone: Tone;
  href: string | null;
};

type NeedItem = {
  kind: "work_order" | "schedule" | "invoice" | "system";
  itemId: string | null;
  number: number | null;
  category: HubItem["category"] | null;
  safety: boolean;
  propertyName: string | null;
  key: string;
  communityId: string | null;
  tone: Tone;
  icon: "alert" | "cal" | "dollar" | "user" | "map" | "wrench";
  title: string;
  detail: string;
  action: { label: string; href: string };
};

type ComingItem = {
  propertyName: string | null;
  communityId: string | null;
  when: string;
  whenSub: string | null;
  tone: Tone;
  text: string;
  source: "Schedule" | "Work order" | "System";
  href: string | null;
};

type AssetSummary = {
  assetCount: number;
  views: Record<LayerGroup, number>;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return ymd;
  return `${MONTHS[monthIdx]} ${day}`;
}

function formatWindowRange(startDate: string, endDate: string): string {
  return `${formatShortDate(startDate)} – ${formatShortDate(endDate)}`;
}

function formatDollars(amount: number): string {
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function emptyViews(): Record<LayerGroup, number> {
  return Object.fromEntries(LAYER_GROUP_KEYS.map((k) => [k, 0])) as Record<LayerGroup, number>;
}

function isSnowSeason(today: string): boolean {
  const parts = today.split("-");
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return (month === 10 && day >= 15) || month === 11 || month === 12 || month <= 4 || (month === 5 && day <= 1);
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

async function getVisibleCommunities(actor: policy.Actor): Promise<Community[]> {
  const plan = policy.communityListPlan(actor);
  if (plan.kind === "none") return [];
  if (plan.kind === "all") {
    const all = await storage.getCommunities();
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }
  if (plan.kind === "hoa") {
    const community = await storage.getCommunityById(plan.communityId);
    return community ? [community] : [];
  }
  const memberships = await storage.getUserCommunities(actor.id);
  return memberships
    .map((m) => m.community)
    .filter((c) => !c.organizationId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function getAssetSummariesByCommunity(communityIds: string[]): Promise<Map<string, AssetSummary>> {
  const map = new Map<string, AssetSummary>();
  for (const id of communityIds) {
    map.set(id, { assetCount: 0, views: emptyViews() });
  }
  if (communityIds.length === 0) return map;

  const rows = await db
    .select({
      communityId: assets.communityId,
      layerKey: assetTypes.layerKey,
      subLayerKey: assetTypes.subLayerKey,
      count: sql<number>`count(*)::int`,
    })
    .from(assets)
    .leftJoin(assetTypes, eq(assets.assetType, assetTypes.key))
    .where(and(inArray(assets.communityId, communityIds), eq(assets.isArchived, false)))
    .groupBy(assets.communityId, assetTypes.layerKey, assetTypes.subLayerKey);

  for (const row of rows) {
    const entry = map.get(row.communityId);
    if (!entry) continue;
    entry.assetCount += row.count;
    if (row.layerKey && (LAYER_GROUP_KEYS as readonly string[]).includes(row.layerKey)) {
      entry.views[groupOf(row.layerKey, row.subLayerKey ?? undefined).key] += row.count;
    }
  }
  return map;
}

type Bounds = [[number, number], [number, number]];
const layerCache = new Map<string, { communityId: string; bounds: Bounds | null; expires: number }>();

// GeoJSON positions are longitude first, dashboard bounds are latitude first.
function extendBounds(bounds: Bounds | null, lat: number, lng: number): Bounds {
  if (!bounds) return [[lat, lng], [lat, lng]];
  const [min, max] = bounds;
  min[0] = Math.min(min[0], lat);
  min[1] = Math.min(min[1], lng);
  max[0] = Math.max(max[0], lat);
  max[1] = Math.max(max[1], lng);
  return bounds;
}

function layerBounds(data: string | null): Bounds | null {
  if (!data) return null;
  let bounds: Bounds | null = null;
  const visit = (position: unknown): void => {
    if (!Array.isArray(position)) return;
    const [lng, lat] = position;
    if (typeof lng !== "number" || typeof lat !== "number") return position.forEach(visit);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) bounds = extendBounds(bounds, lat, lng);
  };
  try {
    const geo = JSON.parse(data);
    for (const feature of geo.features ?? (geo.type === "Feature" ? [geo] : [])) visit(feature.geometry?.coordinates);
  } catch { /* Ignore malformed layers as in getCommunityBounds. */ }
  return bounds;
}

// The shared bounds cache issues one read per miss. Batch counts and bounds in
// one snapshot instead, transferring GeoJSON only for new or changed layers.
export async function propertyLayers(ids: string[], database: Pick<typeof db, "select"> = db) {
  const result = new Map<string, { count: number; bounds: Bounds | null }>();
  if (!ids.length) return result;
  const now = Date.now();
  const scope = new Set(ids);
  const cached = new Map<string, Bounds | null>();
  for (const [key, value] of layerCache) {
    if (value.expires <= now) layerCache.delete(key);
    else if (scope.has(value.communityId)) cached.set(key, value.bounds);
  }
  const key = sql<string>`(${mapLayers.id} || ':' || ${mapLayers.version})`;
  const rows = await database.select({ id: mapLayers.communityId, key,
    data: sql<string | null>`case when ${key} = any(${sql.param([...cached.keys()])}::text[]) then null else ${mapLayers.geojsonData} end`,
  }).from(mapLayers).where(inArray(mapLayers.communityId, ids));
  for (const { id, key, data } of rows) {
    if (!result.has(id)) result.set(id, { count: 0, bounds: null });
    const entry = result.get(id)!;
    entry.count++;
    let bounds = cached.get(key);
    if (bounds === undefined) {
      bounds = layerBounds(data);
      layerCache.set(key, { bounds, communityId: id, expires: now + 600_000 });
    }
    if (bounds) for (const [lat, lng] of bounds) entry.bounds = extendBounds(entry.bounds, lat, lng);
  }
  return result;
}

function buildPropertyLayerStrip(
  counts: ScheduleCounts,
  wording: policy.ScheduleLateWording,
  today: string,
  hasSnowService: boolean,
  hasSnowRate: boolean,
): Record<LayerGroup, StripItem[]> {
  const buildCategoryStrip = (categories: WorkCategory[]): StripItem[] => {
    const cat = { overdue: 0, pastWindow: 0, open: 0, doneThisYear: 0, countedTotal: 0 };
    for (const c of categories)
      for (const k of Object.keys(cat) as (keyof typeof cat)[]) cat[k] += counts.byCategory[c][k];
    const lateItem: StripItem = wording === "pastWindow"
      ? { key: "pastWindow", value: String(cat.pastWindow), label: "Past its window", tone: "wait", href: "/schedule" }
      : { key: "overdue", value: String(cat.overdue), label: "Overdue", tone: "overdue", href: "/schedule" };
    return [
      lateItem,
      { key: "open", value: String(cat.open), label: "Open now", tone: "open", href: "/schedule" },
      {
        key: "doneThisYear",
        value: `${cat.doneThisYear} of ${cat.countedTotal}`,
        label: "Done this contract year",
        tone: "done",
        href: "/schedule",
      },
    ];
  };

  const snowActive = isSnowSeason(today) && hasSnowService;
  const snowStrip: StripItem[] = [
    {
      key: "snowStatus",
      value: snowActive ? "Active" : "Standby",
      label: "Snow season",
      tone: snowActive ? "open" : "neutral",
      href: "/schedule",
    },
  ];
  if (hasSnowRate) {
    snowStrip.push(
      { key: "snowVisits", value: "As needed", label: "Service type", tone: "neutral", href: "/schedule" },
      { key: "snowBilling", value: "Billed hourly", label: "Rate schedule", tone: "count", href: "/schedule?view=sheet" },
    );
  }

  return Object.fromEntries(
    LAYER_GROUPS.map((g) => [
      g.key,
      g.key === "snow"
        ? snowStrip
        : buildCategoryStrip(
            // Community is everything without a button of its own, the same as on the map.
            g.key === "community"
              ? WORK_CATEGORIES.filter((c) => !["irrigation", "tree", "snow"].includes(c))
              : [g.category],
          ),
    ]),
  ) as Record<LayerGroup, StripItem[]>;
}

function groupByCommunity(items: DashboardScheduleWindow[]): Map<string, DashboardScheduleWindow[]> {
  const grouped = new Map<string, DashboardScheduleWindow[]>();
  for (const item of items) {
    let list = grouped.get(item.communityId);
    if (!list) {
      list = [];
      grouped.set(item.communityId, list);
    }
    list.push(item);
  }
  return grouped;
}

function summarizeWindowsDetail(items: DashboardScheduleWindow[]): string {
  const shown = items.slice(0, 2).map((w) => `${w.serviceName} (${formatWindowRange(w.startDate, w.endDate)})`);
  const extra = items.length - shown.length;
  return extra > 0 ? `${shown.join(", ")} +${extra} more` : shown.join(", ");
}

const nonWork = { itemId: null, number: null, category: null, safety: false, propertyName: null };
const systemNeed = { ...nonWork, kind: "system" as const };
type Work = Awaited<ReturnType<typeof hub.dashboardWork>>;
async function loadWork(actor: policy.Actor, ids: string[]) {
  try {
    return await hub.dashboardWork(actor, ids);
  } catch (error) {
    console.error("Dashboard work unavailable", error);
    return null;
  }
}

const activityKinds = {
  sent: "new", routed: "new", rerouted: "new", crew_assigned: "new", instructions: "new",
  acknowledged: "acknowledged", price_sent: "price", screened: "price", alerted: "price", revision_asked: "price",
  approved: "approved", declined: "declined", crew_done: "done", completed: "done", reopened: "reopened",
  message: "message", mention: "message", not_ours: "moved", handled_outside: "moved", cancelled: "moved",
} as const;
export function activityKind(type: string) {
  const key = type.replace(/^synchub\./, "");
  return Object.hasOwn(activityKinds, key) ? activityKinds[key as keyof typeof activityKinds] : "other";
}

async function recentActivity(actor: policy.Actor, names: Map<string, string>, single: boolean, available: boolean) {
  const ids = [...names.keys()];
  const rows = ids.length ? await db.select().from(notifications).where(and(
    eq(notifications.recipientUserId, actor.id), inArray(notifications.communityId, ids), isNull(notifications.relatedTaskId),
  )).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(60) : [];
  const crew = policy.appDashboardPersona(actor) === "crew";
  const items = await hub.activityWork(actor, ids, available ? rows.flatMap(n => n.hubItemId ? [n.hubItemId] : []) : []);
  const visible = rows.flatMap(n => {
    const item = n.hubItemId ? items.get(n.hubItemId) : null;
    if (n.hubItemId && item?.communityId !== n.communityId) return [];
    const title = item ? hub.dashboardTitle(item, crew) : crew && containsPrice(n.title) ? "Notification" : n.title;
    return [{ communityId: n.communityId, entry: {
      id: n.id, at: n.createdAt.toISOString(), unread: !n.readAt, kind: activityKind(n.type), title,
      text: crew && containsPrice(n.body) ? "" : n.body, number: item?.number ?? null, category: item?.category ?? null,
      href: item ? `/synchub/items/${item.id}` : null,
    } }];
  });
  const groups = new Map<string, { communityId: string; name: string; unread: number; items: (typeof visible)[number]["entry"][] }>();
  for (const { communityId, entry } of visible) {
    let group = groups.get(communityId);
    if (!group) {
      if (groups.size >= 6) continue;
      group = { communityId, name: names.get(communityId)!, unread: 0, items: [] };
      groups.set(communityId, group);
    }
    if (group.items.length >= (single ? 10 : 3)) continue;
    group.items.push(entry);
    if (entry.unread) group.unread++;
  }
  return { activityGroups: [...groups.values()] };
}

async function invoiceNeeds(actor: policy.Actor, names: Map<string, string>, id?: string): Promise<NeedItem[]> {
  if (!policy.seesDraftInvoiceNeed(actor)) return [];
  const totals = new Map<string, { count: number; cost: number }>();
  for (const invoice of await storage.getManagerInvoices(actor.id, id)) {
    if (invoice.status !== "draft" || !names.has(invoice.communityId)) continue;
    const total = totals.get(invoice.communityId) ?? { count: 0, cost: 0 };
    total.count++;
    total.cost += Number(invoice.cost);
    totals.set(invoice.communityId, total);
  }
  return [...totals].map(([communityId, { count, cost }]) => ({
    ...nonWork, kind: "invoice", communityId, propertyName: names.get(communityId)!,
    key: totals.size === 1 ? "draft-invoices" : `draft-invoices-${communityId}`, tone: "wait", icon: "dollar",
    title: count === 1 ? "Draft invoice to send" : `${count} draft invoices to send`, detail: formatDollars(cost),
    action: { label: "Open invoices", href: "/invoices" },
  }));
}

function workNeeds(work: Work | null, names: Map<string, string>, today: string, wording: policy.ScheduleLateWording): NeedItem[] {
  if (!work) return [];
  const rows = [...work.needed];
  if (work.crew) rows.sort(({ item: a }, { item: b }) => Number(b.safety) - Number(a.safety)
    || (a.plannedDate ?? "9999").localeCompare(b.plannedDate ?? "9999"));
  return rows.map(({ item, communityId, reason }) => {
    const { id, number, category, safety, plannedDate } = item;
    const days = dayNumber(today) - dayNumber(todayInDenver(item.updatedAt));
    let detail = days <= 0 ? "waiting since today" : `waiting ${pluralize(days, "day", "days")}`;
    const late = work.crew ? 0 : hub.daysLate(item);
    if (late) detail = `${pluralize(late, "day", "days")} late, planned for ${formatShortDate(plannedDate!)}`;
    else if (work.crew) detail = !plannedDate ? "No date set" : plannedDate === today ? "Planned for today"
      : `${plannedDate < today ? "Was planned" : "Planned"} for ${formatShortDate(plannedDate)}`;
    return {
      key: `work-${id}`, kind: "work_order", itemId: id, category, number, safety, communityId, propertyName: names.get(communityId)!,
      tone: late && !safety ? "overdue" : !safety ? "wait" : wording === "pastWindow" ? "safety" : "overdue", icon: safety ? "alert" : "wrench",
      title: hub.dashboardTitle(item, !!work.crew), detail: `#${number} · ${detail}`,
      action: { label: reason, href: `/synchub/items/${id}` },
    };
  });
}

function groupedNeeds(rows: NeedItem[], single: boolean) {
  const groups = new Map<string, NeedItem[]>();
  for (const row of rows) {
    if (!row.communityId) continue;
    if (!groups.has(row.communityId)) groups.set(row.communityId, []);
    groups.get(row.communityId)!.push(row);
  }
  const limit = single ? 5 : 3;
  const needsGroups = [...groups].map(([communityId, items]) => {
    const labels = new Map<string, number>();
    let safety = 0, late = 0, work = 0;
    for (const item of items) {
      if (item.safety) safety++;
      if (item.kind === "work_order") work++;
      if (item.kind === "schedule") late++;
      const label = item.kind === "schedule" ? "Overdue services" : item.kind === "invoice" ? "Send invoice" : item.action.label;
      labels.set(label, (labels.get(label) ?? 0) + 1);
    }
    return { communityId, name: items[0].propertyName!, total: items.length, safety, late,
      summary: [...labels].map(([label, count]) => ({ label, count })), moreWorkOrders: Math.max(0, work - limit) };
  }).sort((a, b) => Number(!!b.safety) - Number(!!a.safety) || b.late - a.late || b.total - a.total || a.name.localeCompare(b.name));
  const needs = needsGroups.flatMap(g => groups.get(g.communityId)!.filter((n, i) => n.kind !== "work_order" || i < limit));
  return { needs, needsGroups, needsTotal: rows.length };
}

export function registerAppDashboardRoutes(app: Express): void {
  app.get("/api/app/dashboard/properties", requireAuth, route(async (req: Request, res: Response) => {
    try {
      const actor = policy.actorFrom(req);
      if (!policy.canUseAppDashboard(actor)) {
        return void res.status(403).json({ error: "The dashboard is not available for this account." });
      }

      const today = todayInDenver();
      const visibleCommunities = await getVisibleCommunities(actor);
      const communityIds = visibleCommunities.map((c) => c.id);

      const [layers, assetMap, work, scheduleMap] = await Promise.all([
        propertyLayers(communityIds),
        getAssetSummariesByCommunity(communityIds),
        loadWork(actor, communityIds),
        scheduleCounts(communityIds, actor, today),
      ]);

      const properties = visibleCommunities.map((c) => {
        const layer = layers.get(c.id);
        const bounds = layer?.bounds ?? null;
        const assetSummary = assetMap.get(c.id) ?? {
          assetCount: 0,
          views: { community: 0, irrigation: 0, trees: 0, snow: 0 },
        };
        return {
          id: c.id,
          name: c.name,
          city: c.city,
          work: work ? work.byCommunity[c.id] ?? hub.emptyWork() : null,
          center: bounds ? [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2] : null,
          bounds,
          assetCount: assetSummary.assetCount,
          layerCount: layer?.count ?? 0,
          views: assetSummary.views,
          schedule: scheduleMap[c.id] ?? emptyScheduleCounts(),
        };
      });

      res.json({ today, properties });
    } catch (error) {
      console.error("App dashboard properties error:", error);
      res.status(500).json({ error: "Failed to fetch dashboard properties" });
    }
  }));

  app.get("/api/app/dashboard", requireAuth, route(async (req: Request, res: Response) => {
    try {
      const actor = policy.actorFrom(req);
      if (!policy.canUseAppDashboard(actor)) {
        return void res.status(403).json({ error: "The dashboard is not available for this account." });
      }

      const requestedCommunityId =
        typeof req.query.communityId === "string" && req.query.communityId.trim()
          ? req.query.communityId.trim()
          : undefined;

      const scopeDecision = await policy.appDashboardScope(actor, requestedCommunityId);
      if (scopeDecision.kind === "denied") {
        return void res.status(403).json({ error: "Access denied" });
      }

      const today = todayInDenver();
      const persona = policy.appDashboardPersona(actor);
      const wording = policy.scheduleLateWording(actor);

      const [visibleCommunities, companyRecord] = await Promise.all([
        getVisibleCommunities(actor),
        policy.showsPersonCompany(actor) && actor.companyId
          ? storage.getCompanyById(actor.companyId)
          : Promise.resolve(undefined),
      ]);

      let scope: { kind: "all" } | { kind: "property"; communityId: string; name: string };
      let targetCommunities: Community[];

      if (scopeDecision.kind === "property") {
        const found = visibleCommunities.find((c) => c.id === scopeDecision.communityId);
        if (!found) {
          return void res.status(404).json({ error: "Community not found" });
        }
        scope = { kind: "property", communityId: found.id, name: found.name };
        targetCommunities = [found];
      } else {
        scope = { kind: "all" };
        targetCommunities = visibleCommunities;
      }

      const targetIds = targetCommunities.map((c) => c.id);
      const communityNameById = new Map(targetCommunities.map((c) => [c.id, c.name]));

      const person = {
        name: req.currentUser!.displayName,
        role: actor.role,
        company: policy.showsPersonCompany(actor) ? (companyRecord?.name ?? null) : null,
        assignedCount: policy.showsAssignedPropertyCount(actor) ? visibleCommunities.length : null,
      };

      const single = scope.kind === "property";
      const staffOverview = persona === "staff" && !single;
      const work = staffOverview ? undefined : await loadWork(actor, targetIds);
      const common = {
        today, scope, person, layerPreference: null, workUnavailable: work === null,
        crewFeaturesOff: work?.crewFeaturesOff ?? false,
        ...await recentActivity(actor, communityNameById, single, work !== null),
      };
      if (persona === "crew") {
        const crew = work?.crew;
        const strip: StripItem[] = [
          { key: "open", value: String(crew?.items.length ?? 0), label: "Open for your crew", tone: "open", href: "/synchub" },
          { key: "plannedThisWeek", value: String(crew?.plannedThisWeek ?? 0), label: "Planned this week", tone: "count", href: "/synchub" },
          { key: "doneThisWeek", value: String(crew?.doneThisWeek ?? 0), label: "Done this week", tone: "done", href: "/synchub" },
        ];
        const comingUp: ComingItem[] = (crew?.items ?? []).filter(i => i.plannedDate && i.plannedDate > today)
          .sort((a, b) => a.plannedDate!.localeCompare(b.plannedDate!) || a.number - b.number).slice(0, 6)
          .map(i => ({ communityId: i.communityId, propertyName: communityNameById.get(i.communityId)!,
            when: formatShortDate(i.plannedDate!), whenSub: null, tone: "neutral", text: hub.dashboardTitle(i, true),
            source: "Work order", href: `/synchub/items/${i.id}` }));
        return void res.json({ ...common, strip, comingUp, ...groupedNeeds(workNeeds(work ?? null, communityNameById, today, wording), single) });
      }

      // ── Staff Overview (scope.kind === "all") ───────────────────────────
      if (staffOverview) {
        const [adminDash, assetMap, scheduleData] = await Promise.all([
          getCachedAdminDashboard(),
          getAssetSummariesByCommunity(targetIds),
          loadDashboardScheduleData(targetIds, actor, today, false),
        ]);

        const strip: StripItem[] = [
          {
            key: "activeAssets",
            value: String(adminDash.totals.activeAssets),
            label: "Assets mapped",
            tone: "count",
            href: "/web/admin/communities",
          },
          {
            key: "incompleteAssets",
            value: String(adminDash.totals.incompleteAssets),
            label: "Missing required details",
            tone: "wait",
            href: "/web/admin/communities",
          },
          {
            key: "mapLayers",
            value: String(adminDash.totals.mapLayers),
            label: "Map layers",
            tone: "count2",
            href: "/web/admin/communities",
          },
        ];

        const needs: NeedItem[] = [];
        const unack = adminDash.exceptions.requestsUnacknowledged48h;
        if (unack.count > 0) {
          needs.push({
            ...systemNeed,
            key: "unack-requests",
            communityId: null,
            tone: "overdue",
            icon: "alert",
            title: `${pluralize(unack.count, "HOA request", "HOA requests")} not acknowledged in 48 hours`,
            detail: unack.oldestDays != null
              ? `Oldest is ${Math.floor(unack.oldestDays)} days old`
              : "Waiting for acknowledgement",
            action: { label: "Open", href: "/web/admin/communities" },
          });
        }

        if (adminDash.exceptions.onboardingStalled30d > 0) {
          const n = adminDash.exceptions.onboardingStalled30d;
          needs.push({
            ...systemNeed,
            key: "onboarding-stalled",
            communityId: null,
            tone: "wait",
            icon: "user",
            title: `${pluralize(n, "community", "communities")} stalled in onboarding`,
            detail: "No assets mapped in the last 30 days",
            action: { label: "Open", href: "/web/admin/communities" },
          });
        }

        const unmappedCommunities = targetCommunities.filter((c) => (assetMap.get(c.id)?.assetCount ?? 0) === 0);
        if (unmappedCommunities.length > 0) {
          const firstTwo = unmappedCommunities.slice(0, 2).map((c) => c.name);
          const extra = unmappedCommunities.length - firstTwo.length;
          needs.push({
            ...systemNeed,
            key: "no-assets",
            communityId: unmappedCommunities.length === 1 ? unmappedCommunities[0].id : null,
            tone: "wait",
            icon: "map",
            title: `${pluralize(unmappedCommunities.length, "community", "communities")} with no assets mapped`,
            detail: extra > 0 ? `${firstTwo.join(", ")} and ${extra} more` : firstTwo.join(", "),
            action: { label: "Open", href: "/web/admin/communities" },
          });
        }

        const overdueByCommunity = groupByCommunity(scheduleData.overdue);
        const overdueEntries = [...overdueByCommunity.entries()]
          .map(([cid, list]) => ({ cid, name: communityNameById.get(cid) ?? "Community", list }))
          .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name))
          .slice(0, 3);

        for (const { cid, name, list } of overdueEntries) {
          needs.push({
            ...nonWork, kind: "schedule", propertyName: name,
            key: `overdue-${cid}`,
            communityId: cid,
            tone: "overdue",
            icon: "cal",
            title: `${name}: ${pluralize(list.length, "contract service", "contract services")} overdue`,
            detail: summarizeWindowsDetail(list),
            action: { label: "Open Schedule", href: "/schedule" },
          });
        }

        const comingUp: ComingItem[] = [];
        if (adminDash.business.contractsExpiring60d > 0) {
          const n = adminDash.business.contractsExpiring60d;
          comingUp.push({
            propertyName: null, communityId: null,
            when: "60 days",
            whenSub: null,
            tone: "wait",
            text: `${pluralize(n, "contract", "contracts")} expiring in 60 days`,
            source: "System",
            href: "/web/admin/communities",
          });
        }

        const nextOpenings = [...scheduleData.upcoming]
          .sort((a, b) =>
            a.startDate.localeCompare(b.startDate)
            || (communityNameById.get(a.communityId) ?? "").localeCompare(communityNameById.get(b.communityId) ?? "")
            || a.serviceName.localeCompare(b.serviceName),
          )
          .slice(0, 5);

        for (const w of nextOpenings) {
          const propName = communityNameById.get(w.communityId) ?? "Community";
          comingUp.push({
            propertyName: propName, communityId: w.communityId,
            when: formatShortDate(w.startDate),
            whenSub: null,
            tone: "neutral",
            text: `${propName} · ${w.serviceName}`,
            source: "Schedule",
            href: "/schedule",
          });
        }

        return void res.json({ ...common, strip, needs, needsTotal: needs.length, needsGroups: [], comingUp });
      }

      const [scheduleData, drafts] = await Promise.all([
        loadDashboardScheduleData(targetIds, actor, today, single),
        invoiceNeeds(actor, communityNameById, scope.kind === "property" ? scope.communityId : undefined),
      ]);

      let totalOverdue = 0;
      let totalOpen = 0;
      let totalDoneThisWeek = 0;
      for (const id of targetIds) {
        const c = scheduleData.counts[id];
        if (!c) continue;
        totalOverdue += c.overdue;
        totalOpen += c.open;
        totalDoneThisWeek += c.doneThisWeek;
      }

      const overviewStrip: StripItem[] = [
        { key: "overdue", value: String(totalOverdue), label: "Contract services overdue", tone: "overdue", href: "/schedule" },
        { key: "open", value: String(totalOpen), label: "Open now", tone: "open", href: "/schedule" },
      ];
      if (persona === "account_manager") {
        overviewStrip.push({
          key: "doneThisWeek",
          value: String(totalDoneThisWeek),
          label: "Done this week",
          tone: "done",
          href: "/schedule",
        });
      }

      const needs = workNeeds(work ?? null, communityNameById, today, wording);
      if (wording === "overdue") {
        for (const [communityId, windows] of groupByCommunity(scheduleData.overdue)) {
          needs.push({ ...nonWork, kind: "schedule", communityId, propertyName: communityNameById.get(communityId)!,
            key: `overdue-${communityId}`, tone: "overdue", icon: "cal",
            title: `${pluralize(windows.length, "contract service", "contract services")} overdue`,
            detail: summarizeWindowsDetail(windows),
            action: { label: persona === "account_manager" ? "Mark done" : "Open Schedule", href: "/schedule" },
          });
        }
      }
      needs.push(...drafts);
      const comingUp: ComingItem[] = [];
      for (const kind of ["pastWindow", "open", "upcoming"] as const) {
        const date = kind === "upcoming" ? "startDate" : "endDate";
        for (const w of scheduleData[kind].sort((a, b) => a[date].localeCompare(b[date]) || a.serviceName.localeCompare(b.serviceName))) {
          if (comingUp.length === 6) break;
          comingUp.push({ communityId: w.communityId, propertyName: communityNameById.get(w.communityId)!,
            when: kind === "pastWindow" ? "Past its window" : kind === "open" ? "Open" : formatShortDate(w.startDate),
            whenSub: kind === "upcoming" ? null : `${kind === "open" ? "until" : "ended"} ${formatShortDate(w.endDate)}`,
            tone: kind === "pastWindow" ? "wait" : kind === "open" ? "open" : "neutral",
            text: w.serviceName, source: "Schedule", href: "/schedule" });
        }
      }
      const strip = scope.kind === "property" ? buildPropertyLayerStrip(
        scheduleData.counts[scope.communityId] ?? emptyScheduleCounts(), wording, today,
        scheduleData.hasSnowService.has(scope.communityId), scheduleData.hasSnowRate.has(scope.communityId),
      ) : overviewStrip;
      res.json({ ...common, strip, comingUp, ...groupedNeeds(needs, single) });
    } catch (error) {
      console.error("App dashboard error:", error);
      res.status(500).json({ error: "Failed to fetch dashboard data" });
    }
  }));
}
