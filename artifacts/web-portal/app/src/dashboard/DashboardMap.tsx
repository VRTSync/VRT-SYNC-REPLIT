import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Feature, FeatureCollection, GeoJSON as GeoJSONObject, Point } from "geojson";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { api } from "../api";
import { isStaff } from "../session";
import { storageGet, storageSet } from "../storage";
import {
  selectedMapLayers, located, type WorkPin,
  dashboardBaseKey,
  LAYER_BY_KEY,
  PIN_COLORS,
  pinTone,
} from "./layers";
import type { DashboardProperty, LayerGroup, MapLayerMeta } from "./types";

type BasemapStyle = "map" | "satellite";

const BASEMAP_IDS: Record<BasemapStyle, string> = {
  map: "mapbox/light-v11",
  satellite: "mapbox/satellite-streets-v12",
};

function hasWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(
      window.WebGLRenderingContext &&
      (canvas.getContext("webgl2") || canvas.getContext("webgl"))
    );
  } catch {
    return false;
  }
}

function buildRasterStyle(token: string, basemap: BasemapStyle): maplibregl.StyleSpecification {
  const styleId = BASEMAP_IDS[basemap];
  return {
    version: 8,
    glyphs: `https://api.mapbox.com/fonts/v1/mapbox/{fontstack}/{range}.pbf?access_token=${encodeURIComponent(token)}`,
    sources: {
      basemap: {
        type: "raster",
        tiles: [
          `https://api.mapbox.com/styles/v1/${styleId}/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(token)}`,
        ],
        tileSize: 512,
        attribution: "© Mapbox © OpenStreetMap",
      },
    },
    layers: [
      {
        id: "basemap-tiles",
        type: "raster",
        source: "basemap",
      },
    ],
  };
}

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

async function fetchLayerGeoJsonBatch(
  queryClient: ReturnType<typeof useQueryClient>,
  layers: MapLayerMeta[],
  signal: AbortSignal,
): Promise<Array<{ layer: MapLayerMeta; geojson: FeatureCollection }>> {
  const results: Array<{ layer: MapLayerMeta; geojson: FeatureCollection } | null> =
    new Array(layers.length).fill(null);
  let cursor = 0;
  const concurrency = Math.min(4, layers.length);

  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < layers.length) {
      if (signal.aborted) return;
      const idx = cursor++;
      const layer = layers[idx];
      const version = String(layer.updatedAt ?? layer.version ?? "1");
      try {
        const data = layer.inline ?? await queryClient.fetchQuery<GeoJSONObject | null>({
          queryKey: ["map-layer-geojson", layer.id, version],
          queryFn: ({ signal: qSignal }) =>
            api<GeoJSONObject | null>(
              `/api/map-layers/${encodeURIComponent(layer.id)}/geojson`,
              { signal: qSignal },
            ),
          staleTime: 10 * 60_000,
        });
        if (!data || signal.aborted) continue;
        let fc: FeatureCollection | null = null;
        if (data.type === "FeatureCollection" && Array.isArray(data.features)) {
          fc = data;
        } else if (data.type === "Feature") {
          fc = { type: "FeatureCollection", features: [data] };
        }
        if (fc && fc.features.length > 0) {
          results[idx] = { layer, geojson: fc };
        }
      } catch {
        // Skip failed individual layer without breaking remaining layers
      }
    }
  });

  await Promise.all(workers);
  return results.filter(
    (entry): entry is { layer: MapLayerMeta; geojson: FeatureCollection } => entry !== null,
  );
}

export interface DashboardMapProps {
  mode: "overview" | "property";
  userId: string;
  role: string;
  mapboxToken: string;
  properties: DashboardProperty[];
  activeProperty: Pick<DashboardProperty, "id" | "center" | "bounds"> | null;
  selectedLayers?: LayerGroup[];
  workPins?: WorkPin[];
  selectedLayer: LayerGroup | null;
  mapLayers: MapLayerMeta[];
  onSelectProperty: (id: string) => void;
}

