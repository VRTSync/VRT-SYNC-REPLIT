import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  communities,
  communityMembers,
  companies,
  hubAlertBundles,
  hubItemCompanies,
  hubOverrides,
  notifications,
  users,
  type HubEvent,
  type HubItem,
  type HubMessage,
} from "@workspace/db";
import { CATEGORY_LABELS } from "@workspace/layer-colors";
import { db } from "../db";
import * as policy from "../policy";
import type { HubViewer } from "../policy";
import { sendPushToUser } from "../pushNotifications";
import * as storage from "../storage";
import * as flow from "./flow";
import { dateLabel, money, reasonLabel } from "./history";
import { containsPrice } from "./priceGuard";

export type SyncHubAlertDependencies = {
  createNotification: typeof storage.createNotification;
  sendPushToUser: typeof sendPushToUser;
};
const defaults: SyncHubAlertDependencies = { createNotification: storage.createNotification, sendPushToUser };
const BUNDLE_MS = 15 * 60_000;

const cut = (text: string, length: number) => Array.from(text).slice(0, length).join("");
const titleFor = (i: HubItem) => cut(`#${i.number} ${i.title}`, 60);
// Crews never see money, and the sender may have typed a price into the title.
const crewTitle = (i: HubItem) => (containsPrice(i.title) ? `#${i.number}` : titleFor(i));
const failed = (what: string, userId: string, item: HubItem) => (err: unknown) =>
  console.error(`SyncHub ${what} failed for user=${userId} item=${item.id}`, err);

/** Every alert says which property it is about. */
const at = (community: string, body: string) => (body.includes(community) ? body : `${community} · ${body}`);

type Alert = { type: string; title: string; body: string };
const row = (item: HubItem, recipientUserId: string, a: Alert) => ({
  communityId: item.communityId,
  recipientUserId,
  hubItemId: item.id,
  ...a,
});
/** Starts the push without holding the request; a failure is only logged. */
function push(deps: SyncHubAlertDependencies, item: HubItem, userId: string, { title, body }: Alert) {
  const data = { type: "synchub", itemId: item.id, communityId: item.communityId };
  void (async () => deps.sendPushToUser(userId, { title, body, data }))().catch(failed("push", userId, item));
}
/** Bell and push are independent: losing one must not lose the other. */
async function deliver(deps: SyncHubAlertDependencies, item: HubItem, userId: string, a: Alert, pushes: boolean) {
  if (pushes) push(deps, item, userId, a);
  await deps.createNotification(row(item, userId, a)).catch(failed("bell", userId, item));
}

/** Everyone who could be alerted, already narrowed to active users who can open the item. */
async function audience(item: HubItem, extraIds: string[]) {
  const links = await db
    .select()
    .from(hubItemCompanies)
    .where(and(policy.visibleHubLink(), eq(hubItemCompanies.itemId, item.id)));
  const rows = await db
    .select({ user: users, company: companies, member: communityMembers.id })
    .from(users)
    .leftJoin(companies, eq(companies.id, users.companyId))
    .leftJoin(
      communityMembers,
      and(eq(communityMembers.userId, users.id), eq(communityMembers.communityId, item.communityId)),
    )
    .where(
      or(
        sql`${communityMembers.id} is not null`,
        eq(users.hoaCommunityId, item.communityId),
        inArray(users.id, extraIds),
      ),
    );
  const viewers = new Map<string, HubViewer>();
  const people = new Map<string, ReturnType<typeof policy.hubPerson> & { role: string; companyId: string | null }>();
  for (const { user: u, company, member } of rows) {
    people.set(u.id, {
      ...policy.hubPerson(u.role, u.displayName, company?.name ?? "Contractor"),
      role: u.role,
      companyId: u.companyId,
    });
    const v = policy.hubViewer(u, item, {
      access: policy.hubAccess(u, item.communityId, !!member),
      company: company ?? undefined,
      companies: links,
    });
    if (v && u.isActive) viewers.set(u.id, v);
  }
  return { viewers, people };
}

