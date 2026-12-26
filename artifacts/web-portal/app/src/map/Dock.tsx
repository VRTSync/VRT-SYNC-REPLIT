import type { ReactNode } from "react";
import { Icon } from "../shell/icons";
import { CategoryIcon } from "../synchub/CategoryTile";
export function Dock({
  views,
  active,
  select,
  slider,
}: {
  views: string[];
  active: string;
  select: (v: string) => void;
  slider: ReactNode;
}) {
  if (views.length < 2) return null;
  return (
    <div id="mdockw">
      {slider}
      <nav className="mdock" aria-label="Map views">
        {views.map((v) => (
          <button key={v} data-testid={"view-" + v} aria-pressed={v === active} onClick={() => select(v)}>
            {["Water", "Snow", "Trees"].includes(v) ? (
              <CategoryIcon category={v === "Water" ? "irrigation" : v === "Trees" ? "tree" : "snow"} />
            ) : (
              <Icon name={v === "Work" ? "briefcase" : v === "Overview" ? "home" : "calendar"} size={20} />
            )}
            {v}
          </button>
        ))}
      </nav>
    </div>
  );
}
