import type { ReactNode } from "react";
import { Icon, type IconName } from "../shell/icons";
import { Tag } from "./Tag";

export interface PageBandProps {
  icon?: IconName;
  /** Drawn instead of `icon` when given. */
  iconNode?: ReactNode;
  kicker?: string;
  title: string;
  titleId?: string;
  /** Text becomes a pill; pass a node to draw your own. */
  tag?: ReactNode;
  person?: string;
  sub?: ReactNode;
  actions?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * Navy gradient header band with subtle contour texture for top-of-page context.
 * Secondary buttons inside `actions` render translucent white; primary buttons keep the teal gradient.
 */
export function PageBand({
  icon,
  iconNode,
  kicker,
  title,
  titleId,
  tag,
  person,
  sub,
  actions,
  className,
  "data-testid": testId,
}: PageBandProps) {
  return (
    <header className={["vrt-band", className ?? ""].filter(Boolean).join(" ")} data-testid={testId}>
      <div className="vrt-band-main">
        <div className="vrt-band-icon" aria-hidden="true">
          {iconNode ?? (icon && <Icon name={icon} size={22} />)}
        </div>
        <div className="vrt-band-copy">
          {kicker && <div className="vrt-band-kicker">{kicker}</div>}
          <div className="vrt-band-title-row">
            <h1 id={titleId} className="vrt-band-title" data-testid={titleId ? "text-page-title" : undefined}>{title}</h1>
            {typeof tag === "string" ? tag && <Tag caps>{tag}</Tag> : tag}
          </div>
          {person && <div className="vrt-band-person">{person}</div>}
          {sub && <div className="vrt-band-sub">{sub}</div>}
        </div>
      </div>
      {actions && <div className="vrt-band-actions">{actions}</div>}
    </header>
  );
}
