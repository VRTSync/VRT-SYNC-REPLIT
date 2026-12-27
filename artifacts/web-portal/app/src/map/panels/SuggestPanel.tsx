import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Map as GL } from "maplibre-gl";
import { api, errorMessage } from "../../api";
import { uploadToStorage } from "../../schedule/api";
import { label } from "../kinds";
import type { Item, XY } from "../data";
import { Retry } from "./ItemPanel";
import { Pin } from "../Markers";
import { Icon } from "../../shell/icons";
export const kinds = {
  missing: "Something is missing",
  moved: "It's in the wrong spot",
  gone: "It's not there anymore",
  details: "The details are wrong",
};
type Kind = keyof typeof kinds;
export type Suggestion = {
  id: string;
  kind: Kind;
  itemName: string | null;
  assetType: string | null;
  assetId: string | null;
  note: string | null;
  photoPath: string | null;
  latitude: number | null;
  longitude: number | null;
  status: "open" | "fixed" | "declined";
  reason?: string;
  createdAt: string;
  decidedBy?: string;
  sender: { name: string; role: string; company?: string };
};
export const endpoint = (id: string) => `/api/communities/${encodeURIComponent(id)}/map-suggestions`;
export const titleOf = (s: Suggestion) => s.itemName || label(s.assetType || "item");
export function Flag({ map, p, red = false }: { map?: GL; p?: XY; red?: boolean }) {
  return map && p ? (
    <Pin map={map} p={p} cls="mi-flag">
      <i className={"msp" + (red ? " r" : "")}>
        <Icon name={red ? "close" : "map"} size={16} />
      </i>
    </Pin>
  ) : null;
}
export type Mode = "suggest" | "details" | "mine" | "review";
export function Mine({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ["my-suggestions", id],
    queryFn: ({ signal }) => api<Suggestion[]>(endpoint(id) + "/mine", { signal }),
    retry: false,
    refetchInterval: 30000,
    staleTime: 0,
  });
  return (
    <>
      <h3>Your suggestions</h3>
      {q.isError ? (
        <Retry retry={() => q.refetch()} />
      ) : q.isPending ? (
        "Loading…"
      ) : !q.data.length ? (
        "No suggestions yet."
      ) : (
        q.data.map((s) => (
          <article key={s.id}>
            <b>
              {titleOf(s)} · {{ fixed: "Fixed", declined: "Declined", open: "Waiting" }[s.status]}
            </b>
            <small>
              {kinds[s.kind]} · {new Date(s.createdAt).toLocaleString()}
            </small>
            <p>{s.note}</p>
            {s.reason && <p>Reason: {s.reason}</p>}
          </article>
        ))
      )}
    </>
  );
}
export type Guard = { current: () => boolean };
// A same-document history entry keeps Back on the map until the sender confirms.
export function useDraftGuard(dirty: boolean, guard: Guard, close: () => void) {
  const exit = useRef(close);
  exit.current = close;
  useEffect(() => {
    if (!dirty) return;
    const push = () => history.pushState({ ...history.state, mapDraft: true }, "", location.href);
    push();
    const allow = () => confirm("Discard your changes?");
    guard.current = allow;
    function back(e: PopStateEvent) {
      e.stopImmediatePropagation();
      if (allow()) exit.current();
      else push();
    }
    function unload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("popstate", back, true);
    window.addEventListener("beforeunload", unload);
    return () => {
      guard.current = () => true;
      window.removeEventListener("popstate", back, true);
      window.removeEventListener("beforeunload", unload);
      if (history.state?.mapDraft) {
        const { mapDraft, ...state } = history.state;
        history.replaceState(state, "", location.href);
      }
    };
  }, [dirty, guard]);
}
export function SuggestPanel({
  id,
  item,
  map,
  origin,
  mode,
  guard,
  close,
  placing,
}: {
  id: string;
  item?: Item;
  map?: GL;
  origin?: XY;
  mode: Mode;
  guard: Guard;
  close: () => void;
  placing: { current: ((p: XY) => void) | null };
}) {
  const [kind, select] = useState<Kind | undefined>(mode === "details" ? "details" : undefined),
    [type, choose] = useState(""),
    [note, write] = useState(""),
    [file, attach] = useState<File>(),
    [point, place] = useState<XY>(),
    [busy, wait] = useState(false),
    [sent, finish] = useState(false),
    [error, fail] = useState("");
  const clientKey = useRef(crypto.randomUUID()),
    upload = useRef(""),
    cache = useQueryClient();
  const missing = kind === "missing",
    needsPoint = missing || kind === "moved",
    required = kind === "details" || (missing && type === "other");
  const types = useQuery({
    queryKey: ["map-catalogue"],
    enabled: missing,
    retry: false,
    queryFn: ({ signal }) => api<{ key: string; label: string }[]>("/api/asset-types", { signal }),
  });
  const form = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (kind) form.current?.querySelector<HTMLElement>("select,button,textarea")?.focus();
  }, [kind]);
  useDraftGuard(!sent && !!(note || file || point), guard, close);
  useEffect(() => {
    placing.current = needsPoint && !sent && !busy ? place : null;
    return () => {
      placing.current = null;
    };
  }, [needsPoint, sent, busy, placing]);
  if (sent || mode === "mine")
    return (
      <div className="mdb">
        {sent && <p role="status">Thanks. VRTSync Staff will check it and you'll hear back.</p>}
        <Mine id={id} />
      </div>
    );
  if (!kind)
    return (
      <div className="mdb">
        <p>What's wrong? VRTSync Staff check every suggestion before the map changes.</p>
        {!item && <p>Choose the item on the map first.</p>}
        {(Object.keys(kinds) as Kind[]).map((k) => (
          <button
            key={k}
            data-testid={"suggest-" + k}
            disabled={!item && k !== "missing"}
            className="mp-row"
            onClick={() => select(k)}
          >
            {kinds[k]}
          </button>
        ))}
        <Mine id={id} />
      </div>
    );
  async function send() {
    if (busy) return;
    wait(true);
    fail("");
    try {
      if (file) {
        if (!file.type.startsWith("image/")) throw Error("Choose an image.");
        upload.current ||= await uploadToStorage(file);
      }
      await api(endpoint(id), {
        method: "POST",
        body: {
          kind,
          clientKey: clientKey.current,
          assetId: missing ? undefined : item?.id,
          assetType: missing ? type : undefined,
          itemName: missing ? types.data?.find((t) => t.key === type)?.label : undefined,
          latitude: point?.[1],
          longitude: point?.[0],
          note: note.trim() || undefined,
          uploadURL: upload.current || undefined,
        },
      });
      finish(true);
      for (const key of [["map-items"], ["suggestions", id], ["my-suggestions", id]])
        void cache.invalidateQueries({ queryKey: key });
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="mdb">
      <fieldset ref={form} disabled={busy}>
        <legend>{kinds[kind]}</legend>
        {!missing && (
          <>
            <p>{item?.name}</p>
            <Flag map={map} p={origin} red />
          </>
        )}
        {missing &&
          (types.isError ? (
            <Retry retry={() => types.refetch()} />
          ) : (
            <label>
              What is missing?
              <select
                required
                data-testid="suggest-type"
                value={type}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">Choose a type</option>
                {types.data?.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
                <option value="other">Something else</option>
              </select>
            </label>
          ))}
        {needsPoint && (
          <>
            <p>
              Click the map to place or move the pin, or use the arrow keys on the map and choose its center.
            </p>
            <button
              data-testid="use-center"
              disabled={!map}
              onClick={() => place(map!.getCenter().toArray())}
            >
              Use map center
            </button>
            <small role="status">
              {point ? `Pin: ${point[1].toFixed(6)}, ${point[0].toFixed(6)}` : "Choose a spot"}
            </small>
            <Flag map={map} p={point} />
          </>
        )}
        <label>
          Note {required ? "(required)" : "(optional)"}
          <textarea
            data-testid="suggest-note"
            value={note}
            required={required}
            maxLength={1000}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <label>
          Photo (optional)
          <input
            type="file"
            accept="image/*"
            data-testid="suggest-photo"
            onChange={(e) => {
              attach(e.target.files?.[0]);
              upload.current = "";
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button
          className="mi-primary"
          data-testid="send-suggestion"
          disabled={(required && !note.trim()) || (missing && !type) || (needsPoint && !point)}
          onClick={send}
        >
          {busy ? "Sending…" : "Send suggestion"}
        </button>
        <button
          data-testid="suggest-back"
          onClick={() => {
            if (guard.current()) {
              clientKey.current = crypto.randomUUID();
              choose("");
              select(undefined);
              write("");
              attach(undefined);
              upload.current = "";
              place(undefined);
              fail("");
            }
          }}
        >
          Back
        </button>
      </fieldset>
    </div>
  );
}
