import { WIDTHS, type Weight } from "./fonts";
import { code, type Ink, type Op, type P, type Page } from "./page";
/**
 * Writes the pages as a PDF: shapes, text and pictures only, which is all a printed map needs.
 * Text stays text, so it is sharp at any size and can be searched.
 */
export type Image = { bytes: Uint8Array; width: number; height: number; kind: "jpeg" | "rgba" };
export type Fonts = Record<Weight, Uint8Array>;
const n = (v: number) => (Math.abs(v) < 0.0005 ? "0" : String(Math.round(v * 1000) / 1000));
const rgb = (hex: string) => {
  const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, "$&$&") : hex;
  return [1, 3, 5].map((i) => n((parseInt(h.slice(i, i + 2), 16) || 0) / 255)).join(" ");
};
const escape = (s: string) => s.replace(/[\\()]/g, "\\$&");
const winAnsi = (s: string) => [...s].map((c) => String.fromCharCode(code(c) || 63)).join("");
const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const utf16 = (s: string) => "<FEFF" + [...Array(s.length)].map((_, i) => s.charCodeAt(i).toString(16).padStart(4, "0")).join("") + ">";
async function squeeze(data: Uint8Array): Promise<{ data: Uint8Array; filter: string }> {
  if (typeof CompressionStream !== "function") return { data, filter: "" };
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return { data: new Uint8Array(await new Response(stream).arrayBuffer()), filter: "/Filter/FlateDecode" };
}
const bend = 0.5523;
function round(x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  const c = r * (1 - bend),
    [e, b] = [x + w, y + h];
  return [
    [x + r, y, "m"], [e - r, y, "l"], [e - c, y, e, y + c, e, y + r, "c"], [e, b - r, "l"], [e, b - c, e - c, b, e - r, b, "c"],
    [x + r, b, "l"], [x + c, b, x, b - c, x, b - r, "c"], [x, y + r, "l"], [x, y + c, x + c, y, x + r, y, "c"], ["h"],
  ].map((p) => p.map((v) => (typeof v === "number" ? n(v) : v)).join(" ")).join("\n");
}
const outline = (d: P[][], open?: boolean) =>
  d.map((r) => r.map(([x, y], i) => `${n(x)} ${n(y)} ${i ? "l" : "m"}`).join("\n") + (open ? "" : "\nh")).join("\n");
