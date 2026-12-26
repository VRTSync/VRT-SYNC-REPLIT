import { basemapStyle, BASEMAP_ATTRIBUTION } from "../../map/basemap";
import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapConfig } from "../../dashboard/useDashboard";

import { useCommunity } from "../../community";
import { Section } from "../../ui/Section";
import type { HubItem } from "../api";
export function WhereMap({ item }: { item: HubItem }) {
  const href = "/app/map?community=" + encodeURIComponent(item.communityId);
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
        style: basemapStyle(token, "satellite"),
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
          <small>{BASEMAP_ATTRIBUTION}</small>
        </>
      )}
      <div className="ib-location">
        <span>
          {item.asset && (
            <a data-testid="where-asset" href={href + "&item=" + encodeURIComponent(item.asset.id)}>
              {item.asset.name}
            </a>
          )}
          {item.asset
            ? text && text !== item.asset.name && <small>{text}</small>
            : text || (!valid && "Not set")}
          {valid && (!token || failed) && (
            <small>
              {lat}, {lng}
            </small>
          )}
        </span>
        {((valid && token && !failed) || item.asset) && (
          <a
            data-testid="open-map"
            href={href + "&wo=" + encodeURIComponent(item.id)}
            onClick={() => persistFor(item.communityId)}
          >
            Open in Map
          </a>
        )}
      </div>
    </Section>
  );
}
