import { z } from "zod/v4";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import {
  assets,
  assetTypes,
  assetProperties,
  communities,
  companies,
  users,
  mapPrintNotes as printNotes,
  mapSuggestions as suggestions,
} from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import * as storage from "./storage";
import { activeAsset } from "./mapItems";
import { buildCommunityAclPolicy } from "./objectAcl";
import { ObjectStorageService, parseUploadURL } from "./objectStorage";

export class MapError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const id = z.string().trim().min(1).max(256);
const snow = z.object({ steps: z.array(z.object({ assetId: id, when: z.string().max(60).nullable() })).max(100) });
export async function snowOrder(a: policy.Actor, communityId: string, input: unknown) {
  policy.assertCan(policy.managesMap(a), "Access denied");
  const { steps } = snow.parse(input);
  return db.transaction(async (tx) => {
    const [property] = await tx
      .select({ id: communities.id })
      .from(communities)
      .where(eq(communities.id, communityId))
      .for("update");
    if (!property) throw new MapError(404, "Property not found");
    const rows = await tx
      .select({ id: assets.id, archived: assets.isArchived })
      .from(assets)
      .innerJoin(assetTypes, eq(assets.assetType, assetTypes.key))
      .where(and(eq(assets.communityId, communityId), eq(assetTypes.layerKey, "snow")))
      .for("share");
    const allowed = new Set(rows.filter((r) => !r.archived).map((r) => r.id));
    if (steps.some((s) => !allowed.delete(s.assetId)))
      throw new MapError(400, "Choose each snow item here only once.");
    await tx.delete(assetProperties).where(
      and(
        inArray(
          assetProperties.assetId,
          rows.map((r) => r.id),
        ),
        inArray(assetProperties.key, ["clearOrder", "clearWhen"]),
      ),
    );
    if (steps.length)
      await tx
        .insert(assetProperties)
        .values(
          steps.flatMap(({ assetId, when }, i) => [
            { assetId, key: "clearOrder", value: String(i + 1) },
            ...(when == null ? [] : [{ assetId, key: "clearWhen", value: when }]),
          ]),
        );
    return { steps };
  });
}

const suggestion = z
  .object({
    kind: z.enum(["missing", "moved", "gone", "details"]),
    clientKey: id.max(64),
    assetId: id.nullish(),
    assetType: id.nullish(),
    itemName: z.string().trim().nullish(),
    latitude: z.number().min(-90).max(90).nullish(),
    longitude: z.number().min(-180).max(180).nullish(),
    note: z.string().max(1000).nullish(),
    uploadURL: z.string().max(8192).nullish(),
    photoPath: z.never().optional(),
  })
  .refine(
    (s) =>
      (s.latitude == null) === (s.longitude == null) &&
      (!["missing", "moved"].includes(s.kind) || s.latitude != null) &&
      (s.kind === "missing" ? !!s.assetType && !s.assetId : !!s.assetId),
  );

export async function suggest(a: policy.Actor, communityId: string, input: unknown) {
  policy.assertCan(await policy.canSuggestMap(a, communityId), "Access denied");
  const s = suggestion.parse(input);
  return db.transaction(async (tx) => {
    // Serialize all retries and quota checks for the same sender, even across properties.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('map_suggestions'), hashtext(${a.id}))`);
    const sender = eq(suggestions.createdBy, a.id);
    const [previous] = await tx
      .select()
      .from(suggestions)
      .where(and(sender, eq(suggestions.clientKey, s.clientKey)));
    if (previous) {
      if (previous.communityId !== communityId) throw new MapError(409, "That key was already used.");
      return { created: false, row: previous };
    }
    const [property] = await tx
      .select({ name: communities.name })
      .from(communities)
      .where(eq(communities.id, communityId))
      .for("key share");
    if (!property) throw new MapError(404, "Property not found");
    const [quota] = await tx
      .select({ n: count() })
      .from(suggestions)
      .where(and(sender, eq(suggestions.communityId, communityId), eq(suggestions.status, "open")));
    if (quota.n >= 20) throw new MapError(429, "You have 20 suggestions waiting. Staff will get to those first.");
    const asset = s.assetId ? await activeAsset(tx, communityId, s.assetId) : null;
    if (s.assetId && !asset) throw new MapError(400, "That item isn't on this property's map.");
    if (!asset && s.assetType && s.assetType !== "other") {
      const [type] = await tx
        .select({ key: assetTypes.key })
        .from(assetTypes)
        .where(eq(assetTypes.key, s.assetType));
      if (!type) throw new MapError(400, "Choose a valid map item type.");
    }
    let photoPath = null;
    if (s.uploadURL != null) {
      if (!s.uploadURL.startsWith("https://storage.googleapis.com/") || !parseUploadURL(s.uploadURL).valid)
        throw new MapError(400, "Invalid photo upload.");
      photoPath = await new ObjectStorageService().claimObjectForCaller(
        s.uploadURL,
        a.id,
        buildCommunityAclPolicy(a.id, communityId),
      );
    }
    const [row] = await tx
      .insert(suggestions)
      .values({
        communityId,
        createdBy: a.id,
        clientKey: s.clientKey,
        kind: s.kind,
        assetId: asset?.id,
        itemName: asset?.name ?? s.itemName,
        assetType: asset?.type ?? s.assetType,
        latitude: s.latitude,
        longitude: s.longitude,
        note: s.note,
        photoPath,
      })
      .returning();
    const recipients = await tx.select({ id: users.id }).from(users).where(policy.mapAlertRecipients());
    for (const recipient of recipients)
      await storage.createNotification(
        {
          communityId,
          recipientUserId: recipient.id,
          type: "map.suggestion",
          title: `Map suggestion at ${property.name}`,
          body: row.itemName || "A map suggestion is ready for review.",
        },
        tx,
      );
    return { created: true, row };
  });
}

