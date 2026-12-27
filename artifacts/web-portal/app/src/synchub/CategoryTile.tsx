import type { ReactNode } from "react";
import { Icon } from "../shell/icons";
import type { HubRow } from "./api";
const CATEGORY_ICON: Record<string, ReactNode> = {
  irrigation: <path d="M12 2.7s7 7.1 7 12.3a7 7 0 0 1-14 0C5 9.8 12 2.7 12 2.7z" />,
  tree: <path d="M12 22v-6M8 16h8l-2-4h2l-4-8-4 8h2z" />,
  buildings: <path d="M4 21V5l8-3v19M12 8l8 2v11M2 21h20M7.5 8h1M7.5 12h1M7.5 16h1M15.5 13h1M15.5 17h1" />,
  pavement: <path d="M7 3 3 21M17 3l4 18M12 4v3M12 11v3M12 18v3" />,
  amenities: (
    <path d="M2 17c2 0 2-1.4 4-1.4S8 17 10 17s2-1.4 4-1.4S16 17 18 17s2-1.4 4-1.4M2 21c2 0 2-1.4 4-1.4S8 21 10 21s2-1.4 4-1.4S16 21 18 21s2-1.4 4-1.4M8 13V5a2 2 0 0 1 4 0M16 13V5a2 2 0 0 1 4 0M8 9h8" />
  ),
  site: <path d="M12 21s7-6.2 7-11.500A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z" />,
  snow: <path d="M12 2v20M4.9 6.5l14.2 11M19.1 6.5 4.9 17.5M9 4l3 2 3-2M9 20l3-2 3 2" />,
};

export function CategoryTile({ row }: { row: Pick<HubRow, "category"> }) {
  return (
    <span className={"sh-tile cat-" + row.category} aria-hidden="true">
      <CategoryIcon category={row.category} />
    </span>
  );
}

export function CategoryIcon({ category }: { category: string }) {
  return category === "landscape" ? (
    <Icon name="leaf" size={20} />
  ) : (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {CATEGORY_ICON[category]}
    </svg>
  );
}
