import { and, eq, count } from "drizzle-orm";
import { hubFiles, type HubItem, type HubFile, type HubUpload } from "@workspace/db";
import type { db } from "../db";
import type { Actor } from "../policy";
import { ObjectStorageService, parseUploadURL, ObjectForbiddenError, ObjectNotFoundError } from "../objectStorage";
import { SyncHubError } from "./errors";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function attachHubFile(
  tx: Tx,
  item: HubItem,
  kind: HubFile["kind"],
  input: HubUpload,
  actor: Actor,
  extra: Partial<Pick<HubFile, "messageId" | "overrideId" | "priceRound">> = {},
) {
  const { uploadURL, idempotencyKey } = input;
  if (process.env.STRICT_UPLOAD_URL_VALIDATION !== "false" && !parseUploadURL(uploadURL).valid)
    throw new SyncHubError(400, "Invalid upload URL", { code: "INVALID_UPLOAD_URL" });
  const [old] = await tx
    .select()
    .from(hubFiles)
    .where(and(eq(hubFiles.itemId, item.id), eq(hubFiles.idempotencyKey, idempotencyKey)));
  if (old) {
    if (
      old.kind !== kind ||
      old.uploadedBy !== actor.id ||
      old.priceRound !== (extra.priceRound ?? null) ||
      old.overrideId !== (extra.overrideId ?? null) ||
      old.messageId !== (extra.messageId ?? null) ||
      (["invoice_pdf", "completion_photo"].includes(kind) && item.reopenedAt && old.createdAt <= item.reopenedAt)
    )
      throw new SyncHubError(400, "Use a new upload key for this file.");
    return old;
  }
  if (kind === "item_photo") {
    const [row] = await tx
      .select({ n: count() })
      .from(hubFiles)
      .where(and(eq(hubFiles.itemId, item.id), eq(hubFiles.kind, kind)));
    if (row.n >= 30) throw new SyncHubError(400, "At most 30 photos per item.");
  }
  const storage = new ObjectStorageService();
  try {
    const objectPath = await storage.claimObjectForCaller(uploadURL, actor.id, {
      owner: actor.id,
      visibility: "private",
    });
    const [meta] = await (await storage.getObjectEntityFile(objectPath)).getMetadata();
    const contentType = meta.contentType?.split(";")[0].trim().toLowerCase() ?? "";
    const photo = kind.endsWith("_photo");
    if (photo && !["image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"].includes(contentType))
      throw new SyncHubError(400, "Photos must be JPG, PNG or HEIC.");
    if (!photo && (contentType !== "application/pdf" || !(Number(meta.size) <= 20 * 1024 * 1024)))
      throw new SyncHubError(400, "PDFs only, up to 20 MB.");
    const [file] = await tx
      .insert(hubFiles)
      .values({
        itemId: item.id,
        kind,
        objectPath,
        contentType,
        fileName: photo ? null : input.fileName,
        uploadedBy: actor.id,
        idempotencyKey,
        ...extra,
        createdAt: new Date(),
      })
      .returning();
    return file;
  } catch (e) {
    if (e instanceof ObjectForbiddenError) throw new SyncHubError(403, e.message);
    if (e instanceof ObjectNotFoundError) throw new SyncHubError(400, "Upload not found.");
    throw e;
  }
}
