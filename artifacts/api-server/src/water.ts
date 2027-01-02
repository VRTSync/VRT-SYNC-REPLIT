import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { communities, communityMembers, hubItems, waterBills, waterMeters, waterNotes } from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { PlaceError } from "./places";
import { todayInDenver } from "./scheduleDates";

const GALLONS = { gal: 1, kgal: 1000, ccf: 748.052 } as const;
const DAY = 864e5;
const at = (iso: string) => Date.parse(iso + "T00:00:00Z") / DAY;
type Spread = { gallons: number; cents: number; priced: boolean; days: Set<number> };
type BillDays = { startOn: string; endOn: string; gallons: number; costCents: number | null };

/** Bills rarely start on the first, so each one is spread evenly over its days and counted by month. */
export function spread(bills: BillDays[]) {
  const months = new Map<string, Spread>();
  for (const b of bills) {
    const from = at(b.startOn),
      days = at(b.endOn) - from + 1;
    for (let d = from; d < from + days; d++) {
      const month = new Date(d * DAY).toISOString().slice(0, 7);
      const m = months.get(month) ?? { gallons: 0, cents: 0, priced: true, days: new Set<number>() };
      m.gallons += b.gallons / days;
      if (b.costCents === null) m.priced = false;
      else m.cents += b.costCents / days;
      m.days.add(d);
      months.set(month, m);
    }
  }
  return Object.fromEntries([...months].map(([month, m]) => {
    const [y, n] = month.split("-").map(Number);
    return [month, {
      gallons: Math.round(m.gallons),
      cost: m.priced ? Math.round(m.cents) / 100 : null,
      full: m.days.size === new Date(Date.UTC(y, n, 0)).getUTCDate(),
    }];
  }));
}

export async function waterPage(a: policy.Actor, communityId: string | undefined) {
  if (!communityId) throw new PlaceError(400, "Choose a property.");
  policy.assertCan(await policy.canReadWater(a, communityId), "Access denied");
  const meters = await db.select().from(waterMeters).where(eq(waterMeters.communityId, communityId)).orderBy(waterMeters.name);
  const ids = meters.map((m) => m.id);
  const [bills, notes] = ids.length
    ? await Promise.all([
        db.select().from(waterBills).where(inArray(waterBills.meterId, ids)).orderBy(waterBills.startOn),
        db.select({
          meterId: waterNotes.meterId, month: waterNotes.month, text: waterNotes.text,
          item: { id: hubItems.id, number: hubItems.number, status: hubItems.status },
        }).from(waterNotes).leftJoin(hubItems, eq(hubItems.id, waterNotes.itemId)).where(inArray(waterNotes.meterId, ids)),
      ])
    : [[], []];
  const edit = policy.canEditWater(a);
  return {
    today: todayInDenver(),
    can: { edit, work: policy.canHaveWaterChecked(a) },
    meters: meters.map((m) => ({
      id: m.id, name: m.name, number: m.number, unit: m.unit,
      months: spread(bills.filter((b) => b.meterId === m.id)),
    })),
    notes: notes.map((n) => {
      // Work that was called off never answered the question, so the month can be checked again.
      const work = n.item && !["cancelled", "declined"].includes(n.item.status) ? n.item : null;
      return {
        meterId: n.meterId, month: n.month, text: n.text,
        work: work && { id: work.id, number: work.number, open: !["completed", "handled_outside"].includes(work.status) },
      };
    }).filter((n) => n.text || n.work),
    bills: edit ? bills.map((b) => ({ id: b.id, meterId: b.meterId, from: b.startOn, to: b.endOn, gallons: b.gallons, cost: b.costCents === null ? null : b.costCents / 100, source: b.source })) : [],
  };
}
/** Every property a Property Manager has with bills, for the Dashboard. The page decides what is unusual, the same way Water does. */
export async function waterForAll(a: policy.Actor) {
  policy.assertCan(a.role === "property_manager", "Access denied");
  const mine = await db.selectDistinct({ id: communities.id, name: communities.name }).from(communities)
    .innerJoin(communityMembers, and(eq(communityMembers.communityId, communities.id), eq(communityMembers.userId, a.id)))
    .innerJoin(waterMeters, eq(waterMeters.communityId, communities.id)).orderBy(communities.name);
  return { properties: await Promise.all(mine.map(async (c) => ({ ...c, ...(await waterPage(a, c.id)) }))) };
}
/** The property's months for the phone app, whose box shows one number a month. */
export async function waterByMonth(communityId: string) {
  const bills = await db.select({ meterId: waterBills.meterId, startOn: waterBills.startOn, endOn: waterBills.endOn, gallons: waterBills.gallons, costCents: waterBills.costCents })
    .from(waterBills).innerJoin(waterMeters, eq(waterMeters.id, waterBills.meterId)).where(eq(waterMeters.communityId, communityId));
  return Object.entries(spread(bills)).sort(([a], [b]) => b.localeCompare(a))
    .map(([month, m]) => ({ month: Number(month.slice(5)), year: Number(month.slice(0, 4)), usage_amount: m.gallons, unit: "gallons", notes: null }));
}

const day = z.iso.date();
const entry = z.object({
  communityId: z.string().min(1).max(256),
  unit: z.enum(["gal", "kgal", "ccf"]),
  bills: z.array(z.object({
    meter: z.string().trim().min(1).max(60),
    from: day,
    to: day,
    amount: z.number().min(0).max(1e10),
    cost: z.number().min(0).max(1e7).nullish(),
    source: z.enum(["Pasted", "Typed"]),
  })).min(1).max(1000),
});
type Period = { from: string; to: string };
/** One bill may start on the day the last one ended. Anything more is the same water counted twice. */
export const overlaps = (x: Period, y: Period) => (x.from < y.to && x.to > y.from) || (x.from === y.from && x.to === y.to);

