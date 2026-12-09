import type { Express, Request, Response } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { assets, assetTypes, mapLayers, taskCompletions, type Community, type Task } from "@workspace/db";
import { db } from "../db";
import { requireAuth } from "../auth";
import * as storage from "../storage";
import * as policy from "../policy";
import { getCachedCommunityBoundsBatch } from "../boundsCache";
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

type Tone = "overdue" | "open" | "wait" | "done" | "count" | "count2" | "neutral";
type LayerGroup = "community" | "irrigation" | "trees" | "snow";

type StripItem = {
  key: string;
  value: string;
  label: string;
  tone: Tone;
  href: string | null;
};

type NeedItem = {
  key: string;
  communityId: string | null;
  tone: Tone;
  icon: "alert" | "cal" | "dollar" | "user" | "map" | "wrench";
  title: string;
  detail: string;
  action: { label: string; href: string };
};

type ComingItem = {
  communityId: string | null;
  when: string;
  whenSub: string | null;
  tone: Tone;
  text: string;
  source: "Schedule" | "Task" | "System";
  href: string | null;
};

type ActivityItem = {
  at: string;
  text: string;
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

function isLayerGroup(value: string | null): value is LayerGroup {
  return value === "community" || value === "irrigation" || value === "trees" || value === "snow";
}

function isSnowSeason(today: string): boolean {
  const parts = today.split("-");
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return (month === 10 && day >= 15) || month === 11 || month === 12 || month <= 4 || (month === 5 && day <= 1);
}

function weekBoundsDays(today: string): { weekStart: number; weekEnd: number } {
  const todayDay = dayNumber(today);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekStart = todayDay - dow;
  return { weekStart, weekEnd: weekStart + 6 };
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
    map.set(id, { assetCount: 0, views: { community: 0, irrigation: 0, trees: 0, snow: 0 } });
  }
  if (communityIds.length === 0) return map;

  const rows = await db
    .select({
      communityId: assets.communityId,
      layerKey: assetTypes.layerKey,
      count: sql<number>`count(*)::int`,
    })
    .from(assets)
    .leftJoin(assetTypes, eq(assets.assetType, assetTypes.key))
    .where(and(inArray(assets.communityId, communityIds), eq(assets.isArchived, false)))
    .groupBy(assets.communityId, assetTypes.layerKey);

  for (const row of rows) {
    const entry = map.get(row.communityId);
    if (!entry) continue;
    entry.assetCount += row.count;
    if (isLayerGroup(row.layerKey)) {
      entry.views[row.layerKey] += row.count;
    }
  }
  return map;
}

async function getLayerCountsByCommunity(communityIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const id of communityIds) map.set(id, 0);
  if (communityIds.length === 0) return map;

  const rows = await db
    .select({
      communityId: mapLayers.communityId,
      count: sql<number>`count(*)::int`,
    })
    .from(mapLayers)
    .where(inArray(mapLayers.communityId, communityIds))
    .groupBy(mapLayers.communityId);

  for (const row of rows) {
    map.set(row.communityId, row.count);
  }
  return map;
}