type Executor = Pick<typeof db, "select" | "insert">;
/** Bell only, saved with the request so staff can't miss one that was recorded. */
export async function onCrewFeaturesRequested(
  tx: Executor,
  communityId: string,
  names: { person: string; company: string },
) {
  const staff = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
  for (const { id: recipientUserId } of staff)
    await storage.createNotification(
      {
        communityId,
        recipientUserId,
        type: "synchub.crew_request",
        title: "Crew features requested",
        body: `${names.person} at ${names.company} asked for crew features.`,
      },
      tx,
    );
}
/** The bell is the only record of a limit change, so it is saved with the change. */
export async function onCrewFeaturesChanged(tx: Executor & Pick<typeof db, "selectDistinctOn">, company: { id: string; name: string }, enabled: boolean) {
  const managers = await tx.selectDistinctOn([users.id], {
    recipientUserId: users.id, communityId: communityMembers.communityId,
  }).from(users).innerJoin(communityMembers, eq(users.id, communityMembers.userId))
    .where(and(eq(users.companyId, company.id), eq(users.isActive, true), eq(users.role, "contractor_manager")))
    .orderBy(users.id, communityMembers.joinedAt, communityMembers.id);
  const state = enabled ? "on" : "off";
  for (const manager of managers) await storage.createNotification({
    ...manager, type: "synchub.crew_features", title: `Crew features are ${state}`,
    body: `VRTSync turned crew features ${state} for ${company.name}.${enabled ? "" : " Crews were taken off its open jobs."}`,
  }, tx);
}

export async function onLimitChanged(
  tx: Executor,
  community: { id: string; name: string; approvalLimitCents: number },
  changedByStaff: boolean,
  previous: number,
  reason?: string,
) {
  const people = await tx
    .select({ id: users.id })
    .from(users)
    .leftJoin(
      communityMembers,
      and(eq(communityMembers.userId, users.id), eq(communityMembers.communityId, community.id)),
    )
    .where(
      and(
        eq(users.isActive, true),
        or(
          and(eq(users.role, "hoa_admin"), eq(users.hoaCommunityId, community.id)),
          changedByStaff
            ? and(eq(users.role, "property_manager"), sql`${communityMembers.id} is not null`)
            : undefined,
        ),
      ),
    );
  for (const { id: recipientUserId } of people)
    await storage.createNotification(
      {
        communityId: community.id,
        recipientUserId,
        type: "synchub.limit_changed",
        title: "Approval limit changed",
        body: `The approval limit for ${community.name} went from ${money(previous)} to ${money(community.approvalLimitCents)}${reason ? `: “${reason}”` : ""}`,
      },
      tx,
    );
}