export async function addBills(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canEditWater(a), "Access denied");
  const d = entry.parse(input),
    today = todayInDenver();
  return db.transaction(async (tx) => {
    const [community] = await tx.select({ id: communities.id }).from(communities).where(eq(communities.id, d.communityId));
    if (!community) throw new PlaceError(404, "Property not found");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('water'), hashtext(${d.communityId}))`);
    const meters = await tx.select().from(waterMeters).where(eq(waterMeters.communityId, d.communityId));
    const taken = new Map<string, Period[]>();
    if (meters.length)
      for (const b of await tx.select().from(waterBills).where(inArray(waterBills.meterId, meters.map((m) => m.id))))
        taken.set(b.meterId, [...(taken.get(b.meterId) ?? []), { from: b.startOn, to: b.endOn }]);
    const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
    const rows = [];
    for (const [i, b] of d.bills.entries()) {
      const bad = (why: string) => new PlaceError(400, `Line ${i + 1}: ${why}`);
      if (b.to < b.from) throw bad("the end is before the start.");
      if (b.to > today) throw bad("that date hasn't come yet.");
      if (b.from < "2000-01-01" || at(b.to) - at(b.from) > 400) throw bad("check the dates.");
      let meter = meters.find((m) => same(m.number, b.meter)) ?? meters.find((m) => same(m.name, b.meter));
      if (!meter) {
        [meter] = await tx.insert(waterMeters).values({ communityId: d.communityId, number: b.meter, name: "Meter " + b.meter, unit: d.unit }).returning();
        meters.push(meter);
      }
      const used = taken.get(meter.id) ?? [];
      if (used.some((u) => overlaps(u, b))) throw bad("those dates are already on another bill for this meter.");
      taken.set(meter.id, [...used, b]);
      rows.push({ meterId: meter.id, startOn: b.from, endOn: b.to, gallons: Math.round(b.amount * GALLONS[d.unit]), costCents: b.cost == null ? null : Math.round(b.cost * 100), source: b.source, createdBy: a.id });
    }
    await tx.insert(waterBills).values(rows);
    await tx.update(waterMeters).set({ unit: d.unit }).where(inArray(waterMeters.id, [...new Set(rows.map((r) => r.meterId))]));
    return { saved: rows.length };
  });
}
export async function removeBill(a: policy.Actor, id: string) {
  policy.assertCan(policy.canEditWater(a), "Access denied");
  return db.transaction(async (tx) => {
    const [bill] = await tx.delete(waterBills).where(eq(waterBills.id, id)).returning({ meterId: waterBills.meterId });
    if (!bill) throw new PlaceError(404, "That bill was already deleted.");
    // A meter exists only through its bills, so a mistyped number leaves with its last one.
    const [left] = await tx.select({ id: waterBills.id }).from(waterBills).where(eq(waterBills.meterId, bill.meterId)).limit(1);
    if (!left) await tx.delete(waterMeters).where(eq(waterMeters.id, bill.meterId));
    return { ok: true };
  });
}
export async function nameMeter(a: policy.Actor, id: string, input: unknown) {
  policy.assertCan(policy.canEditWater(a), "Access denied");
  const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(input);
  const [meter] = await db.update(waterMeters).set({ name }).where(eq(waterMeters.id, id)).returning({ id: waterMeters.id });
  if (!meter) throw new PlaceError(404, "Meter not found");
  return { ok: true };
}
const which = { meterId: z.string().min(1).max(256), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) };
async function meterFor(a: policy.Actor, id: string) {
  const [meter] = await db.select().from(waterMeters).where(eq(waterMeters.id, id));
  if (!meter || !(await policy.canReadWater(a, meter.communityId))) throw new PlaceError(404, "Meter not found");
  return meter;
}
/** Staff can say why a month was high. Everyone on the property reads it. */
export async function explain(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canEditWater(a), "Access denied");
  const d = z.object({ ...which, text: z.string().trim().min(1).max(200).nullable() }).parse(input);
  await meterFor(a, d.meterId);
  const value = { text: d.text, updatedBy: a.id, updatedAt: new Date() };
  await db.insert(waterNotes).values({ meterId: d.meterId, month: d.month, ...value }).onConflictDoUpdate({ target: [waterNotes.meterId, waterNotes.month], set: value });
  return { ok: true };
}
/** Remembers which work order is checking a month, so nobody sends a second one. */
export async function checking(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canHaveWaterChecked(a), "Access denied");
  const d = z.object({ ...which, itemId: z.string().min(1).max(256) }).parse(input);
  const meter = await meterFor(a, d.meterId);
  // Only the person who just sent the work order can tie it to a month.
  const [item] = await db.select({ id: hubItems.id }).from(hubItems)
    .where(and(eq(hubItems.id, d.itemId), eq(hubItems.communityId, meter.communityId), eq(hubItems.createdBy, a.id)));
  if (!item) throw new PlaceError(404, "Work order not found");
  const [busy] = await db.select({ status: hubItems.status, itemId: hubItems.id }).from(waterNotes).innerJoin(hubItems, eq(hubItems.id, waterNotes.itemId))
    .where(and(eq(waterNotes.meterId, d.meterId), eq(waterNotes.month, d.month)));
  if (busy && busy.itemId !== item.id && !["cancelled", "declined"].includes(busy.status)) return { ok: true };
  const value = { itemId: item.id, updatedBy: a.id, updatedAt: new Date() };
  await db.insert(waterNotes).values({ meterId: d.meterId, month: d.month, ...value }).onConflictDoUpdate({ target: [waterNotes.meterId, waterNotes.month], set: value });
  return { ok: true };
}