function buildPropertyLayerStrip(
  counts: ScheduleCounts,
  wording: policy.ScheduleLateWording,
  today: string,
  hasSnowService: boolean,
  hasSnowRate: boolean,
): Record<LayerGroup, StripItem[]> {
  const buildCategoryStrip = (category: "landscape" | "irrigation" | "tree"): StripItem[] => {
    const cat = counts.byCategory[category];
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

  return {
    community: buildCategoryStrip("landscape"),
    irrigation: buildCategoryStrip("irrigation"),
    trees: buildCategoryStrip("tree"),
    snow: snowStrip,
  };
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

function notificationHrefForPersona(persona: policy.AppDashboardPersona, relatedTaskId: string | null): string | null {
  if (!relatedTaskId) return null;
  switch (persona) {
    case "staff":
      return "/web/admin/tasks";
    case "property_manager":
      return "/web/pm/tasks";
    case "hoa_admin":
    case "board_member":
      return "/web/hoa/tasks";
    case "account_manager":
    case "crew":
      return "/web/contractor/tasks";
  }
}

async function buildDraftInvoiceNeed(actor: policy.Actor, communityId?: string): Promise<NeedItem | null> {
  if (!policy.seesDraftInvoiceNeed(actor)) return null;
  const managerInvoices = await storage.getManagerInvoices(actor.id, communityId);
  const drafts = managerInvoices.filter((inv) => inv.status === "draft");
  if (drafts.length === 0) return null;

  const totalCost = drafts.reduce((sum, inv) => sum + Number(inv.cost || 0), 0);
  const propertyNames = [...new Set(drafts.map((inv) => inv.communityName).filter(Boolean))].sort();
  const namesPreview = propertyNames.length <= 2
    ? propertyNames.join(", ")
    : `${propertyNames.slice(0, 2).join(", ")} +${propertyNames.length - 2} more`;

  return {
    key: "draft-invoices",
    communityId: communityId ?? null,
    tone: "wait",
    icon: "dollar",
    title: `${pluralize(drafts.length, "draft invoice", "draft invoices")} to send`,
    detail: `${formatDollars(totalCost)} across ${namesPreview}`,
    action: { label: "Open invoices", href: "/web/contractor/invoices" },
  };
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

      const [boundsMap, assetMap, layerCountMap, scheduleMap] = await Promise.all([
        getCachedCommunityBoundsBatch(communityIds, 4),
        getAssetSummariesByCommunity(communityIds),
        getLayerCountsByCommunity(communityIds),
        scheduleCounts(communityIds, actor, today),
      ]);

      const properties = visibleCommunities.map((c) => {
        const boundsEntry = boundsMap.get(c.id) ?? null;
        const assetSummary = assetMap.get(c.id) ?? {
          assetCount: 0,
          views: { community: 0, irrigation: 0, trees: 0, snow: 0 },
        };
        return {
          id: c.id,
          name: c.name,
          center: boundsEntry?.center ?? null,
          bounds: boundsEntry?.bounds ?? null,
          assetCount: assetSummary.assetCount,
          layerCount: layerCountMap.get(c.id) ?? 0,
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

      const [visibleCommunities, companyRecord, recentNotifications] = await Promise.all([
        getVisibleCommunities(actor),
        policy.showsPersonCompany(actor) && actor.companyId
          ? storage.getCompanyById(actor.companyId)
          : Promise.resolve(undefined),
        storage.getNotificationsForUser(actor.id, 5),
      ]);

      let scope: { kind: "all" } | { kind: "property"; communityId: string; name: string };
      let targetCommunities: Community[];

      if (scopeDecision.kind === "property") {
        const found = visibleCommunities.find((c) => c.id === scopeDecision.communityId)
          ?? (await storage.getCommunityById(scopeDecision.communityId));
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

      const activity: ActivityItem[] = recentNotifications.map((n) => ({
        at: n.createdAt instanceof Date ? n.createdAt.toISOString() : String(n.createdAt),
        text: n.title,
        href: notificationHrefForPersona(persona, n.relatedTaskId ?? null),
      }));

      // ── Crew Supervisor ─────────────────────────────────────────────────
      if (persona === "crew") {
        const [scheduleData, rawTasks] = await Promise.all([
          loadDashboardScheduleData(targetIds, actor, today, false),
          storage.getTasksForUser(actor.id, scope.kind === "property" ? scope.communityId : undefined),
        ]);

        const activeTasks = rawTasks.filter((t) => !t.cancelledAt && !t.declinedAt);
        const completedTaskIds = activeTasks.filter((t) => t.status === "completed").map((t) => t.id);

        const completionDatesByTask = new Map<string, Date>();
        if (completedTaskIds.length > 0) {
          const compRows = await db
            .select({ taskId: taskCompletions.taskId, completedAt: taskCompletions.completedAt })
            .from(taskCompletions)
            .where(inArray(taskCompletions.taskId, completedTaskIds));
          for (const row of compRows) {
            const prev = completionDatesByTask.get(row.taskId);
            if (!prev || row.completedAt > prev) {
              completionDatesByTask.set(row.taskId, row.completedAt);
            }
          }
        }

        const todayDay = dayNumber(today);
        const { weekStart, weekEnd } = weekBoundsDays(today);

        let dueThisWeek = 0;
        let overdueTaskCount = 0;
        let completedThisWeek = 0;
        const todayOrOverdueTasks: { task: Task; dueYmd: string; dueDay: number }[] = [];
        const upcomingTasks: { task: Task; dueYmd: string; dueDay: number }[] = [];

        for (const t of activeTasks) {
          if (t.status === "completed") {
            const compAt = completionDatesByTask.get(t.id) ?? t.updatedAt;
            if (compAt) {
              const compDay = dayNumber(todayInDenver(compAt));
              if (compDay >= weekStart && compDay <= weekEnd) completedThisWeek++;
            }
            continue;
          }
          if (!t.dueDate) continue;
          const dueYmd = todayInDenver(t.dueDate);
          const dueDay = dayNumber(dueYmd);
          if (dueDay >= weekStart && dueDay <= weekEnd) dueThisWeek++;
          if (dueDay < todayDay) overdueTaskCount++;
          if (dueDay <= todayDay) {
            todayOrOverdueTasks.push({ task: t, dueYmd, dueDay });
          } else {
            upcomingTasks.push({ task: t, dueYmd, dueDay });
          }
        }

        todayOrOverdueTasks.sort((a, b) => a.dueDay - b.dueDay || a.task.title.localeCompare(b.task.title));
        upcomingTasks.sort((a, b) => a.dueDay - b.dueDay || a.task.title.localeCompare(b.task.title));

        const strip: StripItem[] = [
          { key: "thisWeek", value: String(dueThisWeek), label: "This week", tone: "open", href: "/web/contractor/tasks" },
          { key: "overdue", value: String(overdueTaskCount), label: "Overdue", tone: "overdue", href: "/web/contractor/tasks" },
          { key: "completedThisWeek", value: String(completedThisWeek), label: "Completed this week", tone: "done", href: "/web/contractor/tasks" },
        ];

        const needs: NeedItem[] = [];
        for (const { task: t, dueYmd, dueDay } of todayOrOverdueTasks) {
          const propName = communityNameById.get(t.communityId);
          needs.push({
            key: `task-${t.id}`,
            communityId: t.communityId,
            tone: dueDay < todayDay ? "overdue" : "open",
            icon: "wrench",
            title: scope.kind === "all" && propName ? `${propName} · ${t.title}` : t.title,
            detail: dueDay < todayDay ? `Overdue · due ${formatShortDate(dueYmd)}` : "Due today",
            action: { label: "Start", href: "/web/contractor/tasks" },
          });
        }

        const completableOpen = scheduleData.open
          .filter((w) => w.canComplete)
          .sort((a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName));
        for (const w of completableOpen) {
          const propName = communityNameById.get(w.communityId);
          needs.push({
            key: `open-${w.windowId}`,
            communityId: w.communityId,
            tone: "open",
            icon: "cal",
            title: scope.kind === "all" && propName ? `${propName} · ${w.serviceName}` : w.serviceName,
            detail: `Open until ${formatShortDate(w.endDate)}`,
            action: { label: "Mark done", href: "/schedule" },
          });
        }

        const comingCandidates: { sortDate: string; item: ComingItem }[] = [];
        for (const { task: t, dueYmd } of upcomingTasks) {
          const propName = communityNameById.get(t.communityId);
          comingCandidates.push({
            sortDate: dueYmd,
            item: {
              communityId: t.communityId,
              when: formatShortDate(dueYmd),
              whenSub: null,
              tone: "neutral",
              text: scope.kind === "all" && propName ? `${propName} · ${t.title}` : t.title,
              source: "Task",
              href: "/web/contractor/tasks",
            },
          });
        }
        for (const w of scheduleData.upcoming) {
          const propName = communityNameById.get(w.communityId);
          comingCandidates.push({
            sortDate: w.startDate,
            item: {
              communityId: w.communityId,
              when: formatShortDate(w.startDate),
              whenSub: null,
              tone: "neutral",
              text: scope.kind === "all" && propName ? `${propName} · ${w.serviceName}` : w.serviceName,
              source: "Schedule",
              href: "/schedule",
            },
          });
        }
        comingCandidates.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.item.text.localeCompare(b.item.text));
        const comingUp = comingCandidates.slice(0, 6).map((c) => c.item);

        return void res.json({
          today,
          scope,
          person,
          strip,
          needs,
          comingUp,
          activity,
          layerPreference: null,
        });
      }

      // ── Property Scope (HOA Admin, Board Member, PM, AM, Staff) ─────────
      if (scope.kind === "property") {
        const communityId = scope.communityId;
        const [scheduleData, draftInvoiceNeed] = await Promise.all([
          loadDashboardScheduleData([communityId], actor, today, true),
          buildDraftInvoiceNeed(actor, communityId),
        ]);

        const counts = scheduleData.counts[communityId] ?? emptyScheduleCounts();
        const strip = buildPropertyLayerStrip(
          counts,
          wording,
          today,
          scheduleData.hasSnowService.has(communityId),
          scheduleData.hasSnowRate.has(communityId),
        );

        const needs: NeedItem[] = [];
        const comingUp: ComingItem[] = [];

        if (persona === "hoa_admin" || persona === "board_member") {
          const openSorted = [...scheduleData.open].sort(
            (a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName),
          );
          for (const w of openSorted.slice(0, 3)) {
            needs.push({
              key: `open-${w.windowId}`,
              communityId,
              tone: "open",
              icon: "cal",
              title: w.serviceName,
              detail: `Open until ${formatShortDate(w.endDate)}`,
              action: { label: "View", href: "/schedule" },
            });
          }

          const pastSorted = [...scheduleData.pastWindow].sort(
            (a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName),
          );
          for (const w of pastSorted) {
            comingUp.push({
              communityId,
              when: "Past its window",
              whenSub: `ended ${formatShortDate(w.endDate)}`,
              tone: "wait",
              text: w.serviceName,
              source: "Schedule",
              href: "/schedule",
            });
          }
          for (const w of openSorted) {
            comingUp.push({
              communityId,
              when: "Open",
              whenSub: `until ${formatShortDate(w.endDate)}`,
              tone: "open",
              text: w.serviceName,
              source: "Schedule",
              href: "/schedule",
            });
          }
          const upcomingSorted = [...scheduleData.upcoming].sort(
            (a, b) => a.startDate.localeCompare(b.startDate) || a.serviceName.localeCompare(b.serviceName),
          );
          for (const w of upcomingSorted) {
            comingUp.push({
              communityId,
              when: formatShortDate(w.startDate),
              whenSub: null,
              tone: "neutral",
              text: w.serviceName,
              source: "Schedule",
              href: "/schedule",
            });
          }
        } else {
          const actionLabel = persona === "account_manager" ? "Mark done" : "Open Schedule";
          const overdueSorted = [...scheduleData.overdue].sort(
            (a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName),
          );
          for (const w of overdueSorted.slice(0, 3)) {
            needs.push({
              key: `overdue-${w.windowId}`,
              communityId,
              tone: "overdue",
              icon: "cal",
              title: w.serviceName,
              detail: `Overdue since ${formatShortDate(w.endDate)}`,
              action: { label: actionLabel, href: "/schedule" },
            });
          }
          const openSorted = [...scheduleData.open].sort(
            (a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName),
          );
          for (const w of openSorted.slice(0, 3)) {
            needs.push({
              key: `open-${w.windowId}`,
              communityId,
              tone: "open",
              icon: "cal",
              title: w.serviceName,
              detail: `Open until ${formatShortDate(w.endDate)}`,
              action: { label: actionLabel, href: "/schedule" },
            });
          }
          if (draftInvoiceNeed) needs.push(draftInvoiceNeed);

          for (const w of overdueSorted) {
            comingUp.push({
              communityId,
              when: "Overdue",
              whenSub: `since ${formatShortDate(w.endDate)}`,
              tone: "overdue",
              text: w.serviceName,
              source: "Schedule",
              href: "/schedule",
            });
          }
          for (const w of openSorted) {
            comingUp.push({
              communityId,
              when: "Open",
              whenSub: `until ${formatShortDate(w.endDate)}`,
              tone: "open",
              text: w.serviceName,
              source: "Schedule",
              href: "/schedule",
            });
          }
          const upcomingSorted = [...scheduleData.upcoming].sort(
            (a, b) => a.startDate.localeCompare(b.startDate) || a.serviceName.localeCompare(b.serviceName),
          );
          for (const w of upcomingSorted) {
            comingUp.push({
              communityId,
              when: formatShortDate(w.startDate),
              whenSub: null,
              tone: "neutral",
              text: w.serviceName,
              source: "Schedule",
              href: "/schedule",
            });
          }
        }

        return void res.json({
          today,
          scope,
          person,
          strip,
          needs,
          comingUp: comingUp.slice(0, 6),
          activity,
          layerPreference: null,
        });
      }

      // ── Staff Overview (scope.kind === "all") ───────────────────────────
      if (persona === "staff") {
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
            communityId: null,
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
            communityId: w.communityId,
            when: formatShortDate(w.startDate),
            whenSub: null,
            tone: "neutral",
            text: `${propName} · ${w.serviceName}`,
            source: "Schedule",
            href: "/schedule",
          });
        }

        return void res.json({
          today,
          scope,
          person,
          strip,
          needs,
          comingUp,
          activity,
          layerPreference: null,
        });
      }

      // ── Property Manager & Account Manager Overview (scope.kind === "all") ──
      const [scheduleData, draftInvoiceNeed] = await Promise.all([
        loadDashboardScheduleData(targetIds, actor, today, false),
        buildDraftInvoiceNeed(actor),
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

      const strip: StripItem[] = [
        { key: "overdue", value: String(totalOverdue), label: "Contract services overdue", tone: "overdue", href: "/schedule" },
        { key: "open", value: String(totalOpen), label: "Open now", tone: "open", href: "/schedule" },
      ];
      if (persona === "account_manager") {
        strip.push({
          key: "doneThisWeek",
          value: String(totalDoneThisWeek),
          label: "Done this week",
          tone: "done",
          href: "/schedule",
        });
      }

      const scheduleActionLabel = persona === "account_manager" ? "Mark done" : "Open Schedule";
      const needs: NeedItem[] = [];

      const overdueByCommunity = groupByCommunity(scheduleData.overdue);
      const overdueProps = [...overdueByCommunity.entries()]
        .map(([cid, list]) => ({ cid, name: communityNameById.get(cid) ?? "Community", list }))
        .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name));

      for (const { cid, name, list } of overdueProps) {
        needs.push({
          key: `overdue-${cid}`,
          communityId: cid,
          tone: "overdue",
          icon: "cal",
          title: `${name}: ${pluralize(list.length, "contract service", "contract services")} overdue`,
          detail: summarizeWindowsDetail(list),
          action: { label: scheduleActionLabel, href: "/schedule" },
        });
      }

      const openByCommunity = groupByCommunity(scheduleData.open);
      const openProps = [...openByCommunity.entries()]
        .map(([cid, list]) => ({ cid, name: communityNameById.get(cid) ?? "Community", list }))
        .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name))
        .slice(0, 3);

      for (const { cid, name, list } of openProps) {
        needs.push({
          key: `open-${cid}`,
          communityId: cid,
          tone: "open",
          icon: "cal",
          title: `${name}: ${pluralize(list.length, "contract service", "contract services")} open now`,
          detail: summarizeWindowsDetail(list),
          action: { label: scheduleActionLabel, href: "/schedule" },
        });
      }

      if (draftInvoiceNeed) {
        needs.push(draftInvoiceNeed);
      }

      const comingUp: ComingItem[] = [];
      const overdueSorted = [...scheduleData.overdue].sort(
        (a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName),
      );
      for (const w of overdueSorted) {
        const propName = communityNameById.get(w.communityId) ?? "Community";
        comingUp.push({
          communityId: w.communityId,
          when: "Overdue",
          whenSub: `since ${formatShortDate(w.endDate)}`,
          tone: "overdue",
          text: `${propName} · ${w.serviceName}`,
          source: "Schedule",
          href: "/schedule",
        });
      }

      const openSorted = [...scheduleData.open].sort(
        (a, b) => a.endDate.localeCompare(b.endDate) || a.serviceName.localeCompare(b.serviceName),
      );
      for (const w of openSorted) {
        const propName = communityNameById.get(w.communityId) ?? "Community";
        comingUp.push({
          communityId: w.communityId,
          when: "Open",
          whenSub: `until ${formatShortDate(w.endDate)}`,
          tone: "open",
          text: `${propName} · ${w.serviceName}`,
          source: "Schedule",
          href: "/schedule",
        });
      }

      const upcomingSorted = [...scheduleData.upcoming].sort(
        (a, b) => a.startDate.localeCompare(b.startDate) || a.serviceName.localeCompare(b.serviceName),
      );
      for (const w of upcomingSorted) {
        const propName = communityNameById.get(w.communityId) ?? "Community";
        comingUp.push({
          communityId: w.communityId,
          when: formatShortDate(w.startDate),
          whenSub: null,
          tone: "neutral",
          text: `${propName} · ${w.serviceName}`,
          source: "Schedule",
          href: "/schedule",
        });
      }

      res.json({
        today,
        scope,
        person,
        strip,
        needs,
        comingUp: comingUp.slice(0, 6),
        activity,
        layerPreference: null,
      });
    } catch (error) {
      console.error("App dashboard error:", error);
      res.status(500).json({ error: "Failed to fetch dashboard data" });
    }
  }));
}
