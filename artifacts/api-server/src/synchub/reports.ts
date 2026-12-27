import { CATEGORY_LABELS } from "@workspace/layer-colors";
import { and, between, desc, eq, sql, type Column } from "drizzle-orm";
import { z } from "zod/v4";
import { communities, companies, hubItems, hubOverrides, users } from "@workspace/db";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import * as policy from "../policy";
import type { Actor } from "../policy";
import { todayInDenver } from "../scheduleDates";
import { SyncHubError } from "./errors";
import { reasonLabel } from "./history";

const reasons = ["no_contractor", "urgent", "board_picked", "cheaper", "other"] as const;
const common = {
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  format: z.enum(["json", "csv"]).default("json"),
};
const outsideQuery = z.object({
  ...common,
  communityId: z.string().min(1).optional(),
  // Repeated (reason=a&reason=b) or comma-separated.
  reason: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => [v].flat().flatMap((s) => s.split(",")).filter(Boolean))
    .pipe(z.array(z.enum(reasons)))
    .optional(),
});
const states = { pending: "Pending", confirmed: "Confirmed", disputed: "Disputed", taken_back: "Taken back" };
const overrideQuery = z.object({
  ...common,
  state: z.enum(["pending", "confirmed", "disputed", "taken_back"]).optional(),
});
const via: Record<string, string> = {
  phone: "Phone",
  email: "Email",
  in_person: "In person",
  meeting_minutes: "Meeting minutes",
};
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Both ends included, as calendar days in Denver. */
function range(q: { from?: string; to?: string }) {
  const to = q.to ?? todayInDenver();
  const from = q.from ?? new Date(Date.parse(to) - 90 * 86400000).toISOString().slice(0, 10);
  if (from > to) throw new SyncHubError(400, "The start date is after the end date.");
  return { from, to };
}
// Timestamps are stored in UTC without a zone.
const denverDay = (column: Column) =>
  sql<string>`(${column} at time zone 'UTC' at time zone 'America/Denver')::date`;
const denverTime = (at: Date | null) =>
  at ? at.toLocaleString("sv-SE", { timeZone: "America/Denver", dateStyle: "short", timeStyle: "short" }) : "";

