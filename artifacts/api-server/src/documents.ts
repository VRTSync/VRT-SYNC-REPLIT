import { and, asc, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { communities, communityMembers, driveFiles, driveFolders, users } from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { getObjectAclPolicy } from "./objectAcl";
import { ObjectForbiddenError, ObjectStorageService, parseUploadURL } from "./objectStorage";

export class DocumentError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
const MAX_MB = 50;
const OPENS_IN_BROWSER = /^(application\/pdf|image\/(jpeg|png|webp|gif|heic|heif))$/;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const name = (max: number) => z.string().transform((s) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim()).pipe(z.string().min(1).max(max));
const id = z.string().min(1).max(256);
const newFolder = z.object({ communityId: id, parentId: id.nullish(), name: name(120) });
const newFile = z.object({ communityId: id, folderId: id.nullish(), name: name(200), url: z.string().min(1).max(4096) });
/** `folderId` is where it goes. Null is the top. */
const change = z.object({ name: name(200).optional(), folderId: id.nullable().optional() })
  .refine((d) => d.name !== undefined || d.folderId !== undefined);

async function mayRead(a: policy.Actor, communityId: string) {
  policy.assertCan(policy.canReadDrive(a) && (await policy.canUseCommunityDrive(a, communityId)), "Access denied");
}
async function mayChange(a: policy.Actor, communityId: string) {
  policy.assertCan(policy.canChangeDrive(a) && (await policy.canUseCommunityDrive(a, communityId)), "Access denied");
}

/** Everything the property has, so search and folder counts need no more calls. */
export async function documentsPage(a: policy.Actor, communityId: string) {
  await mayRead(a, communityId);
  const [folders, files] = await Promise.all([
    db.select({ id: driveFolders.id, parentId: driveFolders.parentId, name: driveFolders.name }).from(driveFolders)
      .where(eq(driveFolders.communityId, communityId)).orderBy(asc(driveFolders.name)),
    db.select({ id: driveFiles.id, folderId: driveFiles.folderId, name: driveFiles.name, mime: driveFiles.mimeType, size: driveFiles.sizeBytes, addedOn: driveFiles.createdAt, addedBy: users.displayName })
      .from(driveFiles).leftJoin(users, eq(users.id, driveFiles.uploadedBy)).where(eq(driveFiles.communityId, communityId)),
  ]);
  return {
    folders,
    files: files.map((f) => ({ ...f, addedOn: f.addedOn.toISOString(), href: "/api/app/documents/files/" + encodeURIComponent(f.id) })),
    canEdit: policy.canChangeDrive(a),
  };
}
export async function documentCounts(a: policy.Actor) {
  policy.assertCan(policy.canReadDrive(a), "Access denied");
  const mine = a.hoaCommunityId ? eq(driveFiles.communityId, a.hoaCommunityId)
    : policy.canSeeAllDrives(a) ? undefined
      : inArray(driveFiles.communityId, db.select({ id: communityMembers.communityId }).from(communityMembers).where(eq(communityMembers.userId, a.id)));
  const rows = await db.select({ id: driveFiles.communityId, n: count() }).from(driveFiles).where(mine).groupBy(driveFiles.communityId);
  return { counts: Object.fromEntries(rows.map((r) => [r.id, r.n])) };
}

/** One change at a time per property, so two moves can't put folders inside each other. */
const oneAtATime = (tx: Tx, communityId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"documents:" + communityId}))`);
async function folderIn(tx: Tx, communityId: string, folderId: string) {
  const [folder] = await tx.select().from(driveFolders).where(and(eq(driveFolders.id, folderId), eq(driveFolders.communityId, communityId)));
  if (!folder) throw new DocumentError(404, "That folder was removed.");
  return folder;
}
async function nameIsFree(tx: Tx, communityId: string, parentId: string | null, folderName: string, except?: string) {
  const [taken] = await tx.select({ id: driveFolders.id }).from(driveFolders).where(and(
    eq(driveFolders.communityId, communityId), parentId ? eq(driveFolders.parentId, parentId) : isNull(driveFolders.parentId),
    sql`lower(${driveFolders.name})=lower(${folderName})`, except ? ne(driveFolders.id, except) : undefined,
  )).limit(1);
  if (taken) throw new DocumentError(409, `There is already a folder called ${folderName} here.`);
}
const one = async (kind: typeof driveFolders | typeof driveFiles, rowId: string) => {
  const [row] = await db.select({ communityId: kind.communityId }).from(kind).where(eq(kind.id, rowId));
  if (!row) throw new DocumentError(404, kind === driveFiles ? "That file was removed." : "That folder was removed.");
  return row;
};

export async function addFolder(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canChangeDrive(a), "Access denied");
  const d = newFolder.parse(input);
  await mayChange(a, d.communityId);
  return db.transaction(async (tx) => {
    await oneAtATime(tx, d.communityId);
    const [community] = await tx.select({ id: communities.id }).from(communities).where(eq(communities.id, d.communityId));
    if (!community) throw new DocumentError(404, "Property not found");
    if (d.parentId) await folderIn(tx, d.communityId, d.parentId);
    await nameIsFree(tx, d.communityId, d.parentId ?? null, d.name);
    const [row] = await tx.insert(driveFolders).values({ communityId: d.communityId, parentId: d.parentId ?? null, name: d.name, createdBy: a.id }).returning({ id: driveFolders.id });
    return row;
  });
}
export async function changeFolder(a: policy.Actor, folderId: string, input: unknown) {
  policy.assertCan(policy.canChangeDrive(a), "Access denied");
  const { communityId } = await one(driveFolders, folderId);
  await mayChange(a, communityId);
  const d = change.parse(input);
  return db.transaction(async (tx) => {
    await oneAtATime(tx, communityId);
    const folder = await folderIn(tx, communityId, folderId);
    const parentId = d.folderId === undefined ? folder.parentId : d.folderId;
    // Walk up from the new spot. Meeting this folder on the way means it would sit inside itself.
    const seen = new Set<string>();
    for (let at = d.folderId ?? null; at && !seen.has(at); ) {
      if (at === folderId) throw new DocumentError(400, "A folder can't go inside itself.");
      seen.add(at);
      at = (await folderIn(tx, communityId, at)).parentId;
    }
    const next = d.name ?? folder.name;
    await nameIsFree(tx, communityId, parentId, next, folderId);
    await tx.update(driveFolders).set({ name: next, parentId, updatedAt: new Date() }).where(eq(driveFolders.id, folderId));
    return { id: folderId };
  });
}
export async function removeFolder(a: policy.Actor, folderId: string) {
  policy.assertCan(policy.canChangeDrive(a), "Access denied");
  const { communityId } = await one(driveFolders, folderId);
  await mayChange(a, communityId);
  return db.transaction(async (tx) => {
    await oneAtATime(tx, communityId);
    const [inside] = await tx.select({ id: driveFolders.id }).from(driveFolders).where(eq(driveFolders.parentId, folderId)).limit(1);
    const [file] = await tx.select({ id: driveFiles.id }).from(driveFiles).where(eq(driveFiles.folderId, folderId)).limit(1);
    if (inside || file) throw new DocumentError(409, "This folder still has something in it. Move or delete that first.");
    await tx.delete(driveFolders).where(eq(driveFolders.id, folderId));
    return { ok: true };
  });
}

/**
 * Only a file this person just uploaded and has not used anywhere else. Without this, an address
 * from somewhere else in the app could be added here, then opened or deleted.
 */
async function takeUpload(a: policy.Actor, url: string) {
  if (process.env.STRICT_UPLOAD_URL_VALIDATION !== "false" && !parseUploadURL(url).valid) throw new DocumentError(400, "The file did not upload. Try again.");
  const objects = new ObjectStorageService();
  const path = objects.normalizeObjectEntityPath(url);
  const file = await objects.getObjectEntityFile(path);
  const [meta] = await file.getMetadata();
  const age = Date.now() - new Date(meta.timeCreated ?? 0).getTime();
  if ((await getObjectAclPolicy(file)) || !(age < 24 * 60 * 60 * 1000)) throw new ObjectForbiddenError();
  const size = Number(meta.size);
  if (!(size > 0)) throw new DocumentError(400, "This file is empty.");
  if (size > MAX_MB * 1024 * 1024) throw new DocumentError(400, `Files can be up to ${MAX_MB} MB.`);
  await objects.claimObjectForCaller(url, a.id, { owner: a.id, visibility: "private" });
  return { path, size, mime: meta.contentType?.split(";")[0].trim().toLowerCase().slice(0, 200) || null };
}
export async function addFile(a: policy.Actor, input: unknown) {
  policy.assertCan(policy.canChangeDrive(a), "Access denied");
  const d = newFile.parse(input);
  await mayChange(a, d.communityId);
  const upload = await takeUpload(a, d.url);
  return db.transaction(async (tx) => {
    await oneAtATime(tx, d.communityId);
    const [community] = await tx.select({ id: communities.id }).from(communities).where(eq(communities.id, d.communityId));
    if (!community) throw new DocumentError(404, "Property not found");
    if (d.folderId) await folderIn(tx, d.communityId, d.folderId);
    const [row] = await tx.insert(driveFiles).values({
      communityId: d.communityId, folderId: d.folderId ?? null, name: d.name, fileRef: upload.path, mimeType: upload.mime, sizeBytes: upload.size, uploadedBy: a.id,
    }).returning({ id: driveFiles.id });
    return row;
  });
}
export async function changeFile(a: policy.Actor, fileId: string, input: unknown) {
  policy.assertCan(policy.canChangeDrive(a), "Access denied");
  const { communityId } = await one(driveFiles, fileId);
  await mayChange(a, communityId);
  const d = change.parse(input);
  return db.transaction(async (tx) => {
    await oneAtATime(tx, communityId);
    if (d.folderId) await folderIn(tx, communityId, d.folderId);
    await tx.update(driveFiles).set({ ...(d.name === undefined ? {} : { name: d.name }), ...(d.folderId === undefined ? {} : { folderId: d.folderId }), updatedAt: new Date() }).where(eq(driveFiles.id, fileId));
    return { id: fileId };
  });
}
export async function removeFile(a: policy.Actor, fileId: string) {
  policy.assertCan(policy.canChangeDrive(a), "Access denied");
  const { communityId } = await one(driveFiles, fileId);
  await mayChange(a, communityId);
  const [gone] = await db.delete(driveFiles).where(eq(driveFiles.id, fileId)).returning({ path: driveFiles.fileRef });
  const [shared] = gone ? await db.select({ id: driveFiles.id }).from(driveFiles).where(eq(driveFiles.fileRef, gone.path)).limit(1) : [];
  // The document is off the list already. A leftover stored copy is not worth an error.
  if (gone && !shared) await new ObjectStorageService().deleteObject(gone.path).catch((e) => console.error("Document storage cleanup failed:", e));
  return { ok: true };
}
export async function openFile(a: policy.Actor, fileId: string) {
  policy.assertCan(policy.canReadDrive(a), "Access denied");
  const [f] = await db.select().from(driveFiles).where(eq(driveFiles.id, fileId));
  if (!f) throw new DocumentError(404, "That file was removed.");
  await mayRead(a, f.communityId);
  return { path: f.fileRef, name: f.name, inBrowser: OPENS_IN_BROWSER.test(f.mimeType ?? "") };
}
