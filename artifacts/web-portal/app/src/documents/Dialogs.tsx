import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import Modal from "../contractEditor/Modal";
import { Icon } from "../shell/icons";
import { pathTo, type Doc, type Drive, type Folder } from "./model";

export type Target = { type: "folder"; item: Folder } | { type: "file"; item: Doc };
export type Asking = { do: "new" } | { do: "rename" | "move" | "remove"; target: Target };

export function Dialogs({ ask, drive, communityId, folderId, close, done }: {
  ask: Asking;
  drive: Drive;
  communityId: string;
  folderId: string | null;
  close: () => void;
  done: (text: string) => void;
}) {
  const client = useQueryClient();
  const target = ask.do === "new" ? null : ask.target;
  // The ending stays put, so a renamed file still opens.
  const ending = target?.type === "file" ? (target.item.name.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? "") : "";
  const [name, setName] = useState(target ? target.item.name.slice(0, target.item.name.length - ending.length) : "");
  const start = target?.type === "file" ? target.item.folderId : target?.type === "folder" ? target.item.parentId : null;
  const [to, setTo] = useState<string | null>(start);
  const url = target ? `/api/app/documents/${target.type}s/${encodeURIComponent(target.item.id)}` : "/api/app/documents/folders";
  const save = useMutation({
    mutationFn: () =>
      ask.do === "new"
        ? api(url, { method: "POST", body: { communityId, parentId: folderId, name: name.trim() } })
        : ask.do === "remove"
          ? api(url, { method: "DELETE" })
          : api(url, { method: "PATCH", body: ask.do === "move" ? { folderId: to } : { name: name.trim() + ending } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["documents"] });
      close();
      done({ new: "Folder added", rename: "Renamed", move: "Moved", remove: "Deleted" }[ask.do]);
    },
  });
  const inside = target?.type === "folder" && (drive.files.some((f) => f.folderId === target.item.id) || drive.folders.some((f) => f.parentId === target.item.id));
  const title = { new: "New folder", rename: "Rename", move: "Move to", remove: target?.type === "folder" ? "Delete this folder?" : "Delete this file?" }[ask.do];
  // A folder can't go inside itself or anything in it.
  const spots = drive.folders
    .filter((f) => !(target?.type === "folder" && pathTo(drive.folders, f.id).some((x) => x.id === target.item.id)))
    .map((f) => ({ id: f.id as string | null, name: f.name, path: pathTo(drive.folders, f.id) }))
    .sort((a, b) => a.path.map((x) => x.name).join("/").localeCompare(b.path.map((x) => x.name).join("/")));
  return (
    <div className="vrt-cedit dc-ask"><Modal title={title} onClose={close} testId={"doc-" + ask.do}>
      <form className="dc-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {(ask.do === "new" || ask.do === "rename") && (
          <label className="usr-field">Name
            <span className="dc-name">
              <input className="usr-input" autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} data-testid="doc-name" />
              {ending && <i>{ending}</i>}
            </span>
          </label>
        )}
        {ask.do === "move" && (
          <div className="dc-spots" role="radiogroup" aria-label="Folder">
            {[{ id: null as string | null, name: "Documents", path: [] as Folder[] }, ...spots].map((s) => (
              <label key={s.id ?? "top"} className={to === s.id ? "is-on" : ""} style={{ paddingLeft: 14 + s.path.length * 20 }}>
                <input type="radio" name="doc-spot" checked={to === s.id} onChange={() => setTo(s.id)} data-testid={"doc-to-" + (s.id ?? "top")} />
                <Icon name={s.id ? "folder" : "home"} size={17} /> <span>{s.name}</span>
                {s.id === start && <small>It is here now</small>}
              </label>
            ))}
          </div>
        )}
        {ask.do === "remove" && (
          <p className="dc-say">
            {inside ? <><b>{target!.item.name}</b> still has files in it. Move or delete those first.</> : <><b>{target!.item.name}</b> will be gone for everyone on this property. This can't be undone.</>}
          </p>
        )}
        {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
        <div className="usr-form-actions">
          <button type="button" className="btn btn-secondary" onClick={close}>{inside ? "Close" : "Cancel"}</button>
          {!(ask.do === "remove" && inside) && (
            <button type="submit" className={ask.do === "remove" ? "usr-btn-danger" : "btn btn-primary"} data-testid="doc-save"
              disabled={save.isPending || ((ask.do === "new" || ask.do === "rename") && !name.trim()) || (ask.do === "move" && to === start)}>
              {save.isPending ? "Saving" : { new: "Add folder", rename: "Save", move: "Move here", remove: "Delete" }[ask.do]}
            </button>
          )}
        </div>
      </form>
    </Modal></div>
  );
}
