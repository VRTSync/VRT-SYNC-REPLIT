export function Dock({ views, select }: { views: string[]; select: (v: string) => void }) {
  if (views.length < 2) return null;
  return (
    <div id="mdockw">
      <nav className="mdock">
        {views.map((v) => (
          <button key={v} data-testid={"view-" + v} aria-pressed={v === "Overview"} onClick={() => select(v)}>
            {v}
          </button>
        ))}
      </nav>
    </div>
  );
}
