import { z } from "zod/v4";
const text = (min = 1, max = 2000) => z.string().trim().min(min).max(max);
const id = text(1, 256),
  note = text(3),
  priceCents = z.int().min(1).max(10000000),
  version = z.int().positive(),
  round = z.int().nonnegative();
const upload = z.object({
  uploadURL: text(1, 8192),
  idempotencyKey: text(1, 64),
  fileName: text(1, 255).optional(),
});
const photos = z.array(upload).max(10).default([]),
  quotePdf = upload.nullish();
export type HubUpload = z.infer<typeof upload>;
export const hubCategory = z.enum([
  "landscape",
  "irrigation",
  "tree",
  "snow",
  "buildings",
  "pavement",
  "amenities",
  "site",
]);
/** Where finished work happened. Neither one is fine: VRTSync staff place it later. */
export const placeBody = z.object({ items: z.array(id).max(20).default([]), whole: z.boolean().default(false) });
export type PlaceBody = z.infer<typeof placeBody>;
export const hubCreate = z
  .object({
    type: z.enum(["service_request", "extra_work"]),
    category: hubCategory,
    title: text(1, 120),
    description: text(0, 4000).nullish(),
    safety: z.boolean().default(false),
    location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish(),
    assetId: id.nullish(),
    locationText: text(3, 200).nullish(),
    requireCompletionPhoto: z.boolean().default(true),
    routeTo: id.default("auto"),
    priceCents: priceCents.nullish(),
    quotePdf,
    photos,
    followUpOfItemId: id.nullish(),
    clientKey: id,
  })
  .refine((x) => x.location || x.locationText || x.assetId, "Where is the work?");
export const hubAnswer = z
  .object({ answer: z.enum(["confirm", "wrong"]), note: note.optional() })
  .refine((x) => x.answer === "confirm" || (x.note?.length ?? 0) >= 10);
// Discriminator supplied by the route, never the client. Each object strips unrelated fields.
const body = <K extends string, S extends z.ZodRawShape>(key: K, fields: S) =>
  z.object({ key: z.literal(key), version, ...fields });
export const hubChange = z.discriminatedUnion("key", [
  body("route", { companyId: id, note: note.optional() }),
  body("reroute", { companyId: id, reason: text(10), confirmAfterAcceptance: z.boolean().optional() }),
  body("not_ours", { reason: z.enum(["not_in_contract", "wrong_property", "already_reported", "other"]), note }),
  body("handled_outside", {
    reason: z.enum(["no_contractor", "urgent", "board_picked", "cheaper", "other"]),
    vendor: text(2, 120),
    note,
    doneOn: z.iso.date().optional(),
    photos,
    pdf: upload.nullish(),
  }),
  body("acknowledge", {
    plannedDate: z.iso.date().nullish(),
    crewUserId: id.nullish(),
    crewInstructions: text().optional(),
    note: note.optional(),
  }),
  body("plan", { note: note.optional(), plannedDate: z.iso.date().nullable() }),
  body("assign_crew", { crewUserId: id.nullable(), instructions: text().optional() }),
  body("send_price", { included: text().optional(), priceCents, reason: text(10).optional(), quotePdf }),
  body("screen", { round, rec: z.enum(["approve", "none", "decline"]), note: note.optional() }),
  body("approve", { round, note: note.optional() }),
  body("decline", { round, mode: z.enum(["close", "revise"]), note: note.optional() }),
  body("override", {
    round,
    action: z.enum(["approve", "decline"]),
    authorizedByUserId: id,
    authorizedVia: z.enum(["phone", "email", "in_person", "meeting_minutes"]),
    authorizedAt: z.iso.datetime({ offset: true }),
    reason: text(20),
    proof: upload.nullish(),
    confirm: z.literal(true),
  }),
  body("crew_done", { completedOn: z.iso.date(), note: note.optional(), photos, place: placeBody.nullish() }),
  body("complete", {
    completedOn: z.iso.date().optional(),
    note: note.optional(),
    photos,
    invoicePdf: upload.nullish(),
    place: placeBody.nullish(),
  }),
  body("reopen", { reason: z.enum(["not_done", "not_right", "damage", "came_back", "other"]), note, photos }),
  body("cancel", {
    reason: z.enum(["no_longer_needed", "duplicate", "mistake", "other"]),
    note,
    confirmAcknowledged: z.boolean().optional(),
  }),
  body("add_item_photos", { photos: z.array(upload).min(1).max(10) }),
]);
export type HubChange = z.infer<typeof hubChange>;
