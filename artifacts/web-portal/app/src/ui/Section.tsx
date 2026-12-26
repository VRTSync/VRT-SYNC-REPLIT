import type { ReactNode } from "react";
import { Icon, type IconName } from "../shell/icons";

export type SectionTone = "teal" | "red" | "amber" | "navy" | "gray";

export interface SectionProps {
  title: string;
  icon: IconName | React.ReactElement;
  tone?: SectionTone;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  headingId?: string;
  className?: string;
  "data-testid"?: string;
}

/**
 * White card with a toned uppercase header strip, 4px accent bar, optional count pill, and right-side action.
 * Pass `flush` to remove body padding when rendering edge-to-edge lists or tables.
 */
export function Section({
  title,
  icon,
  tone = "teal",
  count,
  action,
  children,
  flush = false,
  headingId,
  className,
  "data-testid": testId,
}: SectionProps) {
  return (
    <section
      className={["vrt-sec", `vrt-sec--${tone}`, className ?? ""].filter(Boolean).join(" ")}
      aria-labelledby={headingId}
      data-testid={testId}
    >
      <div className="vrt-sec-hd">
        <div className="vrt-sec-title-wrap">
          <h2 id={headingId} className="vrt-sec-title">
            {typeof icon === "string" ? <Icon name={icon} size={15} className="vrt-sec-icon" /> : icon}
            <span>{title}</span>
          </h2>
        </div>
        {(count !== undefined || action) && (
          <div className="vrt-sec-right">
            {count !== undefined && (
              <span className={"vrt-sec-count" + (count === 0 ? " vrt-sec-count--zero" : "")}>
                {count}
              </span>
            )}
            {action}
          </div>
        )}
      </div>
      <div className={"vrt-sec-body" + (flush ? " vrt-sec-body--flush" : "")}>
        {children}
      </div>
    </section>
  );
}
