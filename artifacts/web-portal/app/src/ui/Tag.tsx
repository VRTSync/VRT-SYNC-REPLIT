import type { ReactNode } from "react";

export interface TagProps {
  children: ReactNode;
  tone?: "dark" | "light";
  caps?: boolean;
  className?: string;
  "data-testid"?: string;
}

/**
 * Teal pill for role badges (`caps`) and short counts.
 * Defaults to dark-surface styling (e.g. inside `PageBand`); pass `tone="light"` on white cards.
 */
export function Tag({ children, tone = "dark", caps = false, className, "data-testid": testId }: TagProps) {
  const cls = [
    "vrt-tag",
    tone === "light" ? "vrt-tag--light" : "",
    caps ? "vrt-tag--caps" : "",
    className ?? "",
  ].filter(Boolean).join(" ");

  return <span className={cls} data-testid={testId}>{children}</span>;
}
