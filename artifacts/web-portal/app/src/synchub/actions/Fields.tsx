import { useEffect, useState, type ReactNode } from "react";
import type { HubItem, ActionKey } from "../api";
import { newPending, type PendingPhoto } from "../../schedule/api";
import type { Draft } from "./validate";
export type Props = {
  item: HubItem;
  action: ActionKey;
  d: Draft;
  patch: (p: Partial<Draft>) => void;
  set: (key: string, value: string) => void;
  errors: Record<string, string>;
  confirmation?: string[];
  switchTo: (a: ActionKey) => void;
  role: string;
  limit?: number;
  crewOn?: boolean;
};
export function Field({
  p,
  name,
  label,
  children,
}: {
  p: Props;
  name: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <fieldset className={p.errors[name] ? "invalid" : ""}>
      <legend>{label}</legend>
      {children}
      {p.errors[name] && <small className="bad">{p.errors[name]}</small>}
    </fieldset>
  );
}
export type Choices = Record<string, ReactNode>;
export function Radio({ p, name, label, options }: { p: Props; name: string; label: string; options: Choices }) {
  return (
    <Field {...{ p, name, label }}>
      <div className="aw-options">
        {Object.entries(options).map(([k, text]) => (
          <label key={k}>
            <input
              data-testid={"aw-" + name + "-" + k}
              type="radio"
              name={name}
              value={k}
              checked={p.d.v[name] === k}
              onChange={() => p.set(name, k)}
            />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </Field>
  );
}
export function Text({
  p,
  name = "note",
  label = "Note *",
  type,
  min,
  max,
}: {
  p: Props;
  name?: string;
  label?: string;
  type?: string;
  min?: string;
  max?: string;
}) {
  const attrs = {
    "data-testid": "aw-" + name,
    "aria-label": label,
    value: p.d.v[name] || "",
    onChange: (e: { target: { value: string } }) => p.set(name, e.target.value),
  };
  return (
    <Field {...{ p, name, label }}>
      {type ? (
        <input
          {...attrs}
          type={type}
          inputMode={name === "price" ? "decimal" : undefined}
          min={min}
          max={max}
          maxLength={name === "vendor" ? 120 : 2000}
        />
      ) : (
        <textarea rows={3} {...attrs} maxLength={2000} />
      )}
    </Field>
  );
}
export function Tick({ p, children }: { p: Props; children: ReactNode }) {
  return (
    <label className={"aw-tick " + (p.errors.confirm ? "invalid" : "")}>
      <input
        data-testid="aw-confirm"
        type="checkbox"
        checked={p.d.confirmed}
        onChange={(e) => p.patch({ confirmed: e.target.checked })}
      />
      {children}
    </label>
  );
}
function Preview({ file }: { file: File }) {
  const [src, set] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img alt={file.name} src={src || undefined} />;
}
export function Files({ p, pdf, required = false }: { p: Props; pdf?: string; required?: boolean }) {
  const list = pdf ? (p.d.pdf ? [p.d.pdf] : []) : p.d.photos,
    name = pdf ? "pdf" : "photos";
  const save = (files: PendingPhoto[]) => p.patch(pdf ? { pdf: files[0] ?? null } : { photos: files });
  return (
    <Field p={p} name={name} label={(pdf || "Photos") + (required ? " *" : " (optional)")}>
      <small>{pdf ? "PDF up to 20 MB" : (required ? "Required for this work order · " : "") + "Up to 10 photos"}</small>
      <div className="aw-files">
        {list.map((f, n) => (
          <span key={f.key}>
            {pdf ? f.file.name : <Preview file={f.file} />}
            <button
              aria-label={"Remove " + f.file.name}
              data-testid={"remove-" + name + n}
              onClick={() => save(list.filter((x) => x !== f))}
            >
              ×
            </button>
          </span>
        ))}
        {(!pdf || !list.length) && (
          <label>
            + {pdf ? "Attach PDF" : "Add photos"}
            <input
              data-testid={"aw-" + name}
              type="file"
              accept={pdf ? "application/pdf" : "image/*"}
              multiple={!pdf}
              onChange={(e) => {
                save([...list, ...newPending(Array.from(e.target.files || []))]);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
    </Field>
  );
}
