import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Map as GL } from "maplibre-gl";
import { roleLabel } from "@workspace/roles";
import { api, ApiError, errorMessage } from "../../api";
import { valid, type Data, type Scene, type XY } from "../data";
import { target, move } from "../engine";
import { motion } from "../motion";
import { assetEditor, Retry } from "./ItemPanel";
import { editor } from "./Overview";
import { Flag, endpoint, titleOf, kinds, type Suggestion, useDraftGuard, type Guard } from "./SuggestPanel";
export function SuggestionsPanel({
  data,
  scene,
  map,
  left,
  simple,
  work,
  guard,
  close,
}: {
  data: Data;
  scene: Scene;
  map?: GL;
  left: boolean;
  simple: boolean;
  work: boolean;
  guard: Guard;
  close: () => void;
}) {
  const id = data.community.id,
    cache = useQueryClient();
  const list = useQuery({
    queryKey: ["suggestions", id],
    queryFn: ({ signal }) => api<Suggestion[]>(endpoint(id) + "?status=open", { signal }),
    retry: false,
    staleTime: 0,
  });
  const [row, open] = useState<Suggestion>(),
    [reason, write] = useState(""),
    [declining, decline] = useState(false),
    [busy, wait] = useState(false),
    [msg, notify] = useState("");
  const item = data.items.find((i) => i.id === row?.assetId),
    origin = item && target(item, scene, data.items).anchor;
  const proposed = [row?.longitude, row?.latitude];
  const point: XY | undefined = valid(proposed) ? proposed : undefined;
  const focus = point || origin;
  useEffect(() => {
    if (map && focus)
      move(map, [focus], motion.pick, left, true, simple, motion.suggestion, false, false, work);
  }, [map, row?.id, focus?.[0], focus?.[1]]);
  useDraftGuard(!!reason, guard, close);
  function back() {
    open(undefined);
    decline(false);
    write("");
  }
  async function decide(status: "declined" | "fixed") {
    if (!row || busy) return;
    wait(true);
    notify("");
    try {
      await api("/api/map-suggestions/" + encodeURIComponent(row.id) + "/decide", {
        method: "POST",
        body: { status, reason: status === "declined" ? reason.trim() : undefined },
      });
      notify("Decision sent.");
      back();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) {
        notify(errorMessage(e));
        return;
      }
      back();
      notify("Someone already decided this suggestion.");
      try {
        const all = await api<Suggestion[]>(endpoint(id));
        const decided = all.find((s) => s.id === row.id)?.decidedBy;
        const staff = await api<{ id: string; displayName: string }[]>("/api/users?role=admin");
        const name = staff.find((u) => u.id === decided)?.displayName;
        if (name) notify(`${name} already decided this suggestion.`);
      } catch {
        notify("Already decided. Could not load the reviewer name.");
      }
    } finally {
      wait(false);
      void list.refetch();
      void cache.invalidateQueries({ queryKey: ["map-items"] });
      void cache.invalidateQueries({ queryKey: ["my-suggestions", id] });
    }
  }
  return (
    <div className="mdb">
      {msg && <p role="status">{msg}</p>}
      {row ? (
        <>
          <button
            data-testid="review-back"
            disabled={busy}
            onClick={() => {
              if (guard.current()) back();
            }}
          >
            Back
          </button>
          <h3>{titleOf(row)}</h3>
          <b>{kinds[row.kind]}</b>
          <small>
            {row.sender.name} · {new Date(row.createdAt).toLocaleString()}
          </small>
          <Flag map={map} p={origin} red />
          <Flag map={map} p={point} />
          {origin && <p>Red: current spot</p>}
          {point && <p>Violet: suggested spot</p>}
          {!focus && <p>No spot marked</p>}
          <p>{row.note}</p>
          {row.photoPath && (
            <a data-testid="review-photo" href={row.photoPath} target="_blank" rel="noreferrer">
              <img width="100%" src={row.photoPath} alt="Suggestion" />
            </a>
          )}
          <p>Only the existing tools change the map. Marking this as fixed tells the sender.</p>
          <a
            data-testid="fix-it"
            target="_blank"
            rel="noreferrer"
            href={
              (item && scene.geometry.get(item.id)?.type.endsWith("Polygon")) ||
              (!item && /(area|bed|plow|shovel)/.test(row.assetType || ""))
                ? editor(id)
                : assetEditor(id)
            }
          >
            Fix it
          </a>
          <fieldset disabled={busy}>
            {declining ? (
              <>
                <label>
                  Reason for declining
                  <textarea
                    data-testid="decline-reason"
                    required
                    maxLength={500}
                    value={reason}
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
                <button
                  data-testid="confirm-decline"
                  disabled={!reason.trim()}
                  onClick={() => decide("declined")}
                >
                  Send decision
                </button>
              </>
            ) : (
              <>
                <button className="mi-primary" data-testid="mark-fixed" onClick={() => decide("fixed")}>
                  Mark as fixed
                </button>
                <button data-testid="decline" onClick={() => decline(true)}>
                  Decline
                </button>
              </>
            )}
          </fieldset>
        </>
      ) : list.isError ? (
        <Retry retry={() => list.refetch()} />
      ) : list.isPending ? (
        "Loading…"
      ) : !list.data.length ? (
        "No suggestions waiting."
      ) : (
        list.data.map((s) => (
          <button
            className="mp-row"
            data-testid={"review-" + s.id}
            key={s.id}
            onClick={() => {
              notify("");
              open(s);
            }}
          >
            {kinds[s.kind]} · {titleOf(s)}
            <small>
              {[
                s.sender.name,
                roleLabel(s.sender.role),
                s.sender.company,
                new Date(s.createdAt).toLocaleString(),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </button>
        ))
      )}
    </div>
  );
}