export async function mine(a: policy.Actor, communityId: string) {
  policy.assertCan(await policy.canUseCommunityMapData(a, communityId), "Access denied");
  return db
    .select()
    .from(suggestions)
    .where(and(eq(suggestions.communityId, communityId), eq(suggestions.createdBy, a.id)))
    .orderBy(desc(suggestions.createdAt), desc(suggestions.id))
    .limit(20);
}
export async function review(a: policy.Actor, communityId: string, filter: unknown) {
  policy.assertCan(policy.managesMap(a), "Access denied");
  const status = z.enum(["open", "fixed", "declined"]).optional().parse(filter);
  const rows = await db
    .select({ row: suggestions, name: users.displayName, role: users.role, company: companies.name })
    .from(suggestions)
    .innerJoin(users, eq(users.id, suggestions.createdBy))
    .leftJoin(companies, eq(companies.id, users.companyId))
    .where(and(eq(suggestions.communityId, communityId), status ? eq(suggestions.status, status) : undefined))
    .orderBy(desc(suggestions.createdAt), desc(suggestions.id));
  return rows.map(({ row, ...sender }) => ({ ...row, sender }));
}
const decision = z
  .object({ status: z.enum(["fixed", "declined"]), reason: z.string().trim().max(500).nullish() })
  .refine((d) => d.status !== "declined" || !!d.reason);
export async function decide(a: policy.Actor, suggestionId: string, input: unknown) {
  policy.assertCan(policy.managesMap(a), "Access denied");
  const d = decision.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(suggestions)
      .set({ ...d, decidedBy: a.id, decidedAt: new Date() })
      .where(and(eq(suggestions.id, suggestionId), eq(suggestions.status, "open")))
      .returning();
    if (!row) {
      const [exists] = await tx
        .select({ id: suggestions.id })
        .from(suggestions)
        .where(eq(suggestions.id, suggestionId));
      throw exists ? new MapError(409, "Already decided.") : new MapError(404, "Suggestion not found.");
    }
    await storage.createNotification(
      {
        communityId: row.communityId,
        recipientUserId: row.createdBy,
        type: `map.suggestion_${d.status}`,
        title: d.status === "fixed" ? "Your map suggestion was made" : "Your map suggestion was not made",
        body: row.reason || row.itemName || "Staff reviewed your suggestion.",
      },
      tx,
    );
    return row;
  });
}

const printMap = z.enum(["property", "water", "trees", "snow", "work"]);
const words = z.object({ callout: z.string().trim().max(120), notes: z.string().trim().max(600) });
/** The saved words for each printed map. A map nobody has changed is left out, and the page uses its own. */
export async function printWords(a: policy.Actor, communityId: string) {
  policy.assertCan(await policy.canUseCommunityMapData(a, communityId), "Access denied");
  const rows = await db.select().from(printNotes).where(eq(printNotes.communityId, communityId));
  return {
    canSave: await policy.canSavePrintNotes(a, communityId),
    maps: Object.fromEntries(rows.map((r) => [r.map, { callout: r.callout, notes: r.notes }])),
  };
}
export async function savePrintWords(a: policy.Actor, communityId: string, map: unknown, input: unknown) {
  policy.assertCan(await policy.canSavePrintNotes(a, communityId), "Access denied");
  const key = printMap.parse(map),
    saved = { ...words.parse(input), updatedBy: a.id, updatedAt: new Date() };
  const [property] = await db.select({ id: communities.id }).from(communities).where(eq(communities.id, communityId));
  if (!property) throw new MapError(404, "Property not found");
  await db
    .insert(printNotes)
    .values({ communityId, map: key, ...saved })
    .onConflictDoUpdate({ target: [printNotes.communityId, printNotes.map], set: saved });
  return { callout: saved.callout, notes: saved.notes };
}
