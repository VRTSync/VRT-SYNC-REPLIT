import type { ReactNode } from "react";

export type StatTone = "safety" | "overdue" | "open" | "wait" | "done" | "count" | "count2" | "neutral";

export interface StatStripItem {
  value: ReactNode;
  label: string;
  tone: StatTone;
  selected?: boolean;
  onClick?: () => void;
  testId?: string;
  valueTestId?: string;
  compact?: boolean;
}

export interface StatStripProps {
  items: StatStripItem[];
  className?: string;
  "data-testid"?: string;
}

/**
 * Shared summary row of colour-coded stat cells with matching bottom underlines.
 * Clickable items render as buttons with an arrow indicator; stacks two per row below 600 px.
 */
export function StatStrip({ items, className, "data-testid": testId }: StatStripProps) {
  return (
    <div className={["vrt-strip", className ?? ""].filter(Boolean).join(" ")} data-testid={testId}>
      {items.map((item) => {
        const cls = [
          "vrt-strip-item",
          `vrt-tone--${item.tone}`,
          item.selected ? "is-selected" : "",
        ].filter(Boolean).join(" ");
        const content = (
          <>
            <span
              className={"vrt-strip-val" + (item.compact ? " vrt-strip-val--compact" : "")}
              data-testid={item.valueTestId}
            >
              {item.value}
            </span>
            <span className="vrt-strip-lbl">
              {item.label}
              {item.onClick && <span aria-hidden="true">→</span>}
            </span>
          </>
        );

        if (item.onClick) {
          return (
            <button
              key={item.testId ?? item.label}
              type="button"
              className={cls}
              aria-pressed={item.selected !== undefined ? item.selected : undefined}
              onClick={item.onClick}
              data-testid={item.testId}
            >
              {content}
            </button>
          );
        }

        return (
          <div key={item.testId ?? item.label} className={cls} data-testid={item.testId}>
            {content}
          </div>
        );
      })}
    </div>
  );
}
