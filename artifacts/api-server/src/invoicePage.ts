import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { communities, communityMembers, companies, invoices, placeBody, serviceCategoryEnum, type Invoice } from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { getInvoiceById } from "./storage";
import { ObjectStorageService, parseUploadURL } from "./objectStorage";
import { todayInDenver } from "./scheduleDates";
import { workInvoices } from "./synchub/storage";
import { categoryOf, invoiceTitle } from "./invoiceWords";
import { placeInvoice, PlaceError, placesOf } from "./places";

/** The properties this list covers. A property that is not theirs is refused, not left out. */
async function scope(a: policy.Actor, communityId?: string) {
  policy.assertCan(policy.canOpenInvoices(a), "Access denied");
  if (communityId) {
    policy.assertCan(await policy.canAccessCommunity(a, communityId), "Access denied");
    return [communityId];
  }
  if (a.role === "admin") return (await db.select({ id: communities.id }).from(communities)).map((c) => c.id);
  if (a.hoaCommunityId) return [a.hoaCommunityId];
  return (await db.select({ id: communityMembers.communityId }).from(communityMembers).where(eq(communityMembers.userId, a.id))).map((c) => c.id);
}

export async function invoicePage(a: policy.Actor, query: { communityId?: string; assetId?: string }) {
  const ids = await scope(a, query.communityId);
  const manages = policy.canManageInvoices(a);
  const rows = ids.length
    ? await db.select({ invoice: invoices, community: communities.name }).from(invoices)
        .innerJoin(communities, eq(communities.id, invoices.communityId))
        .where(and(
          inArray(invoices.communityId, ids),
          policy.hasFixedInvoiceCompany(a) ? eq(invoices.contractorCompanyId, a.companyId ?? "") : undefined,
          or(isNull(invoices.status), manages ? sql`${invoices.status} <> 'void'` : sql`${invoices.status} not in ('draft','void')`),
          query.assetId ? sql`exists(select 1 from invoice_assets l where l.invoice_id=${invoices.id} and l.asset_id=${query.assetId})` : undefined,
        )).orderBy(desc(invoices.completionDate))
    : [];
  const work = await workInvoices(a, ids, query.assetId);
  const [handPlaces, workPlaces] = await Promise.all([
    placesOf(db, "invoice", rows.map((r) => r.invoice)),
    placesOf(db, "work", work.map((w) => w.item)),
  ]);
  const list = [
    ...work.map(({ item: i, community, file, contractor }) => {
      const items = workPlaces.get(i.id) ?? [];
      return {
        id: i.id, communityId: i.communityId, communityName: community.name, contractor, category: i.category as string, title: i.title,
        invoiceDate: i.completedOn ?? todayInDenver(i.completedAt ?? i.updatedAt), amount: i.priceCents == null ? null : i.priceCents / 100,
        note: i.completionNote, pdf: { name: file.name || "Invoice.pdf", href: "/api/synchub/files/" + file.id },
        work: { href: "/synchub/items/" + i.id, label: "Work order #" + i.number },
        place: { items, whole: i.wholeProperty }, placing: !items.length && !i.wholeProperty, canEdit: false,
      };
    }),
    ...(await Promise.all(rows.map(async ({ invoice: i, community }) => {
      const items = handPlaces.get(i.id) ?? [];
      return {
        id: i.id, communityId: i.communityId, communityName: community, contractor: i.contractor, category: categoryOf(i), title: invoiceTitle(i),
        invoiceDate: i.completionDate, amount: i.cost, note: i.notes,
        pdf: i.pdfObjectKey ? { name: i.pdfName || "Invoice.pdf", href: `/api/app/invoices/${i.id}/pdf` } : null,
        work: null, place: { items, whole: i.wholeProperty }, placing: !i.source && !items.length && !i.wholeProperty,
        // Everything listed for an Account Manager is already theirs, on a property they are on.
        canEdit: a.role === "admin" || (manages && !i.source),
      };
    }))),
  ].sort((x, y) => y.invoiceDate.localeCompare(x.invoiceDate));
  return {
    today: todayInDenver(), invoices: list, canAdd: manages, canPlace: policy.canPlaceWork(a),
    // Account Managers always add for their own company.
    contractors: a.role === "admin"
      ? (await db.select({ name: companies.name }).from(companies).where(and(eq(companies.kind, "contractor"), eq(companies.isActive, true))).orderBy(companies.name)).map((c) => c.name)
      : [],
  };
}

const text = (max: number) => z.string().trim().max(max);
const entry = z.object({
  communityId: z.string().min(1).max(256),
  title: text(120).min(1),
  category: z.enum(serviceCategoryEnum.enumValues),
  invoiceDate: z.iso.date(),
  amount: z.number().min(0).max(100_000_000).nullish(),
  note: text(1000).nullish(),
  contractor: text(120).nullish(),
  pdf: z.object({ url: z.string().min(1).max(4096), name: text(200) }).nullish(),
  place: placeBody.default({ items: [], whole: false }),
});

