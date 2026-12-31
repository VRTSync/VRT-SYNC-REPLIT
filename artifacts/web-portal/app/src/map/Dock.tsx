import type { ReactNode } from "react";
import { ViewIcon } from "./Phone";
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
          <button key={v} title={v} data-testid={"view-" + v} aria-pressed={v === active} onClick={() => select(v)}>
            <ViewIcon view={v} />
            <span>{v}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
