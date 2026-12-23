import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapConfig } from "../../dashboard/useDashboard";
import { fullMapHref } from "../../dashboard/layers";
import { useCommunity } from "../../community";
import { Section } from "../../ui/Section";
import type { HubItem } from "../api";
export function WhereMap({ item, role }: { item: HubItem; role: string }) {
  const { lat, lng, text } = item.location;
  const valid = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const token = useMapConfig(valid).data?.mapboxToken;
  const { persistFor } = useCommunity();
  const el = useRef<HTMLDivElement>(null);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!valid || !token || !el.current || failed) return;
    let map: maplibregl.Map | undefined;
    try {
      map = new maplibregl.Map({
        container: el.current,
        center: [lng, lat],
        zoom: 17,
        interactive: false,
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
      map.on("error", () => fail(true));
      new maplibregl.Marker({ color: "#ef4444" }).setLngLat([lng, lat]).addTo(map);
    } catch {
      fail(true);
    }
    return () => map?.remove();
  }, [valid, lat, lng, token, failed]);
  return (
    <Section title="Where" icon="map" data-testid="where" className="ib-where">
      {valid && token && !failed && (
        <>
          <div ref={el} style={{ height: 220 }} />
          <small>© Mapbox © OpenStreetMap</small>
        </>
      )}
      <div className="ib-location">
        <span>
          {text || (!valid && "Not set")}
          {valid && (!token || failed) && (
            <small>
              {lat}, {lng}
            </small>
          )}
        </span>
        {valid && token && !failed && (
          <a
            data-testid="open-map"
            href={fullMapHref(role, item.communityId)}
            onClick={() => persistFor(item.communityId)}
          >
            Open in Map
          </a>
        )}
      </div>
    </Section>
  );
}
