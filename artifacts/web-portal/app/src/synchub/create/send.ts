import { uploadToStorage, type PendingPhoto } from "../../schedule/api";
import { createItem } from "../api";
import { cents, type Draft } from "./validate";

// Each attachment's UUID survives edits and retries for this draft only.
export async function uploadFiles(
  photos: PendingPhoto[],
  pdf: PendingPhoto | null,
  urls: Map<string, string>,
  progress: (message: string) => void,
  upload = uploadToStorage,
) {
  async function one({ key, file }: PendingPhoto) {
    if (!urls.has(key)) urls.set(key, await upload(file));
    return { uploadURL: urls.get(key)!, idempotencyKey: key, fileName: file.name };
  }
  const batch = [];
  for (const p of photos) {
    progress(`Uploading photos ${batch.length + 1} of ${photos.length}…`);
    batch.push(await one(p));
  }
  if (pdf) progress("Uploading PDF…");
  return { photos: batch, quotePdf: pdf ? await one(pdf) : undefined };
}
export async function send(
  id: string,
  d: Draft,
  am: boolean,
  clientKey: string,
  urls: Map<string, string>,
  progress: (s: string) => void,
  followUpOfItemId?: string,
) {
  const priced = am && d.type === "extra_work";
  const files = await uploadFiles(d.photos, priced ? d.pdf : null, urls, progress);
  progress("Sending…");
  return createItem(id, {
    type: d.type,
    category: d.category,
    title: d.title.trim(),
    description: d.description.trim() || undefined,
    location: d.location ?? undefined,
    assetId: d.asset?.id,
    locationText:
      d.asset?.name === d.locationText && (d.locationText.trim().length < 3 || d.locationText.length > 200)
        ? undefined
        : d.locationText.trim() || undefined,
    requireCompletionPhoto: d.requireCompletionPhoto,
    safety: !am && d.safety,
    routeTo: am ? "auto" : d.routeTo,
    priceCents: priced ? cents(d.price) : undefined,
    clientKey,
    followUpOfItemId,
    ...files,
  });
}
