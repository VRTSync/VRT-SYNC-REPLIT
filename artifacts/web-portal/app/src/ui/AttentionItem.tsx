import type { ReactNode } from "react";
import { Icon, type IconName } from "../shell/icons";
import type { StatTone } from "./StatStrip";

export interface AttentionItemProps {
  icon: IconName;
  tone?: StatTone;
  title: string;
  detail?: ReactNode;
  actions?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * Actionable row for "Needs you" lists with a 3px coloured left edge, tinted icon tile, title, detail, and button row.
 */
export function AttentionItem({
  icon,
  tone = "wait",
  title,
  detail,
  actions,
  className,
  "data-testid": testId,
}: AttentionItemProps) {
  return (
    <div
      className={["vrt-attn", `vrt-tone--${tone}`, className ?? ""].filter(Boolean).join(" ")}
      data-testid={testId}
    >
      <div className="vrt-attn-icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </div>
      <div className="vrt-attn-body">
        <div className="vrt-attn-title">{title}</div>
        {detail && <div className="vrt-attn-detail">{detail}</div>}
        {actions && <div className="vrt-attn-actions">{actions}</div>}
      </div>
    </div>
  );
}
