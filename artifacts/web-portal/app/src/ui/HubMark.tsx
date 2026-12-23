import { useId } from "react";

/** SyncHub's hexagon mark. Ids are per instance so two marks on a page don't share a gradient. */
export function HubMark({ size = 30 }: { size?: number }) {
  const id = useId();
  const fill = "hg" + id;
  const clip = "hc" + id;
  const hex = "M12 1.2 22 6.9v12.2L12 24.8 2 19.1V6.9z";
  return (
    <svg width={size} height={Math.round((size * 26) / 24)} viewBox="0 0 24 26" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3fd3bd" />
          <stop offset=".5" stopColor="#1f8f93" />
          <stop offset="1" stopColor="#16324f" />
        </linearGradient>
        <clipPath id={clip}><path d={hex} /></clipPath>
      </defs>
      <path d={hex} fill={`url(#${fill})`} />
      <g clipPath={`url(#${clip})`} fill="#fff" opacity=".1">
        <path d="M-2 14 14 -2h4L2 14z" />
        <path d="M6 26 26 6v5L11 26z" />
      </g>
      <path d={hex} fill="none" stroke="#7ee8d9" strokeWidth=".7" strokeLinejoin="round" />
      <path d="M12 1.8 13 12 21.6 13 13 14 12 24.2 11 14 2.4 13 11 12z" fill="#fff" />
      <circle cx="12" cy="13" r="3" fill="#fff" />
      <circle cx="12" cy="13" r="1.8" fill="#0C1D31" />
      <g fill="#7ee8d9">
        <circle cx="22" cy="6.9" r="1.25" />
        <circle cx="2" cy="19.1" r="1.25" />
        <circle cx="22" cy="19.1" r="1.25" />
        <circle cx="2" cy="6.9" r="1.25" />
      </g>
    </svg>
  );
}
