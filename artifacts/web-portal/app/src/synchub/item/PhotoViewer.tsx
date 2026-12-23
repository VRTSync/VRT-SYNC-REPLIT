import { useRef, useState } from "react";
import { useFocusTrap } from "../../schedule/useFocusTrap";
import { filePath, type HubPhoto } from "../api";
import { eventTime } from "../model";
export function PhotoViewer({ photos, start, close }: { photos: HubPhoto[]; start: number; close: () => void }) {
  const [index, set] = useState(start);
  const el = useRef<HTMLDivElement>(null);
  const trap = useFocusTrap(el, close);
  const step = (d: number) => set((n) => (n + d + photos.length) % photos.length);
  const p = photos[index] ?? photos[0];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
      ref={el}
      className="ib-viewer"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
        trap(e);
      }}
    >
      <button aria-label="Close photo" data-testid="close-photo" onClick={close}>
        ×
      </button>
      {photos.length > 1 && (
        <>
          <button aria-label="Previous photo" data-testid="previous-photo" onClick={() => step(-1)}>
            ‹
          </button>
          <button aria-label="Next photo" data-testid="next-photo" onClick={() => step(1)}>
            ›
          </button>
        </>
      )}
      <img src={filePath(p.fileId)} alt={"Photo " + (index + 1)} />
      <div aria-live="polite">
        Added by {p.by} · {eventTime(p.at)}
      </div>
    </div>
  );
}
