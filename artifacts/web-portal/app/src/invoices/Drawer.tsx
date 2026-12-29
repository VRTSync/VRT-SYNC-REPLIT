import { useRef, type ReactNode } from "react";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { Icon } from "../shell/icons";

export function Drawer({ title, sub, icon, close, children, foot, testId }: {
  title: string;
  sub?: ReactNode;
  icon: ReactNode;
  close: () => void;
  children: ReactNode;
  foot?: ReactNode;
  testId: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const keys = useFocusTrap(ref, close, true);
  return (
    <div className="usr-overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="usr-drawer" onKeyDown={keys} data-testid={testId}>
        <div className="usr-drawer-band">
          <div className="usr-drawer-band-main">
            {icon}
            <div className="usr-drawer-band-copy">
              <h2 className="usr-drawer-title">{title}</h2>
              {sub && <div className="usr-drawer-sub">{sub}</div>}
            </div>
          </div>
          <button type="button" className="usr-close-btn" aria-label="Close" onClick={close} data-testid="invoice-close"><Icon name="close" size={18} /></button>
        </div>
        <div className="usr-drawer-body">{children}</div>
        {foot && <div className="inv-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function PdfDrop({ name, change, label = "Attach the invoice", hint = "PDF up to 20 MB", busy }: {
  name?: string;
  change: (file: File) => void;
  label?: string;
  hint?: string;
  busy?: boolean;
}) {
  return (
    <label className={"inv-link inv-drop" + (name ? " has-file" : "")}>
      <span className="inv-ico"><Icon name={name ? "file" : "upload"} size={18} /></span>
      <span><b>{busy ? "Attaching" : name || label}</b><small>{name ? "Choose a different file" : hint}</small></span>
      <input type="file" accept="application/pdf" disabled={busy} data-testid="invoice-file"
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) change(file); }} />
    </label>
  );
}
