import type { StyleSpecification } from "maplibre-gl";
export type BasemapKind = "satellite" | "street";
export const BASEMAP_ATTRIBUTION = "© Mapbox © OpenStreetMap";
const host = "https://api.mapbox.com";
export function basemapTiles(token: string, kind: BasemapKind) {
  return [
    `${host}/styles/v1/mapbox/${kind === "street" ? "light-v11" : "satellite-streets-v12"}/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(token)}`,
  ];
}
export function basemapStyle(token: string, kind: BasemapKind): StyleSpecification {
  return {
    version: 8,
    glyphs: `${host}/fonts/v1/mapbox/{fontstack}/{range}.pbf?access_token=${encodeURIComponent(token)}`,
    sources: {
      basemap: {
        type: "raster",
        tiles: basemapTiles(token, kind),
        tileSize: 512,
        attribution: BASEMAP_ATTRIBUTION,
      },
    },
    layers: [{ id: "basemap-tiles", type: "raster", source: "basemap" }],
  };
}
