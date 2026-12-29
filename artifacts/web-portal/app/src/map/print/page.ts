import { WIDTHS, type Weight } from "./fonts";
/** One printed page, as shapes in points (72 to an inch) from the top left. Preview.tsx and pdf.ts both draw it. */
export type P = [number, number];
export type Ink = { fill?: string; stroke?: string; sw?: number; op?: number; dash?: number[] };
export type Op =
  | ({ k: "path"; d: P[][]; open?: boolean } & Ink)
  | ({ k: "rect"; x: number; y: number; w: number; h: number; r?: number } & Ink)
  | ({ k: "dot"; x: number; y: number; r: number } & Ink)
  | { k: "text"; x: number; y: number; s: string; size: number; w: Weight; fill: string }
  | { k: "img"; key: string; x: number; y: number; w: number; h: number }
  | { k: "clip"; x: number; y: number; w: number; h: number; ops: Op[] };
export type Page = { w: number; h: number; title: string; ops: Op[] };
export const INK = "#0c1d31",
  SOFT = "#475569",
  LINE = "#cbd5e1";

const special: Record<string, number> = Object.fromEntries(
  [..."€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"].map((c, i) => [c, 128 + i]),
);
const unprinted = "\u0081\u008d\u008f\u0090\u009dƒ†‡‰ŠŽšžŸ\u007f\u00ad";
/** The page font has the Windows-1252 letters. Accents outside it are dropped; anything else becomes a "?". */
export function clean(s: string) {
  return [...s.replace(/\s+/g, " ")]
    .map((c) => {
      if (code(c) && !unprinted.includes(c)) return c;
      const plain = c.normalize("NFD")[0];
      return code(plain) && !unprinted.includes(plain) ? plain : "?";
    })
    .join("");
}
export function code(c: string) {
  const n = c.charCodeAt(0);
  return c.length > 1 ? 0 : (special[c] ?? ((n >= 32 && n < 127) || (n >= 160 && n < 256) ? n : 0));
}
export function wide(s: string, size: number, w: Weight) {
  let n = 0;
  for (const c of s) n += WIDTHS[w][code(c) - 32] ?? 0;
  return (n * size) / 1000;
}
/** Breaks text into lines that fit. A word longer than the line is cut. */
export function wrap(s: string, size: number, w: Weight, max: number) {
  const lines: string[] = [];
  let line = "";
  for (let word of clean(s).trim().split(" ")) {
    const next = line ? line + " " + word : word;
    if (wide(next, size, w) <= max) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    while (wide(word, size, w) > max && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && wide(word.slice(0, n), size, w) > max) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}
/** One line, ending in "…" when it would not fit. */
export function short(s: string, size: number, w: Weight, max: number) {
  s = clean(s).trim();
  if (wide(s, size, w) <= max) return s;
  while (s && wide(s + "…", size, w) > max) s = s.slice(0, -1);
  return s.trimEnd() + "…";
}
export function text(
  x: number,
  y: number,
  s: string,
  size: number,
  w: Weight = 400,
  fill = INK,
  at: "left" | "middle" | "right" = "left",
): Op {
  s = clean(s);
  const width = at === "left" ? 0 : wide(s, size, w);
  return { k: "text", x: x - (at === "middle" ? width / 2 : width), y, s, size, w, fill };
}
/** Text centered on a spot, up and down as well. 0.7275 is the height of Inter's capitals. */
export const mid = (x: number, y: number, s: string, size: number, w: Weight = 800, fill = "#fff") =>
  text(x, y + size * 0.36375, s, size, w, fill, "middle");
/** White letters, or dark ones on a light color such as yellow. */
export function on(hex: string) {
  const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex;
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? INK : "#fff";
}
