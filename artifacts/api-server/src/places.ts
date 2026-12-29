import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { assets, communities, companies, hubItemAssets, hubItems, invoiceAssets, invoices, placeBody, type HubItem, type PlaceBody } from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { namedAssets } from "./mapItems";
import { categoryOf, invoiceTitle } from "./invoiceWords";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Read = Pick<typeof db, "select">;

export class PlaceError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
/** Only what is on this property's map right now, in the order it was picked. */
export async function onMap(tx: Read, communityId: string, ids: string[]) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return [];
  const rows = await tx.select({ id: assets.id }).from(assets)
    .where(and(inArray(assets.id, wanted), eq(assets.communityId, communityId), eq(assets.isArchived, false)));
  const found = new Set(rows.map((r) => r.id));
  return wanted.filter((id) => found.has(id));
}
/**
 * Saves where a work order was done. An item that has since left the map is skipped, never refused:
 * nobody should be stopped from finishing a job by the map. Staff get whatever ends up without a place.
 */
export async function placeWork(tx: Tx, item: Pick<HubItem, "id" | "communityId">, place: PlaceBody) {
  const ids = place.whole ? [] : await onMap(tx, item.communityId, place.items);
  await tx.delete(hubItemAssets).where(eq(hubItemAssets.itemId, item.id));
  if (ids.length) await tx.insert(hubItemAssets).values(ids.map((assetId) => ({ itemId: item.id, assetId })));
  return { assetId: ids[0] ?? null, wholeProperty: place.whole };
}
export async function placeInvoice(tx: Tx, invoice: { id: string; communityId: string }, place: PlaceBody) {
  const ids = place.whole ? [] : await onMap(tx, invoice.communityId, place.items);
  await tx.delete(invoiceAssets).where(eq(invoiceAssets.invoiceId, invoice.id));
  if (ids.length) await tx.insert(invoiceAssets).values(ids.map((assetId) => ({ invoiceId: invoice.id, assetId })));
  await tx.update(invoices).set({ wholeProperty: place.whole }).where(eq(invoices.id, invoice.id));
  return ids;
}

export interface Named { id: string; name: string }
/** Map items for many records at once, by record id. Names come from each property's map. */
export async function placesOf(read: Read, kind: "work" | "invoice", rows: { id: string; communityId: string; assetId?: string | null }[]) {
  const result = new Map<string, Named[]>();
  if (!rows.length) return result;
  const ids = rows.map((r) => r.id);
  const links = kind === "work"
    ? await read.select({ id: hubItemAssets.itemId, assetId: hubItemAssets.assetId }).from(hubItemAssets).where(inArray(hubItemAssets.itemId, ids))
    : await read.select({ id: invoiceAssets.invoiceId, assetId: invoiceAssets.assetId }).from(invoiceAssets).where(inArray(invoiceAssets.invoiceId, ids));
  const names = new Map<string, Awaited<ReturnType<typeof namedAssets>>>();
  for (const row of rows) {
    const own = links.filter((l) => l.id === row.id).map((l) => l.assetId);
    // A work order sent from the map is linked even before anyone finishes it.
    const all = [...new Set([...(row.assetId ? [row.assetId] : []), ...own])];
    if (!all.length) continue;
    if (!names.has(row.communityId)) names.set(row.communityId, await namedAssets(read, row.communityId));
    const map = names.get(row.communityId)!;
    result.set(row.id, all.flatMap((id) => { const a = map.get(id); return a ? [{ id, name: a.name }] : []; }));
  }
  return result;
}

