import type { ReactNode } from "react";
import { Icon } from "../shell/icons";
import type { HubRow } from "./api";
const CATEGORY_ICON: Record<string, ReactNode> = {
  irrigation: <path d="M12 2.7s7 7.1 7 12.3a7 7 0 0 1-14 0C5 9.8 12 2.7 12 2.7z" />,
  tree: <path d="M12 22v-6M8 16h8l-2-4h2l-4-8-4 8h2z" />,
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