const silent = ["message_deleted", "planned", "follow_up", "override_confirmed"];
export async function onEvents(events: HubEvent[], item: HubItem, deps = defaults): Promise<void> {
  // Sending straight to a chosen contractor records "sent" and "routed" together. Tell people once.
  const sentTo = events.find((e) => e.kind === "sent")?.data.toCompanyId;
  const alerting = events.filter(
    (e) => (!silent.includes(e.kind) || (e.kind === "planned" && !!e.data.lateFrom)) && !(e.kind === "routed" && sentTo && e.data.toCompanyId === sentTo),
  );
  if (!alerting.length) return;

  const overrideIds = alerting.flatMap((e) => (typeof e.data.overrideId === "string" ? [e.data.overrideId] : []));
  const overrides = overrideIds.length
    ? await db.select().from(hubOverrides).where(inArray(hubOverrides.id, overrideIds))
    : [];
  const [community] = await db
    .select({ name: communities.name, limit: policy.decisionLimit() })
    .from(communities)
    .where(eq(communities.id, item.communityId));
  if (!community) return;
  const { viewers, people } = await audience(item, [
    ...alerting.flatMap((e) => (e.actorUserId ? [e.actorUserId] : [])),
    ...overrides.flatMap((o) => [o.staffUserId, o.authorizedByUserId]),
  ]);
  const companyIds = [
    item.contractorCompanyId,
    ...[...people.values()].map((p) => p.companyId),
    ...alerting.flatMap((e) => [e.data.toCompanyId, e.data.fromCompanyId]),
  ].filter((id): id is string => typeof id === "string");
  const orgs = companyIds.length
    ? await db
        .select({ id: companies.id, name: companies.name })
        .from(companies)
        .where(inArray(companies.id, [...new Set(companyIds)]))
    : [];
  const companyName = (id: unknown) => orgs.find((c) => c.id === id)?.name ?? "Contractor";

  const idsWhere = (test: (v: HubViewer) => boolean) =>
    [...viewers.values()].filter(test).map((v) => v.userId);
  const pms = idsWhere((v) => v.kind === "pm");
  const hoaAdmins = idsWhere((v) => v.kind === "hoa_admin");
  const ams = (companyId: unknown) => idsWhere((v) => v.kind === "am" && !!companyId && v.companyId === companyId);
  const contractor = ams(item.contractorCompanyId);
  const category = CATEGORY_LABELS[item.category];
  const moneyOf = (cents: unknown) => money(Number(cents));

  type Send = { to: string[]; body: string; push?: boolean; title?: string };
  function plan(e: HubEvent): Send[] {
    const d = e.data;
    const actor = people.get(e.actorUserId ?? "");
    const name = actor?.name ?? "VRTSync";
    const byHoa = actor?.role === "hoa_admin";
    const otherSide = byHoa ? pms : actor?.role === "property_manager" ? hoaAdmins : [...pms, ...hoaAdmins];
    const reason = reasonLabel(d.reason);
    const quote = d.note ? `“${d.note}”` : "";
    const withNote = (label: string) => (quote ? `${label}: ${quote}` : label);
    const override = overrides.find((o) => o.id === d.overrideId);
    const authorized = people.get(override?.authorizedByUserId ?? "")?.name ?? "the approver";
    const confirm: Send[] =
      override && (e.kind === "approved" || e.kind === "declined")
        ? [
            {
              to: idsWhere((v) => v.userId === override.authorizedByUserId),
              body: `Please confirm: VRTSync staff ${e.kind} ${moneyOf(item.priceCents)} for you`,
              push: true,
            },
          ]
        : [];
    switch (e.kind) {
      case "sent": {
        const safety = item.safety ? "Safety issue: " : "";
        if (!d.toCompanyId)
          return [
            {
              to: [...pms, ...hoaAdmins],
              body: `${safety}Choose a contractor: nobody here has ${category} in their contract`,
              push: true,
            },
          ];
        const what = item.type === "extra_work" ? "extra work" : "service request";
        return [
          {
            to: [...ams(d.toCompanyId), ...(byHoa ? pms : [])],
            body: `${safety}${safety ? "new" : "New"} ${what} from ${name}${actor ? ` (${actor.roleLabel})` : ""}`,
            push: true,
          },
        ];
      }
      case "routed":
        return [
          { to: ams(d.toCompanyId), body: `${name} sent you a work order`, push: true },
          {
            to: byHoa ? pms : [],
            body: `The HOA Admin sent it to ${companyName(d.toCompanyId)}`,
            push: true,
          },
        ];
      case "rerouted": {
        const body = `Moved from ${companyName(d.fromCompanyId)} to ${companyName(d.toCompanyId)}: “${d.reason}”`;
        return [
          { to: ams(d.toCompanyId), body, push: true },
          { to: [...ams(d.fromCompanyId), ...pms, ...hoaAdmins], body, push: d.afterAcceptance === true },
        ];
      }
      case "not_ours":
        return [
          {
            to: [...pms, ...hoaAdmins],
            body: `${companyName(actor?.companyId)} sent it back: ${reason}. Choose another contractor.`,
            push: true,
          },
        ];
      case "handled_outside":
        return [
          { to: [...contractor, ...otherSide], body: `Marked handled outside VRTSync by ${d.vendor}` },
        ];
      case "acknowledged":
        return [
          {
            to: item.createdSide === "hoa" ? [...pms, ...hoaAdmins].filter((id) => id === item.createdBy) : [],
            body:
              `${companyName(item.contractorCompanyId)} acknowledged it` +
              (typeof d.plannedDate === "string" ? ` · planned for ${dateLabel(d.plannedDate)}` : ""),
          },
        ];
      case "planned":
        return [{ to: [...pms, ...hoaAdmins], body: `${typeof d.plannedDate === "string" ? `New date: ${dateLabel(d.plannedDate)}` : "The planned date was removed"} (was ${dateLabel(String(d.lateFrom))})${quote ? `. ${quote}` : ""}`, push: true }];
      case "crew_assigned":
        return [
          {
            to: d.crewUserId ? idsWhere((v) => v.kind === "crew" && v.userId === d.crewUserId) : [],
            title: crewTitle(item),
            body: `You're on #${item.number} at ${community.name}`,
            push: true,
          },
        ];
      case "price_sent": {
        const changed = Number(d.round) > 1 && d.reason;
        return [
          {
            to: [...pms, ...(Number(d.cents) > community.limit ? hoaAdmins : [])],
            body: `${companyName(item.contractorCompanyId)} ${changed ? "changed the price to" : "sent a price:"} ${moneyOf(d.cents)}`,
            push: true,
          },
        ];
      }
      case "screened": {
        const rec =
          d.rec === "approve" ? "approving" : d.rec === "decline" ? "declining" : "nothing either way";
        const manager = actor?.companyId ? companyName(actor.companyId) : "The Property Manager";
        return [{ to: hoaAdmins, body: `${manager} reviewed the price and recommends ${rec}`, push: true }];
      }
      case "approved":
        return d.overrideId
          ? [
              ...confirm,
              {
                to: [...pms, ...hoaAdmins, ...contractor],
                body: `Approved by VRTSync staff for ${authorized} (Staff override)`,
                push: true,
              },
            ]
          : [{ to: contractor, body: `Approved: ${moneyOf(d.cents)}`, push: true }];
      case "alerted":
        return d.who === "hoa_admin"
          ? [
              {
                to: hoaAdmins,
                body: `The Property Manager approved ${moneyOf(item.priceCents)} (at or under the ${money(community.limit)} limit)`,
              },
            ]
          : [{ to: pms, body: "The HOA Admin decided before you reviewed the price" }];
      case "declined":
        return [...confirm, { to: contractor, body: withNote("Declined"), push: true }];
      case "revision_asked":
        return [{ to: contractor, body: withNote("Asked for a revised price"), push: true }];
      case "crew_done":
        return [{ to: contractor, body: "Your crew finished it. Add the invoice.", push: true }];
      case "completed": {
        const until = flow.reopenUntil(item);
        return [
          {
            to: [...pms, ...hoaAdmins],
            body:
              `Completed by ${companyName(item.contractorCompanyId)}.` +
              (until ? ` You can reopen it until ${dateLabel(until)}.` : ""),
          },
        ];
      }
      case "reopened":
        return [
          {
            to: [...contractor, ...otherSide],
            body: `Reopened: ${[reason, quote].filter(Boolean).join(" · ")}`,
            push: true,
          },
        ];
      case "cancelled":
        return [
          { to: contractor, body: `Cancelled: ${reason}`, push: true },
          { to: otherSide, body: `Cancelled: ${reason}` },
        ];
      case "override_disputed":
        return [
          {
            to: [...idsWhere((v) => v.kind === "staff" && v.userId === override?.staffUserId), ...pms],
            body: withNote(`${name} says the staff override wasn't right`),
            push: true,
          },
        ];
      case "override_taken_back":
        return [
          {
            to: [...contractor, ...pms, ...hoaAdmins],
            body: `The staff ${override?.action === "decline" ? "decline" : "approval"} was taken back. It's waiting for approval again.`,
            push: true,
          },
        ];
      default:
        return [];
    }
  }

  for (const e of alerting) {
    // The first matching line wins, so nobody gets two alerts for one event.
    const told = new Set([e.actorUserId]);
    for (const { to, body, push: pushes = false, title = titleFor(item) } of plan(e))
      for (const userId of to) {
        if (told.has(userId)) continue;
        told.add(userId);
        await deliver(deps, item, userId, { type: `synchub.${e.kind}`, title, body: at(community.name, body) }, pushes);
      }
  }
}

