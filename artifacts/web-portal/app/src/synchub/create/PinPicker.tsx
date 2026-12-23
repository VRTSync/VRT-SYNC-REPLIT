import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { api } from "../../api";
import type { Pin } from "./validate";
type Bounds = { bounds: [[number, number], [number, number]] };
export default function PinPicker({
  community,
  token,
  pin,
  change,
}: {
  community: string;
  token: string;
  pin: Pin | null;
  change: (p: Pin | null) => void;
}) {
  const el = useRef<HTMLDivElement>(null),
    map = useRef<maplibregl.Map | null>(null);
  const initial = useRef(pin),
    update = useRef(change);
  update.current = change;
  const [failed, setFailed] = useState(false);
  const q = useQuery({
    queryKey: ["community-bounds", community],
    queryFn: ({ signal }) =>
      api<Bounds | null>("/api/communities/" + encodeURIComponent(community) + "/bounds", { signal }),
    retry: false,
    staleTime: 300000,
  });
  useEffect(() => {
    if (!el.current || q.isPending) return;
    const p = initial.current;
    try {
      const m = new maplibregl.Map({
        container: el.current,
        center: p ? [p.lng, p.lat] : [-104.9903, 39.7392],
        zoom: p ? 17 : 11,
        attributionControl: false,
        style: {
          version: 8,
          sources: {
            satellite: {
              type: "raster",
              tiles: [
                `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(token)}`,
              ],
              tileSize: 512,
            },
          },
          layers: [{ id: "sat", type: "raster", source: "satellite" }],
        },
      });
      map.current = m;
      if (q.data?.bounds) {
        const [[s, w], [n, e]] = q.data.bounds;
        const b = new maplibregl.LngLatBounds([w, s], [e, n]);
        if (p) b.extend([p.lng, p.lat]);
        m.fitBounds(b, { padding: 28, maxZoom: 18, duration: 0 });
      }
      m.on("error", () => setFailed(true));
      m.on("click", (e) => update.current({ lat: e.lngLat.lat, lng: e.lngLat.wrap().lng }));
      m.getCanvas().dataset.testid = "pin-canvas";
      return () => {
        m.remove();
        map.current = null;
      };
    } catch {
      setFailed(true);
    }
  }, [token, community, q.isPending]);
  useEffect(() => {
    if (!map.current || !pin) return;
    const marker = new maplibregl.Marker({ color: "#ef4444", draggable: true })
      .setLngLat([pin.lng, pin.lat])
      .addTo(map.current);
    marker.getElement().dataset.testid = "pin-marker";
    marker.on("dragend", () => {
      const { lat, lng } = marker.getLngLat().wrap();
      update.current({ lat, lng });
    });
    return () => {
      marker.remove();
    };
  }, [pin, q.isPending, token]);
  return (
    <>
      <div className="cr-map" hidden={failed} ref={el} data-testid="pin-map" />
      <small>
        {failed
          ? "Map unavailable. Describe the spot below."
          : "© Mapbox © OpenStreetMap · Click to drop a pin, then drag to move it."}
      </small>
      {pin && (
        <div>
          <small>
            {pin.lat.toFixed(6)}, {pin.lng.toFixed(6)}
          </small>{" "}
          <button type="button" data-testid="remove-pin" className="linkbtn" onClick={() => change(null)}>
            Remove pin
          </button>
        </div>
      )}
    </>
  );
}
