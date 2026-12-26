import { useEffect, useState, useRef } from "react";
import { addProtocol, removeProtocol, type Map as GL } from "maplibre-gl";
import { create, setup } from "./engine";
import { tileLoader, hidePictures } from "./imagery";
import type { BasemapKind } from "./basemap";
let nextSource = 0;
export function useEngine(token: string | undefined, kind: BasemapKind) {
  const container = useRef<HTMLDivElement>(null);
  const [map, set] = useState<GL>(),
    [losses, lose] = useState(0),
    [error, fail] = useState(false);
  useEffect(() => {
    if (losses >= 2 || !container.current) return;
    const el = container.current;
    let instance: GL;
    try {
      instance = create(el);
    } catch {
      lose(2);
      return;
    }
    const init = () => {
      setup(instance);
      set(instance);
    };
    instance.once("style.load", init);
    instance.once("webglcontextlost", () => {
      set(undefined);
      lose((n) => n + 1);
    });
    const ro = new ResizeObserver(() => instance.resize());
    ro.observe(el);
    const stop = () => instance.stop();
    el.addEventListener("wheel", stop, true);
    instance.on("dragstart", stop);
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", stop, true);
      instance.off("style.load", init);
      instance.remove();
    };
  }, [losses]);
  useEffect(() => {
    if (!map || !token) return;
    fail(false);
    const protocol = "mpimage" + ++nextSource;
    let live = true;
    const fallback = () => {
      if (!live) return;
      fail(true);
      hidePictures(map);
    };
    const problem = (event: { sourceId?: string }) => {
      if (event.sourceId === "basemap") fallback();
    };
    addProtocol(protocol, tileLoader(token, kind, fallback));
    map.on("error", problem);
    map.addSource("basemap", { type: "raster", tiles: [protocol + "://{z}/{x}/{y}"], tileSize: 512 });
    map.addLayer({ id: "pictures", type: "raster", source: "basemap" }, "mask");
    return () => {
      live = false;
      map.off("error", problem);
      if (map.getStyle()?.layers) {
        if (map.getLayer("pictures")) map.removeLayer("pictures");
        if (map.getSource("basemap")) map.removeSource("basemap");
      }
      removeProtocol(protocol);
    };
  }, [map, token, kind]);
  return { map, container, unavailable: losses >= 2, pictures: error || token === "" };
}
