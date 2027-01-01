import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { fonts } from "../map/print/files";
import { Paper } from "../map/print/Paper";
import type { Page } from "../map/print/page";
import { pdf, type Image as Picture } from "../map/print/pdf";
import { Icon } from "../shell/icons";
import "../map/print/print.css";
const MARK = "/portal-static/brand/mark.svg";
async function mark(): Promise<Picture> {
  const img = new Image();
  img.src = MARK;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = 232;
  const c = canvas.getContext("2d")!;
  c.drawImage(img, 0, 0, 192, 232);
  return { bytes: new Uint8Array(c.getImageData(0, 0, 192, 232).data.buffer), width: 192, height: 232, kind: "rgba" };
}
const urls = new Map([["vrtsync", MARK]]);
/** The pages exactly as they print, with Download PDF and Print. */
export function PrintReport({ pages, file, title, close, choose }: { pages: Page[]; file: string; title: string; close: () => void; choose?: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const [state, set] = useState<"" | "busy" | "printing" | "failed">("");
  useEffect(() => {
    const el = box.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const sheets = useMemo(() => pages.map((p, i) => <Paper key={i} page={p} urls={urls} id={"rp" + i} />), [pages]);
  function print() {
    flushSync(() => set("printing"));
    window.print();
    set("");
  }
  async function download() {
    set("busy");
    try {
      const bytes = await pdf(pages, new Map([["vrtsync", await mark()]]), await fonts(), file.replace(/\.pdf$/, ""));
      const out = new File([bytes as BlobPart], file, { type: "application/pdf" });
      if (innerWidth < 700 && navigator.canShare?.({ files: [out] })) await navigator.share({ files: [out] });
      else {
        const a = document.createElement("a"),
          url = URL.createObjectURL(out);
        a.href = url;
        a.download = file;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      set("");
    } catch (e) {
      set((e as Error).name === "AbortError" ? "" : "failed");
    }
  }
  return (
    <dialog ref={box} className="rp-print" aria-label={title} onCancel={close} data-testid="report-print">
      <header>
        <div>
          <h2>{title}</h2>
          <p>{pages.length === 1 ? "1 page" : `${pages.length} pages`}, letter size</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={print} data-testid="report-print-now"><Icon name="file" size={16} />Print</button>
        <button type="button" className="btn btn-primary" onClick={() => void download()} disabled={state === "busy"} data-testid="report-pdf"><Icon name="download" size={16} />{state === "busy" ? "Making the PDF" : "Download PDF"}</button>
        <button type="button" className="rp-x" aria-label="Close" onClick={close} data-testid="report-print-close">×</button>
      </header>
      {state === "failed" && <p role="alert" className="rp-alert">The PDF could not be made. Try again, or use Print and choose Save as PDF.</p>}
      {choose}
      <div className="rp-sheets" tabIndex={0}>{sheets}</div>
      {state === "printing" && createPortal(<div className="pm-sheets">{sheets}</div>, document.body)}
    </dialog>
  );
}
