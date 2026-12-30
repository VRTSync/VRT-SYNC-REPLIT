import { useEffect, useRef, useState } from "react";
import { Icon } from "../shell/icons";

export function More({ name, items, testId }: { name: string; items: { label: string; danger?: boolean; run?: () => void; href?: string }[]; testId: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  const shut = () => {
    setOpen(false);
    ref.current?.querySelector("button")?.focus();
  };
  return (
    <span ref={ref} className="dc-more" onKeyDown={(e) => {
      if (e.key === "Escape" && open) { e.stopPropagation(); shut(); }
      if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const all = [...ref.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
        const at = all.indexOf(document.activeElement as HTMLElement);
        all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }
    }}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={"More for " + name} onClick={() => setOpen(!open)} data-testid={testId}>
        <Icon name="dots" size={18} />
      </button>
      {open && (
        <span className="dc-menu" role="menu">
          {items.map((i) =>
            i.href ? (
              <a key={i.label} role="menuitem" href={i.href} onClick={() => setOpen(false)}>{i.label}</a>
            ) : (
              <button key={i.label} type="button" role="menuitem" className={i.danger ? "is-danger" : ""} onClick={() => { setOpen(false); i.run?.(); }}>{i.label}</button>
            ),
          )}
        </span>
      )}
    </span>
  );
}