export default function DashboardMap({
  mode,
  userId,
  role,
  mapboxToken,
  properties,
  activeProperty,
  selectedLayer, selectedLayers, workPins,
  mapLayers,
  onSelectProperty,
}: DashboardMapProps) {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const dynamicLayerIdsRef = useRef<string[]>([]);
  const dynamicSourceIdsRef = useRef<string[]>([]);
  const fittedKeyRef = useRef<string | null>(null);
  const onSelectRef = useRef(onSelectProperty);
  onSelectRef.current = onSelectProperty;

  const [basemap, setBasemap] = useState<BasemapStyle>(() => {
    const saved = storageGet(dashboardBaseKey(userId));
    return saved === "satellite" ? "satellite" : "map";
  });
  const [mapReady, setMapReady] = useState(false);
  const [webglError, setWebglError] = useState(() => !hasWebGL());
  const [loadingLayers, setLoadingLayers] = useState(false);

  const staff = isStaff(role);

  const mappedProperties = useMemo(
    () => properties.filter((p) => Array.isArray(p.center) && p.center.length === 2),
    [properties],
  );
  const unmappedCount = properties.length - mappedProperties.length;

  const selectedEnabledLayers = useMemo(() => {
    if (mode !== "property") return [];
    return selectedMapLayers(mapLayers, selectedLayer, selectedLayers);
  }, [mode, selectedLayer, selectedLayers, mapLayers]);

  const handleBasemapChange = (next: BasemapStyle) => {
    if (next === basemap) return;
    setBasemap(next);
    storageSet(dashboardBaseKey(userId), next);
  };

  // Initialize MapLibre instance
  useEffect(() => {
    if (!mapboxToken || webglError || !containerRef.current) return;

    const isTouchViewport =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 1099.98px)").matches;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: buildRasterStyle(mapboxToken, basemap),
        center: [-104.99, 39.74],
        zoom: 9,
        attributionControl: false,
        cooperativeGestures: isTouchViewport,
      });
    } catch {
      setWebglError(true);
      return;
    }

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: "© Mapbox © OpenStreetMap",
      }),
      "bottom-right",
    );
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");

    // Scroll-zoom only after the map is clicked once
    map.scrollZoom.disable();
    const enableScroll = () => {
      map.scrollZoom.enable();
    };
    map.once("click", enableScroll);

    const onLoad = () => {
      setMapReady(true);
    };
    map.on("load", onLoad);

    mapRef.current = map;
    fittedKeyRef.current = null;

    return () => {
      popupRef.current?.remove();
      popupRef.current = null;
      dynamicLayerIdsRef.current = [];
      dynamicSourceIdsRef.current = [];
      setMapReady(false);
      map.remove();
      mapRef.current = null;
    };
  }, [mapboxToken, webglError]);

  // Swap basemap raster tiles without destroying overlays or viewport
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !mapboxToken) return;
    const styleId = BASEMAP_IDS[basemap];
    const source = map.getSource("basemap") as maplibregl.RasterTileSource | undefined;
    const tileUrl = `https://api.mapbox.com/styles/v1/${styleId}/tiles/512/{z}/{x}/{y}@2x?access_token=${encodeURIComponent(mapboxToken)}`;
    if (source && typeof source.setTiles === "function") {
      source.setTiles([tileUrl]);
    }
  }, [basemap, mapReady, mapboxToken]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || mode !== "property" || !workPins) return;
    const markers = workPins.filter(located).map(pin => {
      const link = document.createElement("a");
      link.href = "/app/synchub/items/" + encodeURIComponent(pin.id);
      link.title = `${pin.safety ? "Safety: " : ""}#${pin.number} ${pin.title}`;
      link.setAttribute("aria-label", link.title);
      link.dataset.testid = "work-pin-" + pin.id;
      link.className = "cv-pin";
      link.style.backgroundColor = PIN_COLORS[pin.safety ? "red" : "navy"];
      link.textContent = `#${pin.number}`;
      link.addEventListener("click", event => event.stopPropagation());
      return new maplibregl.Marker({element:link}).setLngLat([pin.longitude,pin.latitude]).addTo(map);
    });
    return () => markers.forEach(marker => marker.remove());
  }, [mapReady, mode, workPins]);

  // Render overview pins OR property GeoJSON layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const clearDynamic = () => {
      popupRef.current?.remove();
      popupRef.current = null;
      for (const id of dynamicLayerIdsRef.current) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      for (const id of dynamicSourceIdsRef.current) {
        if (map.getSource(id)) map.removeSource(id);
      }
      dynamicLayerIdsRef.current = [];
      dynamicSourceIdsRef.current = [];
    };

    clearDynamic();

    const cleanups: Array<() => void> = [];

    if (mode === "overview") {
      const features: Feature<Point>[] = mappedProperties.map((p) => {
        const tone = pinTone(p.schedule, role);
        const count = staff ? 0 : (p.schedule.overdue || 0) + (p.schedule.open || 0);
        return {
          type: "Feature",
          geometry: {
            type: "Point",
            // API center is [lat, lng]; GeoJSON requires [lng, lat]
            coordinates: [p.center![1], p.center![0]],
          },
          properties: {
            id: p.id,
            name: p.name,
            color: PIN_COLORS[tone],
            countLabel: count > 0 ? String(count) : "",
            assetCount: p.assetCount,
            layerCount: p.layerCount,
            overdue: p.schedule.overdue,
            pastWindow: p.schedule.pastWindow,
            open: p.schedule.open,
          },
        };
      });

      const sourceId = "overview-properties";
      map.addSource(sourceId, {
        type: "geojson",
        data: { type: "FeatureCollection", features },
        cluster: true,
        clusterRadius: 40,
      });
      dynamicSourceIdsRef.current.push(sourceId);

      const clusterCircleId = "overview-clusters";
      const clusterCountId = "overview-cluster-count";
      const pinCircleId = "overview-pins";
      const pinCountId = "overview-pin-count";
      const pinLabelId = "overview-pin-labels";

      map.addLayer({
        id: clusterCircleId,
        type: "circle",
        source: sourceId,
        filter: ["has", "point_count"],
        paint: {
          "circle-color": PIN_COLORS.navy,
          "circle-radius": ["step", ["get", "point_count"], 18, 10, 22, 30, 26],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });

      map.addLayer({
        id: clusterCountId,
        type: "symbol",
        source: sourceId,
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": 12,
        },
        paint: {
          "text-color": "#ffffff",
        },
      });

      map.addLayer({
        id: pinCircleId,
        type: "circle",
        source: sourceId,
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": 13,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });

      if (!staff) {
        map.addLayer({
          id: pinCountId,
          type: "symbol",
          source: sourceId,
          filter: ["all", ["!", ["has", "point_count"]], ["!=", ["get", "countLabel"], ""]],
          layout: {
            "text-field": ["get", "countLabel"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 11,
            "text-allow-overlap": true,
          },
          paint: {
            "text-color": "#ffffff",
          },
        });
        dynamicLayerIdsRef.current.push(pinCountId);
      }

      map.addLayer({
        id: pinLabelId,
        type: "symbol",
        source: sourceId,
        filter: ["!", ["has", "point_count"]],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": 12,
          "text-anchor": "left",
          "text-offset": [1.3, 0],
          visibility: mappedProperties.length <= 10 ? "visible" : "none",
        },
        paint: {
          "text-color": "#0C1D31",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      });

      dynamicLayerIdsRef.current.push(clusterCircleId, clusterCountId, pinCircleId, pinLabelId);

      // Update pin name label visibility based on visible pin count (<= 10)
      const updateLabelVisibility = () => {
        if (!map.getLayer(pinLabelId) || !map.getLayer(pinCircleId)) return;
        const rendered = map.queryRenderedFeatures({ layers: [pinCircleId] });
        const uniqueIds = new Set(rendered.map((f) => String(f.properties?.id ?? "")));
        const show = uniqueIds.size > 0 && uniqueIds.size <= 10;
        map.setLayoutProperty(pinLabelId, "visibility", show ? "visible" : "none");
      };
      map.on("idle", updateLabelVisibility);
      cleanups.push(() => map.off("idle", updateLabelVisibility));

      // Cluster click -> zoom in
      const onClusterClick = async (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const clusterId = feat.properties?.cluster_id;
        const src = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
        if (!src || clusterId === undefined) return;
        try {
          const zoom = await src.getClusterExpansionZoom(Number(clusterId));
          map.easeTo({
            center: feat.geometry.coordinates as [number, number],
            zoom,
          });
        } catch {
          // ignore
        }
      };

      // Pin click -> popup with "Open property"
      const onPinClick = (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        if (!feat || feat.geometry.type !== "Point") return;
        const props = feat.properties ?? {};
        const coords = feat.geometry.coordinates as [number, number];

        const wrap = document.createElement("div");
        wrap.className = "vrt-map-popup";

        const titleEl = document.createElement("div");
        titleEl.className = "vrt-map-popup-title";
        titleEl.textContent = String(props.name ?? "Property");
        wrap.appendChild(titleEl);

        const metaEl = document.createElement("div");
        metaEl.className = "vrt-map-popup-meta";
        const assetsNum = Number(props.assetCount ?? 0);
        const layersNum = Number(props.layerCount ?? 0);
        metaEl.textContent = `${plural(assetsNum, "asset", "assets")} mapped · ${plural(layersNum, "layer", "layers")}`;
        wrap.appendChild(metaEl);

        if (!staff) {
          const schedEl = document.createElement("div");
          schedEl.className = "vrt-map-popup-sched";
          const overdue = Number(props.overdue ?? 0);
          const pastWindow = Number(props.pastWindow ?? 0);
          const open = Number(props.open ?? 0);

          if (overdue > 0 || pastWindow > 0 || open > 0) {
            let added = false;
            if (overdue > 0) {
              const span = document.createElement("span");
              span.className = "vrt-map-popup-overdue";
              span.textContent = `${overdue} overdue`;
              schedEl.appendChild(span);
              added = true;
            } else if (pastWindow > 0) {
              const span = document.createElement("span");
              span.className = "vrt-map-popup-wait";
              span.textContent = `${pastWindow} past window`;
              schedEl.appendChild(span);
              added = true;
            }
            if (open > 0) {
              if (added) {
                schedEl.appendChild(document.createTextNode(" · "));
              }
              const span = document.createElement("span");
              span.textContent = `${open} open now`;
              schedEl.appendChild(span);
            }
          } else {
            schedEl.classList.add("is-muted");
            schedEl.textContent = "Nothing open";
          }
          wrap.appendChild(schedEl);
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-primary btn-sm vrt-map-popup-btn";
        btn.textContent = "Open property";
        btn.setAttribute("data-testid", "button-popup-open-property");
        btn.addEventListener("click", () => {
          popupRef.current?.remove();
          onSelectRef.current(String(props.id));
        });
        wrap.appendChild(btn);

        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 14, maxWidth: "260px" })
          .setLngLat(coords)
          .setDOMContent(wrap)
          .addTo(map);
      };

      const onEnter = () => {
        map.getCanvas().style.cursor = "pointer";
      };
      const onLeave = () => {
        map.getCanvas().style.cursor = "";
      };

      map.on("click", clusterCircleId, onClusterClick);
      map.on("click", pinCircleId, onPinClick);
      map.on("mouseenter", clusterCircleId, onEnter);
      map.on("mouseleave", clusterCircleId, onLeave);
      map.on("mouseenter", pinCircleId, onEnter);
      map.on("mouseleave", pinCircleId, onLeave);

      cleanups.push(() => {
        map.off("click", clusterCircleId, onClusterClick);
        map.off("click", pinCircleId, onPinClick);
        map.off("mouseenter", clusterCircleId, onEnter);
        map.off("mouseleave", clusterCircleId, onLeave);
        map.off("mouseenter", pinCircleId, onEnter);
        map.off("mouseleave", pinCircleId, onLeave);
      });

      // Fit to all pin bounds once per overview mount
      const fitKey = "overview:" + mappedProperties.map((p) => p.id).join(",");
      if (mappedProperties.length > 0 && fittedKeyRef.current !== fitKey) {
        fittedKeyRef.current = fitKey;
        if (mappedProperties.length === 1) {
          const [lat, lng] = mappedProperties[0].center!;
          map.jumpTo({ center: [lng, lat], zoom: 13 });
        } else {
          const bounds = new maplibregl.LngLatBounds();
          for (const p of mappedProperties) {
            bounds.extend([p.center![1], p.center![0]]);
          }
          map.fitBounds(bounds, { padding: 48, maxZoom: 13, duration: 0 });
        }
      }

      return () => {
        for (const fn of cleanups) fn();
      };
    }

    // Property mode
    if (mode === "property" && activeProperty) {
      // Fit to property bounds once on load (do NOT refit when switching layers)
      const propFitKey = `property:${activeProperty.id}`;
      if (fittedKeyRef.current !== propFitKey) {
        fittedKeyRef.current = propFitKey;
        if (activeProperty.bounds) {
          const [[minLat, minLng], [maxLat, maxLng]] = activeProperty.bounds;
          map.fitBounds(
            [
              [minLng, minLat],
              [maxLng, maxLat],
            ],
            { padding: 32, duration: 0 },
          );
        } else if (activeProperty.center) {
          map.jumpTo({ center: [activeProperty.center[1], activeProperty.center[0]], zoom: 16 });
        }
      }

      if (selectedEnabledLayers.length === 0) {
        setLoadingLayers(false);
        return () => {
          for (const fn of cleanups) fn();
        };
      }

      const controller = new AbortController();
      setLoadingLayers(true);

      void fetchLayerGeoJsonBatch(queryClient, selectedEnabledLayers, controller.signal).then(
        (loaded) => {
          if (controller.signal.aborted || mapRef.current !== map) return;
          setLoadingLayers(false);


          const clickableLayerIds: string[] = [];

          for (const { layer, geojson } of loaded) {
            const sourceId = `prop-layer-src-${layer.id}`;
            if (map.getSource(sourceId)) continue;

            // Annotate features with layer displayName so popup lookup is trivial
            const annotated: FeatureCollection = {
              type: "FeatureCollection",
              features: geojson.features.map((f) => ({
                ...f,
                properties: {
                  ...(f.properties ?? {}),
                  __vrtLayerName: layer.displayName,
                },
              })),
            };

            map.addSource(sourceId, { type: "geojson", data: annotated });
            dynamicSourceIdsRef.current.push(sourceId);

            const fallbackColor = LAYER_BY_KEY[layer.layerKey as LayerGroup].color;
            const fillColor = layer.color || fallbackColor;
            const strokeColor = layer.strokeColor || layer.color || fallbackColor;
            const fillOpacity =
              typeof layer.fillOpacity === "number" && Number.isFinite(layer.fillOpacity)
                ? layer.fillOpacity
                : 0.35;
            const strokeWeight =
              typeof layer.strokeWeight === "number" && Number.isFinite(layer.strokeWeight)
                ? layer.strokeWeight
                : 2;

            const fillId = `prop-layer-fill-${layer.id}`;
            const outlineId = `prop-layer-outline-${layer.id}`;
            const lineId = `prop-layer-line-${layer.id}`;
            const pointId = `prop-layer-point-${layer.id}`;

            map.addLayer({
              id: fillId,
              type: "fill",
              source: sourceId,
              filter: ["==", ["geometry-type"], "Polygon"],
              paint: {
                "fill-color": fillColor,
                "fill-opacity": fillOpacity,
              },
            });

            map.addLayer({
              id: outlineId,
              type: "line",
              source: sourceId,
              filter: ["==", ["geometry-type"], "Polygon"],
              paint: {
                "line-color": strokeColor,
                "line-width": strokeWeight,
              },
            });

            map.addLayer({
              id: lineId,
              type: "line",
              source: sourceId,
              filter: ["==", ["geometry-type"], "LineString"],
              paint: {
                "line-color": strokeColor,
                "line-width": strokeWeight,
              },
            });

            map.addLayer({
              id: pointId,
              type: "circle",
              source: sourceId,
              filter: ["==", ["geometry-type"], "Point"],
              paint: {
                "circle-radius": 5,
                "circle-color": fillColor,
                "circle-stroke-width": 1.5,
                "circle-stroke-color": "#ffffff",
              },
            });

            dynamicLayerIdsRef.current.push(fillId, outlineId, lineId, pointId);
            clickableLayerIds.push(fillId, lineId, pointId);
          }

          if (clickableLayerIds.length > 0) {
            const onFeatureClick = (e: maplibregl.MapMouseEvent) => {
              const feats = map.queryRenderedFeatures(e.point, { layers: clickableLayerIds });
              const top = feats[0];
              if (!top) return;
              const props = (top.properties ?? {}) as Record<string, unknown>;
              const layerName = String(props.__vrtLayerName ?? "Map layer");
              const rawName =
                (typeof props.name === "string" && props.name.trim()) ||
                (typeof props.label === "string" && props.label.trim()) ||
                layerName;

              const wrap = document.createElement("div");
              wrap.className = "vrt-map-popup";

              const titleEl = document.createElement("div");
              titleEl.className = "vrt-map-popup-title";
              titleEl.textContent = rawName;
              wrap.appendChild(titleEl);

              const subEl = document.createElement("div");
              subEl.className = "vrt-map-popup-meta";
              subEl.textContent = layerName;
              wrap.appendChild(subEl);

              popupRef.current?.remove();
              popupRef.current = new maplibregl.Popup({ offset: 10, maxWidth: "240px" })
                .setLngLat(e.lngLat)
                .setDOMContent(wrap)
                .addTo(map);
            };

            const onMouseMove = (e: maplibregl.MapMouseEvent) => {
              const feats = map.queryRenderedFeatures(e.point, { layers: clickableLayerIds });
              map.getCanvas().style.cursor = feats.length > 0 ? "pointer" : "";
            };

            map.on("click", onFeatureClick);
            map.on("mousemove", onMouseMove);
            cleanups.push(() => {
              map.off("click", onFeatureClick);
              map.off("mousemove", onMouseMove);
            });
          }
        },
      );

      return () => {
        controller.abort();
        for (const fn of cleanups) fn();
      };
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [mode, mapReady, mappedProperties, activeProperty, selectedLayer, selectedEnabledLayers, role, staff, queryClient]);

  if (!mapboxToken || webglError) {
    return (
      <div className="vrt-map-empty" data-testid="state-map-unavailable">
        <p className="vrt-map-empty-title">The map is unavailable right now.</p>
      </div>
    );
  }

  return (
    <div className="vrt-map-stage" data-testid="dashboard-map-stage">
      <div ref={containerRef} className="vrt-map-canvas" />
      <div className="vrt-map-style-toggle" role="group" aria-label="Map style">
        <button
          type="button"
          className={"vrt-map-style-btn" + (basemap === "map" ? " is-active" : "")}
          aria-pressed={basemap === "map"}
          onClick={() => handleBasemapChange("map")}
          data-testid="button-basemap-map"
        >
          Map
        </button>
        <button
          type="button"
          className={"vrt-map-style-btn" + (basemap === "satellite" ? " is-active" : "")}
          aria-pressed={basemap === "satellite"}
          onClick={() => handleBasemapChange("satellite")}
          data-testid="button-basemap-satellite"
        >
          Satellite
        </button>
      </div>
      {loadingLayers && (
        <div className="vrt-map-loading-pill" aria-live="polite">
          Loading layer…
        </div>
      )}
      {mode === "overview" && unmappedCount > 0 && (
        <div className="vrt-map-unmapped-note" data-testid="text-unmapped-properties">
          {unmappedCount === 1
            ? "1 property has nothing mapped yet"
            : `${unmappedCount} properties have nothing mapped yet`}
        </div>
      )}
    </div>
  );
}