type Cell = string | number | null | undefined;
function cell(value: Cell) {
  let text = String(value ?? "");
  // Spreadsheets run text that starts like a formula.
  if (typeof value === "string" && /^\s*[=+\-@]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
// The byte-order mark makes Excel read accents and quotes correctly.
const toCsv = (rows: Cell[][]) => "\uFEFF" + rows.map((r) => r.map(cell).join(",") + "\r\n").join("");

function guard(a: Actor) {
  if (!policy.canReadSyncHubReports(a)) throw new SyncHubError(403, "Access denied");
}
const person = (role: string, name: string) => {
  const { name: shown, roleLabel } = policy.hubPerson(role, name, "Contractor");
  return { name: shown, role: roleLabel };
};

export async function handledOutside(a: Actor, query: unknown) {
  guard(a);
  const q = outsideQuery.parse(query),
    { from, to } = range(q);
  const found = await db
    .select({
      item: hubItems,
      community: communities.name,
      contractor: companies.name,
      byName: users.displayName,
      byRole: users.role,
    })
    .from(hubItems)
    .innerJoin(communities, eq(communities.id, hubItems.communityId))
    .leftJoin(companies, eq(companies.id, hubItems.contractorCompanyId))
    .leftJoin(users, eq(users.id, hubItems.outsideBy))
    .where(
      and(
        eq(hubItems.status, "handled_outside"),
        between(denverDay(hubItems.outsideAt), from, to),
        q.communityId ? eq(hubItems.communityId, q.communityId) : undefined,
      ),
    )
    .orderBy(desc(hubItems.outsideAt), desc(hubItems.number));
  const rows = found.filter(({item}) => !q.reason?.length || (item.outsideReason && q.reason.some(r => r === item.outsideReason))).map(({ item: i, community, contractor, byName, byRole }) => ({
    itemId: i.id,
    number: i.number,
    communityId: i.communityId,
    community,
    title: i.title,
    category: CATEGORY_LABELS[i.category],
    type: i.type === "extra_work" ? "Extra Work" : "Service Request",
    reasonCode: i.outsideReason,
    reason: capital(reasonLabel(i.outsideReason) || "other"),
    outsideCompany: i.outsideVendor,
    note: i.outsideNote,
    doneOn: i.outsideDoneOn,
    markedBy: byRole && byName ? person(byRole, byName) : null,
    markedAt: i.outsideAt,
    contractor,
  }));
  const fileName = `handled-outside-${from}-${to}.csv`;
  if (q.format === "csv")
    return {
      fileName,
      csv: toCsv([
        [
          "Number",
          "Community",
          "Title",
          "Category",
          "Type",
          "Reason",
          "Outside company",
          "Note",
          "Done on",
          "Marked by",
          "Role",
          "Marked at (Denver)",
          "Contractor at the time",
        ],
        ...rows.map((r) => [
          r.number,
          r.community,
          r.title,
          r.category,
          r.type,
          r.reason,
          r.outsideCompany,
          r.note,
          r.doneOn,
          r.markedBy?.name,
          r.markedBy?.role,
          denverTime(r.markedAt),
          r.contractor,
        ]),
      ]),
    };
  const countsByReason = Object.fromEntries(
    reasons.map((reason) => [reason, found.filter((r) => r.item.outsideReason === reason).length]),
  );
  return { fileName, csv: undefined, from, to, countsByReason, rows };
}

export async function overrides(a: Actor, query: unknown) {
  guard(a);
  const q = overrideQuery.parse(query),
    { from, to } = range(q);
  const staff = alias(users, "staff");
  const found = await db
    .select({
      o: hubOverrides,
      number: hubItems.number,
      title: hubItems.title,
      communityId: communities.id,
      community: communities.name,
      // A later price round or a new contractor must not change what this decision was about.
      amountCents: sql<number | null>`coalesce(
        (select (e.data->>'cents')::int from hub_events e where e.item_id=${hubOverrides.itemId} and e.kind='price_sent' and (e.data->>'round')::int=${hubOverrides.priceRound} limit 1),
        case when ${hubItems.priceRound}=${hubOverrides.priceRound} then ${hubItems.priceCents} end)`,
      staffName: staff.displayName,
      authName: users.displayName,
      authRole: users.role,
      hasProof: sql<boolean>`exists(select 1 from hub_files f where f.override_id=${hubOverrides.id} and f.kind='override_proof')`,
    })
    .from(hubOverrides)
    .innerJoin(hubItems, eq(hubItems.id, hubOverrides.itemId))
    .innerJoin(communities, eq(communities.id, hubItems.communityId))
    .innerJoin(staff, eq(staff.id, hubOverrides.staffUserId))
    .innerJoin(users, eq(users.id, hubOverrides.authorizedByUserId))
    .where(
      and(
        between(denverDay(hubOverrides.createdAt), from, to),
      ),
    )
    .orderBy(desc(hubOverrides.createdAt), desc(hubOverrides.id));
  const countsByState = Object.fromEntries(Object.keys(states).map(state =>
    [state, found.filter(({o}) => o.state === state).length]));
  const rows = found.filter(({o}) => !q.state || o.state === q.state).map(({ o, authName, authRole, ...r }) => ({
    overrideId: o.id,
    itemId: o.itemId,
    ...r,
    action: o.action === "approve" ? "Approved" : "Declined",
    authorizedBy: person(authRole, authName),
    authorizedVia: via[o.authorizedVia] ?? o.authorizedVia,
    authorizedAt: o.authorizedAt,
    recordedAt: o.createdAt,
    reason: o.reason,
    stateCode: o.state,
    state: states[o.state],
    answeredAt: o.answeredAt,
    answerNote: o.answerNote,
  }));
  const fileName = `overrides-${from}-${to}.csv`;
  if (q.format === "csv")
    return {
      fileName,
      csv: toCsv([
        [
          "Number",
          "Title",
          "Community",
          "Action",
          "Amount (USD)",
          "Staff",
          "Authorized by",
          "Role",
          "How",
          "Authorized at (Denver)",
          "Recorded at (Denver)",
          "Reason",
          "Has proof",
          "State",
          "Answered at (Denver)",
          "Answer note",
        ],
        ...rows.map((r) => [
          r.number,
          r.title,
          r.community,
          r.action,
          r.amountCents == null ? null : (r.amountCents / 100).toFixed(2),
          r.staffName,
          r.authorizedBy.name,
          r.authorizedBy.role,
          r.authorizedVia,
          denverTime(r.authorizedAt),
          denverTime(r.recordedAt),
          r.reason,
          r.hasProof ? "Yes" : "No",
          r.state,
          denverTime(r.answeredAt),
          r.answerNote,
        ]),
      ]),
    };
  return { fileName, csv: undefined, from, to, countsByState, rows };
}
