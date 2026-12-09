import type { ReactNode } from "react";

export interface PageLabelProps {
  children: ReactNode;
  count?: number;
  className?: string;
  "data-testid"?: string;
}

/**
 * Uppercase page-level divider label between groups of cards, followed by a fading hairline and optional count pill.
 */
export function PageLabel({ children, count, className, "data-testid": testId }: PageLabelProps) {
  return (
    <div className={["vrt-plabel", className ?? ""].filter(Boolean).join(" ")} data-testid={testId}>
      <span>{children}</span>
      {count !== undefined && <span className="vrt-plabel-count">{count}</span>}
    </div>
  );
}
