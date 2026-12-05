import { useRef, type ReactNode } from "react";
import { useFocusTrap } from "../schedule/useFocusTrap";

/** Focus-trapped modal reusing the SC2 overlay/dialog look. Escape and backdrop close. */
export default function Modal({ title, onClose, children, testId, wide }: { title: string; onClose: () => void; children: ReactNode; testId: string; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(ref, onClose);
  const id = "ce-dlg-" + testId;
  return (
    <div className="ce-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={"ce-dialog" + (wide ? " ce-dialog--wide" : "")} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref} onKeyDown={onKeyDown} tabIndex={-1} data-testid={testId}>
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </div>
  );
}