const unplacedWork = () => and(
  inArray(hubItems.type, ["service_request", "extra_work"]), inArray(hubItems.status, ["completed", "work_done"]),
  isNull(hubItems.assetId), eq(hubItems.wholeProperty, false),
  sql`not exists(select 1 from hub_item_assets l where l.item_id=${hubItems.id})`,
);
// Imported rows were never asked, so they are not waiting on anyone.
export const unplacedInvoice = () => and(
  isNull(invoices.source), eq(invoices.wholeProperty, false),
  or(isNull(invoices.status), sql`${invoices.status} not in ('draft','void')`),
  sql`not exists(select 1 from invoice_assets l where l.invoice_id=${invoices.id})`,
);
const workRow = {
  item: hubItems, community: communities.name, contractor: companies.name,
  invoice: sql<string | null>`(select f.id from hub_files f where f.item_id=${hubItems.id} and f.kind='invoice_pdf'
    and (${hubItems.reopenedAt} is null or f.created_at>${hubItems.reopenedAt}) order by f.created_at desc limit 1)`,
};
const toWork = ({ item: i, community, contractor, invoice }: { item: HubItem; community: string; contractor: string | null; invoice: string | null }) => ({
  id: i.id, kind: "work_order" as const, communityId: i.communityId, communityName: community, contractor: contractor ?? "Contractor",
  category: i.category as string, title: i.title, on: i.completedOn ?? i.updatedAt.toISOString().slice(0, 10),
  spot: i.locationText, note: [i.description, i.completionNote].filter(Boolean).join("\n") || null,
  pin: i.longitude != null && i.latitude != null ? [i.longitude, i.latitude] as [number, number] : null,
  href: "/synchub/items/" + i.id, pdf: invoice && "/api/synchub/files/" + invoice,
});
const toInvoice = ({ invoice: i, community }: { invoice: typeof invoices.$inferSelect; community: string }) => ({
  id: i.id, kind: "invoice" as const, communityId: i.communityId, communityName: community, contractor: i.contractor,
  category: categoryOf(i), title: invoiceTitle(i), on: i.completionDate, spot: null as string | null, note: i.notes,
  pin: null as [number, number] | null, href: null as string | null, pdf: i.pdfObjectKey ? `/api/app/invoices/${i.id}/pdf` : null,
});

export async function toPlace(a: policy.Actor, countOnly = false) {
  policy.assertCan(policy.canPlaceWork(a), "Staff access required");
  const [[work], [bills]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(hubItems).where(unplacedWork()),
    db.select({ n: sql<number>`count(*)::int` }).from(invoices).where(unplacedInvoice()),
  ]);
  const count = work.n + bills.n;
  if (countOnly) return { count, items: [] };
  const [items, hand] = await Promise.all([
    db.select(workRow).from(hubItems).innerJoin(communities, eq(communities.id, hubItems.communityId))
      .leftJoin(companies, eq(companies.id, hubItems.contractorCompanyId)).where(unplacedWork()).orderBy(desc(hubItems.completedOn)).limit(100),
    db.select({ invoice: invoices, community: communities.name }).from(invoices).innerJoin(communities, eq(communities.id, invoices.communityId))
      .where(unplacedInvoice()).orderBy(desc(invoices.completionDate)).limit(100),
  ]);
  return { count, items: [...items.map(toWork), ...hand.map(toInvoice)].sort((x, y) => y.on.localeCompare(x.on)) };
}

const kinds = z.enum(["work_order", "invoice"]);
/** One record with its current place, so staff can correct a wrong one. */
export async function onePlace(a: policy.Actor, id: string, kind: unknown) {
  policy.assertCan(policy.canPlaceWork(a), "Staff access required");
  if (kinds.parse(kind) === "invoice") {
    const [row] = await db.select({ invoice: invoices, community: communities.name }).from(invoices)
      .innerJoin(communities, eq(communities.id, invoices.communityId)).where(eq(invoices.id, id));
    if (!row) throw new PlaceError(404, "It was removed.");
    const items = (await placesOf(db, "invoice", [row.invoice])).get(id) ?? [];
    return { ...toInvoice(row), place: { items: items.map((x) => x.id), whole: row.invoice.wholeProperty } };
  }
  const [row] = await db.select(workRow).from(hubItems).innerJoin(communities, eq(communities.id, hubItems.communityId))
    .leftJoin(companies, eq(companies.id, hubItems.contractorCompanyId)).where(eq(hubItems.id, id));
  if (!row) throw new PlaceError(404, "It was removed.");
  const items = (await placesOf(db, "work", [row.item])).get(id) ?? [];
  return { ...toWork(row), place: { items: items.map((x) => x.id), whole: row.item.wholeProperty } };
}
export async function savePlace(a: policy.Actor, id: string, input: unknown) {
  policy.assertCan(policy.canPlaceWork(a), "Staff access required");
  const { kind, ...place } = placeBody.extend({ kind: kinds }).parse(input);
  return db.transaction(async (tx) => {
    const table = kind === "invoice" ? invoices : hubItems;
    const [row] = await tx.select({ id: table.id, communityId: table.communityId }).from(table).where(eq(table.id, id)).for("update");
    if (!row) throw new PlaceError(404, "It was removed.");
    if (!place.whole && !(await onMap(tx, row.communityId, place.items)).length)
      throw new PlaceError(400, "Pick something on this property's map, or Whole property.");
    if (kind === "invoice") await placeInvoice(tx, row, place);
    else await tx.update(hubItems).set(await placeWork(tx, row, place)).where(eq(hubItems.id, id));
    return { ok: true };
  });
}
