import { useEffect, useRef } from "react";
export function SectionTabs<T extends string>({
  label,
  testId,
  tabs,
  active,
  select,
}: {
  label: string;
  testId: string;
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  select: (id: T) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = strip.current,
      tab = node?.querySelector<HTMLElement>("[aria-selected=true]");
    if (node && tab && node.scrollWidth > node.clientWidth) {
      const diff =
        tab.getBoundingClientRect().left - node.getBoundingClientRect().left;
      node.scrollLeft +=
        diff < 0
          ? diff
          : Math.max(0, diff + tab.offsetWidth - node.clientWidth);
    }
  }, [active]);
  return (
    <div
      ref={strip}
      className="usr-tabs"
      role="tablist"
      aria-label={label}
      data-testid={testId}
    >
      {tabs.map(({ id, label, count }, i) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === active}
          className={"usr-tab" + (active === id ? " is-active" : "")}
          onClick={() => select(id)}
          data-testid={"tab-" + id}
          onKeyDown={(e) => {
            const next = (
              {
                ArrowRight: (i + 1) % tabs.length,
                ArrowLeft: (i + tabs.length - 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              } as Record<string, number>
            )[e.key];
            if (typeof next === "number") {
              e.preventDefault();
              (strip.current?.children[next] as HTMLElement)?.focus();
              select(tabs[next].id);
            }
          }}
        >
          <span>{label}</span>
          {count !== undefined && <span className="usr-tab-pill">{count}</span>}
        </button>
      ))}
    </div>
  );
}