async function claimPdf(a: policy.Actor, url: string) {
  if (process.env.STRICT_UPLOAD_URL_VALIDATION !== "false" && !parseUploadURL(url).valid) throw new PlaceError(400, "The PDF did not upload. Try again.");
  const storage = new ObjectStorageService();
  const path = await storage.claimObjectForCaller(url, a.id, { owner: a.id, visibility: "private" });
  const [meta] = await (await storage.getObjectEntityFile(path)).getMetadata();
  if (meta.contentType?.split(";")[0].trim().toLowerCase() !== "application/pdf" || !(Number(meta.size) <= 20 * 1024 * 1024))
    throw new PlaceError(400, "PDFs only, up to 20 MB.");
  return path;
}
async function contractorFor(a: policy.Actor, name?: string | null) {
  if (policy.hasFixedInvoiceCompany(a)) {
    const [own] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, a.companyId ?? ""));
    if (!own) throw new PlaceError(403, "Access denied");
    return own;
  }
  if (!name) throw new PlaceError(400, "Say who the invoice is from.");
  const [match] = await db.select({ id: companies.id, name: companies.name }).from(companies)
    .where(and(eq(companies.kind, "contractor"), sql`lower(${companies.name})=lower(${name})`));
  return match ?? { id: null, name };
}
const checkDate = (d: string) => {
  if (d > todayInDenver()) throw new PlaceError(400, "The invoice date can't be in the future.");
};

export async function addInvoice(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canManageInvoices(a), "Access denied");
  const d = entry.parse(input);
  if (a.role !== "admin") policy.assertCan(await policy.managerCanCreateInvoice(a, d.communityId), "Access denied");
  checkDate(d.invoiceDate);
  if (!d.pdf) throw new PlaceError(400, "Attach the PDF.");
  const from = await contractorFor(a, d.contractor);
  const [community] = await db.select({ id: communities.id }).from(communities).where(eq(communities.id, d.communityId));
  if (!community) throw new PlaceError(404, "Property not found");
  const pdfObjectKey = await claimPdf(a, d.pdf.url);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(invoices).values({
      communityId: d.communityId, contractorCompanyId: from.id, contractor: from.name, title: d.title, serviceType: d.title, category: d.category,
      completionDate: d.invoiceDate, cost: d.amount ?? null, notes: d.note || null, pdfObjectKey, pdfName: d.pdf!.name || null, createdBy: a.id,
    }).returning({ id: invoices.id, communityId: invoices.communityId });
    await placeInvoice(tx, row, d.place);
    return { id: row.id };
  });
}
async function editable(a: policy.Actor, id: string): Promise<Invoice> {
  policy.assertCan(policy.canManageInvoices(a), "Access denied");
  const row = await getInvoiceById(id);
  if (!row) throw new PlaceError(404, "That invoice was removed.");
  policy.assertCan(await policy.canEditInvoice(a, row), "Access denied");
  return row;
}
export async function editInvoice(a: policy.Actor, id: string, input: unknown) {
  const row = await editable(a, id);
  const d = entry.omit({ communityId: true }).parse(input);
  checkDate(d.invoiceDate);
  const from = a.role === "admin" && d.contractor ? await contractorFor(a, d.contractor) : null;
  const pdfObjectKey = d.pdf ? await claimPdf(a, d.pdf.url) : undefined;
  return db.transaction(async (tx) => {
    await tx.update(invoices).set({
      title: d.title, category: d.category, completionDate: d.invoiceDate, cost: d.amount ?? null, notes: d.note || null, updatedAt: new Date(),
      // Imported rows keep the service type that reports group by.
      ...(row.source ? {} : { serviceType: d.title }),
      ...(from ? { contractor: from.name, contractorCompanyId: from.id } : {}),
      ...(pdfObjectKey ? { pdfObjectKey, pdfName: d.pdf!.name || null } : {}),
    }).where(eq(invoices.id, id));
    await placeInvoice(tx, row, d.place);
    return { id };
  });
}
export async function removeInvoice(a: policy.Actor, id: string) {
  await editable(a, id);
  await db.delete(invoices).where(eq(invoices.id, id));
  return { ok: true };
}
export async function invoicePdf(a: policy.Actor, id: string) {
  policy.assertCan(policy.canOpenInvoices(a), "Access denied");
  const row = await getInvoiceById(id);
  if (!row?.pdfObjectKey) throw new PlaceError(404, "File not found");
  policy.assertCan((await policy.invoiceReadAccess(a, row)) === "ok" && (row.status !== "draft" || policy.canManageInvoices(a)), "Access denied");
  return { path: row.pdfObjectKey, name: (row.pdfName || "Invoice.pdf").replace(/[^a-zA-Z0-9_. -]/g, "_") };
}