export async function onMessage(message: HubMessage, item: HubItem, deps = defaults): Promise<void> {
  const { viewers, people } = await audience(item, [message.authorUserId, ...message.mentions]);
  viewers.delete(message.authorUserId);
  const author = people.get(message.authorUserId);
  const name = message.authorAsSupport ? "VRTSync Support" : (author?.name ?? "Someone");
  const lane = policy.messageLane(message);
  const excerpt = cut(message.body, 80);
  const title = titleFor(item);
  const [place] = await db.select({ name: communities.name }).from(communities).where(eq(communities.id, item.communityId));
  const here = (body: string) => at(place?.name ?? "SyncHub", body);
  const reads = (v: HubViewer) => !v.former && policy.seesLane(v, lane);

  const mentioned = new Set(message.mentions.filter((id) => viewers.has(id) && reads(viewers.get(id)!)));
  for (const userId of mentioned) {
    const body = excerpt ? `${name} mentioned you: ${excerpt}` : `${name} mentioned you in a photo`;
    await deliver(deps, item, userId, { type: "synchub.mention", title, body: here(body) }, true);
  }
  if (message.crewVisible && message.laneCompanyId) {
    const [company] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, message.laneCompanyId));
    const body = `New instructions from ${company?.name ?? "your company"}`;
    for (const v of viewers.values())
      if (v.kind === "crew" && v.companyId === message.laneCompanyId)
        await deliver(
          deps,
          item,
          v.userId,
          { type: "synchub.instructions", title: crewTitle(item), body: here(body) },
          true,
        );
  }

  const kinds: HubViewer["kind"][] =
    message.lane === "board" ? ["hoa_admin", "board"] : ["pm", "hoa_admin", "am"];
  const body = excerpt ? `${name}: ${excerpt}` : `${name} sent a photo`;
  const alert = { type: "synchub.message", title, body: here(body) };
  const hear = [...viewers.values()].filter((v) => !mentioned.has(v.userId) && kinds.includes(v.kind) && reads(v));
  // Their choice on Account settings stops only this push. The bell above and mentions always come.
  const off = await storage.usersWithAlertOff(hear.map((v) => v.userId), "hubMessages").catch((err: unknown) => {
    console.error("SyncHub alert choices could not load", err);
    return new Set<string>();
  });
  for (const v of hear) {
    try {
      if ((await bundle(deps, item, v.userId, alert)) && !off.has(v.userId)) push(deps, item, v.userId, alert);
    } catch (err) {
      failed("message alert", v.userId, item)(err);
    }
  }
}

