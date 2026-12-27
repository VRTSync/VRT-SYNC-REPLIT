import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import { storageGet } from "../storage";
import type { Feature, FeatureCollection } from "geojson";
import {
  inventory,
  withDetails,
  features,
  usable,
  join,
  preferred,
  type Layer,
  type Work,
  type Inventory,
  type Data,
  type Scene,
} from "./data";
export type Entry = Data["items"][number] | Work;
export function address(id: string, entry?: Entry, view = "Overview") {
  const p = new URLSearchParams();
  if (id) p.set("community", id);
  if (view !== "Overview") p.set("view", view.toLowerCase());
  if (entry) p.set("title" in entry ? "wo" : "item", entry.id);
  history.replaceState(history.state, "", location.pathname + (p.size ? "?" + p : ""));
}
export const date = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(now);
export const introKey = (user: string, id: string) => "mp.intro." + user + "." + id;
export function daily(params: URLSearchParams, last: string | null, simple: boolean, today = date()) {
  return !simple && today !== last && !["view", "item", "wo", "mine", "suggestions"].some((k) => params.has(k));
}
export const simpleKey = "mp.simple";
export function useSimple() {
  const [reduced, set] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [simple, change] = useState(() => storageGet(simpleKey) === "1");
  useEffect(() => {
    const q = matchMedia("(prefers-reduced-motion: reduce)");
    const fn = () => set(q.matches);
    q.addEventListener("change", fn);
    return () => q.removeEventListener("change", fn);
  }, []);
  return { simple: reduced || simple, change, reduced };
}
export function defaults(data: Data, scene: Scene) {
  const available = data.layers.filter(
    (l) =>
      l.layerKey !== "outline" &&
      l.isEnabled &&
      (scene.counts.has(l.id) || data.items.some((i) => data.ids.get(i.id) === l.id)),
  );
  const main = available.filter((l) => preferred.includes(l.subLayerKey));
  return new Set((main.length ? main : available).map((l) => l.id));
}
export function useData(user: string, id: string) {
  const client = useQueryClient(),
    cid = encodeURIComponent(id);
  const q = useQuery({
    queryKey: ["map-items", user, id],
    queryFn: ({ signal }) => api<Inventory>(`/api/communities/${cid}/map-items`, { signal }),
    select: inventory,
    retry: false,
    staleTime: 0,
  });
  const work = useQuery({
    queryKey: ["map-work", user, id],
    queryFn: ({ signal }) =>
      api<{ open: Work[]; noSpot: number; done: Work[]; crewFeaturesOff: boolean }>(
        `/api/synchub/communities/${cid}/map`,
        { signal },
      ),
    retry: false,
    staleTime: 0,
  });
  const [attempt, retry] = useState(0),
    [batch, set] = useState({ shapes: new Map<string, Feature[]>(), failed: new Set<string>(), done: false });
  const data = q.data;
  useEffect(() => {
    if (!data) return;
    let live = true;
    const shapes = new Map<string, Feature[]>(),
      failed = new Set<string>();
    const queue = data.layers
      .filter((l) => !l.id.startsWith("local:"))
      .sort((a, b) => Number(b.layerKey === "outline") - Number(a.layerKey === "outline"));
    function send(done = false) {
      if (live) set({ shapes: new Map(shapes), failed: new Set(failed), done });
    }
    async function worker() {
      while (live && queue.length) {
        const l = queue.shift()!;
        try {
          const result = await client.fetchQuery({
            queryKey: ["map-layer-geojson", l.id, String(l.updatedAt ?? l.version ?? "1")],
            queryFn: ({ signal }) =>
              api<Feature | FeatureCollection>("/api/map-layers/" + encodeURIComponent(l.id) + "/geojson", {
                signal,
              }),
            staleTime: 600000,
            retry: false,
          });
          const fs = result === null ? [] : features(result);
          if (fs.length && !fs.some((f) => usable(f?.geometry))) throw Error("Invalid shapes");
          shapes.set(l.id, fs);
        } catch {
          failed.add(l.id);
        }
        send();
      }
    }
    void Promise.all(Array.from({ length: 4 }, worker)).then(() => send(true));
    return () => {
      live = false;
    };
  }, [client, data, attempt]);
  const enriched = useMemo(() => data && withDetails(data, batch.shapes), [data, batch.shapes]);
  const scene = useMemo(() => enriched && join(enriched, batch.shapes), [enriched, batch.shapes]);
  async function save(layer: Layer, color: string) {
    if (!data?.can.edit) return;
    try {
      await api("/api/map-layers/" + encodeURIComponent(layer.id), {
        method: "PATCH",
        body: { color, version: layer.version },
      });
      const t = layer.subLayerKey;
      if (layer.layerKey === "irrigation" && ["controller", "zone"].includes(t)) {
        const pending = data.items.filter((i) => data.ids.get(i.id) === layer.id);
        const results = await Promise.allSettled(
          pending.map((i) =>
            api("/api/assets/" + encodeURIComponent(i.id) + "/properties", {
              method: "PUT",
              body: { properties: [{ key: t + "Color", value: color }] },
            }),
          ),
        );
        if (results.some((r) => r.status === "rejected")) return "Some colors could not be saved. Try again.";
      }
    } catch (e) {
      return e instanceof ApiError && e.status === 409
        ? "Conflict: layer was modified. Please refresh and try again."
        : "Could not save that color. Try again.";
    } finally {
      await q.refetch();
    }
    return "";
  }
  return { q, data: enriched, scene, work, ...batch, save, reload: () => retry((n) => n + 1) };
}
export function tiles(d: Data, unlinkedSnow = 0) {
  return [
    ["bluegrass_area", "Lawn"],
    ["landscape_bed", "Beds"],
    ["native_area", "Native grass"],
    ["trees", "Trees"],
    ["irrigation", "Irrigation items"],
    ["snow", "Snow areas"],
  ].flatMap(([key, name], i) => {
    const matches = d.items.filter((a) => a.subLayerKey === key || a.layerKey === key);
    const count = matches.length + (key === "snow" ? unlinkedSnow : 0);
    if (!count) return [];
    const area = i < 3 && matches.some((a) => a.sqFt);
    return [
      {
        key,
        name: name + (area ? " (sq ft)" : ""),
        value: area ? matches.reduce((n, a) => n + (a.sqFt || 0), 0) : count,
        ids: [...new Set(matches.map((a) => d.ids.get(a.id)!))],
      },
    ];
  });
}
