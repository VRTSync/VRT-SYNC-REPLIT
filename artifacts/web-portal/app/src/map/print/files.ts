import type { Fonts } from "./pdf";
import regular from "./inter-400.ttf?url";
import bold from "./inter-700.ttf?url";
import heavy from "./inter-800.ttf?url";
let kept: Promise<Fonts> | undefined;
/** The page letters, fetched once. */
export const fonts = () =>
  (kept ??= Promise.all(
    [regular, bold, heavy].map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw Error("A font did not load");
      return new Uint8Array(await r.arrayBuffer());
    }),
  ).then(([a, b, c]) => ({ 400: a, 700: b, 800: c }))).catch((e) => {
    kept = undefined;
    throw e;
  });
