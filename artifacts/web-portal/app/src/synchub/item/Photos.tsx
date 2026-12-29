import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api";
import { Section } from "../../ui/Section";
import { newPending, uploadToStorage } from "../../schedule/api";
import { addItemPhotos, getItem, filePath, type HubItem, type HubPhoto } from "../api";
import { eventTime } from "../model";
export function Thumbnails({ photos, open }: { photos: HubPhoto[]; open: (p: HubPhoto) => void }) {
  return (
    <div className="ib-photos">
      {photos.map((p) => (
        <button key={p.fileId} data-testid={"photo-" + p.fileId} onClick={() => open(p)}>
          <img alt="Work order photo" src={filePath(p.fileId)} />
          <span>
            <b>{p.by}</b>
            {eventTime(p.at)}
          </span>
        </button>
      ))}
    </div>
  );
}
export function Photos({ item, open }: { item: HubItem; open: (p: HubPhoto) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, set] = useState(""),
    [error, show] = useState("");
  const cache = useQueryClient();
  const { id, version } = item;
  async function upload(files: File[]) {
    if (!files.length || version === null || progress) return;
    show("");
    const photos = [];
    try {
      for (const { file, key } of newPending(files)) {
        set(`Uploading ${photos.length + 1} of ${files.length}…`);
        photos.push({ uploadURL: await uploadToStorage(file), idempotencyKey: key });
      }
      try {
        await addItemPhotos(id, version, photos);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        const fresh = await getItem(id);
        cache.setQueryData(["synchub", "item", id], fresh);
        if (!fresh.canAddItemPhotos || fresh.version === null) throw e;
        await addItemPhotos(id, fresh.version, photos);
      }
      await Promise.all(
        [["item", id], ["history", id], ["list"]].map((key) =>
          cache.invalidateQueries({ queryKey: ["synchub", ...key] }),
        ),
      );
    } catch (e) {
      show(
        e instanceof ApiError && e.status >= 400 && e.status < 500 && e.data
          ? e.message
          : "A photo didn't upload. Nothing was saved. Try again.",
      );
    } finally {
      set("");
    }
  }
  const group = (kind: string, label: string) => {
    const photos = item.photos.filter((p) => p.kind === kind);
    return photos.length ? (
      <>
        <h3>{label}</h3>
        <Thumbnails photos={photos} open={open} />
      </>
    ) : null;
  };
  if (!item.photos.length && !item.canAddItemPhotos) return null;
  return (
    <Section
      className={item.photos.length || progress || error ? undefined : "ib-bare"}
      title="Photos"
      icon="upload"
      count={item.photos.length}
      data-testid="photos"
      action={
        item.canAddItemPhotos && (
          <>
            <button
              className="linkbtn"
              data-testid="add-photos"
              disabled={!!progress}
              onClick={() => input.current?.click()}
            >
              + Add photos
            </button>
            <input
              ref={input}
              data-testid="photo-input"
              hidden
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                void upload(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </>
        )
      }
    >
      {progress && <p role="status">{progress}</p>}
      {error && <p role="alert">{error}</p>}
      {group("item_photo", "With the request")}
      {(item.completion || item.photos.some((p) => p.kind === "completion_photo")) &&
        group("completion_photo", "Completion")}
    </Section>
  );
}
