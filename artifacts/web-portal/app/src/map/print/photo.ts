import { Map as GL } from "maplibre-gl";
import { basemapTiles } from "../basemap";
import mapbox from "../mapbox.svg";
import { unproject, type Picture } from "./layout";
import type { Image as Printed } from "./pdf";
/** Satellite pictures and logos for printed maps. */
export type Photo = Printed & { url: string };
const DPI = 190;
// Asking for a little more map than the page has points brings in sharper pictures and smaller street names.
const SCALE = 1.35;
/** Draws one part of the map off screen and hands back a JPEG. */
export async function photo(token: string, p: Picture, signal: AbortSignal): Promise<Photo> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-99999px;top:0;width:${p.w * SCALE}px;height:${p.h * SCALE}px`;
  document.body.append(host);
  let map: GL | undefined;
  try {
    const [w, n] = unproject([p.view[0], p.view[1]]),
      [e, s] = unproject([p.view[2], p.view[3]]);
    map = new GL({
      container: host,
      style: {
        version: 8,
        sources: { basemap: { type: "raster", tiles: basemapTiles(token, "satellite"), tileSize: 512 } },
        layers: [
          { id: "paper", type: "background", paint: { "background-color": "#fff" } },
          // Paper is darker than a screen, so the darkest parts are lifted.
          { id: "pictures", type: "raster", source: "basemap", paint: { "raster-brightness-min": 0.13, "raster-fade-duration": 0 } },
        ],
      },
      bounds: [w, s, e, n],
      fitBoundsOptions: { padding: 0 },
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      pixelRatio: DPI / 72 / SCALE,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    const live = map;
    await new Promise<void>((done, fail) => {
      let failed = false;
      const timer = setTimeout(() => fail(Error("The picture took too long")), 45000);
      const stop = (e?: Error) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", quit);
        if (e) fail(e);
        else done();
      };
      const quit = () => stop(new DOMException("Stopped", "AbortError"));
      signal.addEventListener("abort", quit);
      if (signal.aborted) return quit();
      live.on("error", () => (failed = true));
      live.once("webglcontextlost", () => stop(Error("The picture could not be drawn")));
      live.once("idle", () => stop(failed ? Error("The picture did not load") : undefined));
    });
    const canvas = map.getCanvas();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
    if (!blob) throw Error("The picture could not be saved");
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width: canvas.width,
      height: canvas.height,
      kind: "jpeg",
      url: URL.createObjectURL(blob),
    };
  } finally {
    map?.remove();
    host.remove();
  }
}
async function logo(src: string, w: number, h: number): Promise<Photo> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d")!;
  c.drawImage(img, 0, 0, w, h);
  return { bytes: new Uint8Array(c.getImageData(0, 0, w, h).data.buffer), width: w, height: h, kind: "rgba", url: src };
}
export const logos = async () =>
  new Map([
    ["vrtsync", await logo("/portal-static/brand/mark.svg", 192, 232)],
    ["mapbox", await logo(mapbox, 528, 138)],
  ]);
