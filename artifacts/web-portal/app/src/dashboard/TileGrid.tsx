import { HubMark } from "../ui/HubMark";
import { Link } from "wouter";
import { navFor } from "../nav";
import { Icon } from "../shell/icons";
import { PageLabel } from "../ui/PageLabel";

export interface TileGridProps {
  role: string;
}

export function TileGrid({ role }: TileGridProps) {
  const items = navFor(role)
    .flatMap((group) => group.items)
    .filter((item) => item.href !== "/");

  if (items.length === 0) return null;

  return (
    <div className="vrt-tile-section" data-testid="section-tile-grid">
      <PageLabel>Everything in VRTSync</PageLabel>
      <div className="vrt-tile-grid">
        {items.map((item) => {
          const inner = (
            <>
              <span className="vrt-tile-icon" aria-hidden="true">
                {item.href === "/synchub" ? <HubMark size={18} /> : <Icon name={item.icon} size={20} />}
              </span>
              <span className="vrt-tile-label">{item.label}</span>
            </>
          );
          if (item.app) {
            return (
              <Link
                key={item.href}
                href={item.href}
                className="vrt-tile-card"
                data-testid={`tile-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
              >
                {inner}
              </Link>
            );
          }
          return (
            <a
              key={item.href}
              href={item.href}
              className="vrt-tile-card"
              data-testid={`tile-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
            >
              {inner}
            </a>
          );
        })}
      </div>
    </div>
  );
}