export async function pdf(pages: Page[], images: Map<string, Image>, fonts: Fonts, title: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [],
    offsets: number[] = [];
  let size = 0;
  const add = (b: Uint8Array | string) => {
    const bytes = typeof b === "string" ? latin(b) : b;
    parts.push(bytes);
    size += bytes.length;
  };
  let next = 1;
  const reserve = () => next++;
  const object = (id: number, body: string, stream?: Uint8Array) => {
    offsets[id] = size;
    add(`${id} 0 obj\n${body}\n`);
    if (stream) {
      add("stream\n");
      add(stream);
      add("\nendstream\n");
    }
    add("endobj\n");
  };
  add("%PDF-1.5\n%\xe2\xe3\xcf\xd3\n");
  const catalog = reserve(),
    tree = reserve(),
    info = reserve();
  const face: Partial<Record<Weight, number>> = {};
  for (const w of [400, 700, 800] as Weight[]) {
    const [font, about, file] = [reserve(), reserve(), reserve()];
    face[w] = font;
    const packed = await squeeze(fonts[w]);
    object(file, `<</Length ${packed.data.length}/Length1 ${fonts[w].length}${packed.filter}>>`, packed.data);
    object(about, `<</Type/FontDescriptor/FontName/VRTSNC+Inter-${w}/Flags 32/FontBBox[-800 -300 2700 1100]/ItalicAngle 0/Ascent 969/Descent -241/CapHeight 728/StemV ${w / 5}/FontFile2 ${file} 0 R>>`);
    object(font, `<</Type/Font/Subtype/TrueType/BaseFont/VRTSNC+Inter-${w}/Encoding/WinAnsiEncoding/FirstChar 32/LastChar 255/Widths[${WIDTHS[w].join(" ")}]/FontDescriptor ${about} 0 R>>`);
  }
  const pictures = new Map<string, { id: number; name: string }>();
  async function image(key: string) {
    const known = pictures.get(key);
    if (known) return known;
    const img = images.get(key);
    if (!img) return;
    const entry = { id: reserve(), name: "I" + pictures.size };
    pictures.set(key, entry);
    const head = `/Type/XObject/Subtype/Image/Width ${img.width}/Height ${img.height}/BitsPerComponent 8`;
    if (img.kind === "jpeg") object(entry.id, `<<${head}/ColorSpace/DeviceRGB/Filter/DCTDecode/Length ${img.bytes.length}>>`, img.bytes);
    else {
      const count = img.width * img.height,
        color = new Uint8Array(count * 3),
        alpha = new Uint8Array(count);
      for (let i = 0; i < count; i++) {
        color.set(img.bytes.subarray(i * 4, i * 4 + 3), i * 3);
        alpha[i] = img.bytes[i * 4 + 3];
      }
      const mask = reserve(),
        [c, a] = await Promise.all([squeeze(color), squeeze(alpha)]);
      object(mask, `<<${head}/ColorSpace/DeviceGray/Length ${a.data.length}${a.filter}>>`, a.data);
      object(entry.id, `<<${head}/ColorSpace/DeviceRGB/SMask ${mask} 0 R/Length ${c.data.length}${c.filter}>>`, c.data);
    }
    return entry;
  }
  const states = new Map<number, string>();
  const ids: number[] = [];
  for (const page of pages) {
    const out: string[] = [`1 0 0 -1 0 ${n(page.h)} cm`],
      used = new Map<string, number>();
    const ink = (o: Ink, path: string) => {
      const op = o.op ?? 1;
      if (!states.has(op)) states.set(op, "G" + states.size);
      out.push("q", `/${states.get(op)} gs`);
      if (o.fill) out.push(rgb(o.fill) + " rg");
      if (o.stroke) out.push(rgb(o.stroke) + " RG", n(o.sw ?? 1) + " w 1 j 1 J");
      if (o.dash) out.push(`0 J [${o.dash.map(n).join(" ")}] 0 d`);
      out.push(path, o.fill && o.stroke ? "B*" : o.fill ? "f*" : o.stroke ? "S" : "n", "Q");
    };
    const draw = async (ops: Op[]) => {
      for (const o of ops) {
        if (o.k === "path") {
          const d = o.d.filter((r) => r.length > 1);
          if (d.length) ink(o, outline(d, o.open));
        } else if (o.k === "rect") ink(o, o.r ? round(o.x, o.y, o.w, o.h, o.r) : `${n(o.x)} ${n(o.y)} ${n(o.w)} ${n(o.h)} re`);
        else if (o.k === "dot") ink(o, round(o.x - o.r, o.y - o.r, o.r * 2, o.r * 2, o.r));
        else if (o.k === "text") out.push(`BT /F${o.w} ${n(o.size)} Tf ${rgb(o.fill)} rg 1 0 0 -1 ${n(o.x)} ${n(o.y)} Tm (${escape(winAnsi(o.s))}) Tj ET`);
        else if (o.k === "img") {
          const i = await image(o.key);
          if (!i) continue;
          used.set(i.name, i.id);
          out.push(`q ${n(o.w)} 0 0 ${n(-o.h)} ${n(o.x)} ${n(o.y + o.h)} cm /${i.name} Do Q`);
        } else {
          out.push(`q ${n(o.x)} ${n(o.y)} ${n(o.w)} ${n(o.h)} re W n`);
          await draw(o.ops);
          out.push("Q");
        }
      }
    };
    await draw(page.ops);
    const packed = await squeeze(latin(out.join("\n"))),
      [content, id] = [reserve(), reserve()];
    object(content, `<</Length ${packed.data.length}${packed.filter}>>`, packed.data);
    const gs = [...states].map(([op, name]) => `/${name}<</ca ${n(op)}/CA ${n(op)}>>`).join("");
    object(
      id,
      `<</Type/Page/Parent ${tree} 0 R/MediaBox[0 0 ${n(page.w)} ${n(page.h)}]/Contents ${content} 0 R/Resources<</Font<<${([400, 700, 800] as Weight[]).map((w) => `/F${w} ${face[w]} 0 R`).join("")}>>/ExtGState<<${gs}>>/XObject<<${[...used].map(([k, v]) => `/${k} ${v} 0 R`).join("")}>>>>>>`,
    );
    ids.push(id);
  }
  object(tree, `<</Type/Pages/Count ${ids.length}/Kids[${ids.map((i) => i + " 0 R").join(" ")}]>>`);
  object(info, `<</Title${utf16(title)}/Producer(VRTSync)>>`);
  object(catalog, `<</Type/Catalog/Pages ${tree} 0 R/ViewerPreferences<</PrintScaling/None/DisplayDocTitle true>>>>`);
  const start = size;
  add(`xref\n0 ${next}\n0000000000 65535 f \n`);
  for (let i = 1; i < next; i++) add(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  add(`trailer\n<</Size ${next}/Root ${catalog} 0 R/Info ${info} 0 R>>\nstartxref\n${start}\n%%EOF\n`);
  const file = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    file.set(p, at);
    at += p.length;
  }
  return file;
}
