import { memo } from "react";
import type { Ink, Op, P, Page } from "./page";
/** A page drawn in the browser, for the preview and for the browser's own print window. */
const d = (rings: P[][], open?: boolean) =>
  rings.map((r) => "M" + r.map(([x, y]) => x.toFixed(2) + " " + y.toFixed(2)).join("L") + (open ? "" : "Z")).join("");
const ink = (o: Ink) => ({
  fill: o.fill ?? "none",
  stroke: o.stroke,
  strokeWidth: o.stroke ? (o.sw ?? 1) : undefined,
  strokeDasharray: o.dash?.join(" "),
  strokeLinejoin: "round" as const,
  opacity: o.op,
});
function draw(ops: Op[], urls: Map<string, string>, id: string) {
  return ops.map((o, i) => {
    switch (o.k) {
      case "path":
        return <path key={i} d={d(o.d, o.open)} fillRule="evenodd" strokeLinecap={o.open ? "round" : undefined} {...ink(o)} />;
      case "rect":
        return <rect key={i} x={o.x} y={o.y} width={o.w} height={o.h} rx={o.r} {...ink(o)} />;
      case "dot":
        return <circle key={i} cx={o.x} cy={o.y} r={o.r} {...ink(o)} />;
      case "text":
        return (
          <text key={i} x={o.x} y={o.y} fontSize={o.size} fontWeight={o.w} fill={o.fill}>
            {o.s}
          </text>
        );
      case "img": {
        const href = urls.get(o.key);
        return href ? (
          <image key={i} href={href} x={o.x} y={o.y} width={o.w} height={o.h} preserveAspectRatio="none" />
        ) : null;
      }
      default:
        return (
          <g key={i} clipPath={`url(#${id}-${i})`}>
            <clipPath id={`${id}-${i}`}>
              <rect x={o.x} y={o.y} width={o.w} height={o.h} />
            </clipPath>
            {draw(o.ops, urls, `${id}-${i}`)}
          </g>
        );
    }
  });
}
export const Paper = memo(function Paper({ page, urls, id }: { page: Page; urls: Map<string, string>; id: string }) {
  return (
    <svg
      viewBox={`0 0 ${page.w} ${page.h}`}
      width={page.w / 72 + "in"}
      height={page.h / 72 + "in"}
      role="img"
      aria-label={page.title}
      fontFamily="Inter, sans-serif"
      style={{ fontKerning: "none" }}
    >
      {draw(page.ops, urls, id)}
    </svg>
  );
});