/** True when this starts a new alert; false when it was folded into a recent one. */
function bundle(deps: SyncHubAlertDependencies, item: HubItem, userId: string, alert: Alert) {
  return db.transaction(async (tx) => {
    // Also covers the first message, when there is no bundle row to lock yet.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}),hashtext(${item.id}))`);
    const [open] = await tx
      .select()
      .from(hubAlertBundles)
      .where(and(eq(hubAlertBundles.userId, userId), eq(hubAlertBundles.itemId, item.id)));
    const now = new Date();
    if (open?.notificationId && +now - +open.lastAlertAt <= BUNDLE_MS) {
      const countSince = open.countSince + 1;
      const updated = await tx
        .update(notifications)
        .set({ body: `${alert.body.split(" · ")[0]} · ${countSince} new messages on #${item.number}`, readAt: null })
        .where(eq(notifications.id, open.notificationId))
        .returning({ id: notifications.id });
      if (updated.length) {
        await tx
          .update(hubAlertBundles)
          .set({ countSince })
          .where(and(eq(hubAlertBundles.userId, userId), eq(hubAlertBundles.itemId, item.id)));
        return false;
      }
    }
    const { id } = await deps.createNotification(row(item, userId, alert), tx);
    const fresh = { lastAlertAt: now, notificationId: id, countSince: 1 };
    await tx
      .insert(hubAlertBundles)
      .values({ userId, itemId: item.id, ...fresh })
      .onConflictDoUpdate({ target: [hubAlertBundles.userId, hubAlertBundles.itemId], set: fresh });
    return true;
  });
}
