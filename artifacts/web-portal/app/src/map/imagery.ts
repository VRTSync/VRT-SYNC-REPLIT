import type { Map as GL } from "maplibre-gl";
import { basemapTiles, type BasemapKind } from "./basemap";

// A failed raster must still supply a bindable texture until MapLibre stops
// drawing the layer. This transparent 1px PNG leaves the plain background visible.
const transparent =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
export const blankTile = () => Uint8Array.from(atob(transparent), (c) => c.charCodeAt(0)).buffer;
async function decode(blob: Blob) {
  if (typeof createImageBitmap === "function") return createImageBitmap(blob);
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function tileLoader(
  token: string,
  kind: BasemapKind,
  failed: () => void,
  read = fetch,
  bitmap = decode,
) {
  const [template] = basemapTiles(token, kind);
  let offline = false;
  let succeeded = false;
  const failures = new Set<string>();
  return async ({ url }: { url: string }, { signal }: AbortController) => {
    const parts = /^mpimage\d+:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
    if (offline || !parts) return { data: blankTile() };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const target = template.replace("{z}", parts[1]).replace("{x}", parts[2]).replace("{y}", parts[3]);
        const res = await read(target, { signal, credentials: "omit" });
        if (!res.ok) throw Error("Picture unavailable");
        const data = await bitmap(await res.blob());
        if (!data.width || !data.height) throw Error("Empty picture");
        succeeded = true;
        failures.clear();
        return {
          data,
          cacheControl: res.headers.get("cache-control") || undefined,
          expires: res.headers.get("expires") || undefined,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        if (attempt === 0 && !offline) continue;
        if (!succeeded && !offline && failures.add(url).size >= 2) {
          offline = true;
          failed();
        }
        break;
      }
    }
    return { data: blankTile() };
  };
}

export function hidePictures(map: GL) {
  if (map.getLayer("pictures")) map.setLayoutProperty("pictures", "visibility", "none");
}
