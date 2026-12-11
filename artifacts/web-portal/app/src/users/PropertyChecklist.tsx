import { useMemo, useState } from "react";
import type { PropertyRef } from "./model";

interface Props {
  communities: PropertyRef[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}

export default function PropertyChecklist({ communities, selectedIds, onChange }: Props) {
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return communities;
    return communities.filter((c) => c.name.toLowerCase().includes(q));
  }, [communities, query]);

  const toggle = (id: string) => {
    if (selectedSet.has(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectAllShown = () => {
    const next = new Set(selectedIds);
    for (const c of shown) next.add(c.id);
    onChange([...next]);
  };

  const clearAll = () => {
    onChange([]);
  };

  return (
    <div className="usr-checklist-wrap" data-testid="property-checklist">
      <input
        type="search"
        className="usr-input"
        placeholder="Find a property"
        aria-label="Find a property"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-testid="input-find-property"
      />
      <div className="usr-checklist-meta">
        <span>{selectedIds.length} selected</span>
        <span aria-hidden="true">·</span>
        <button type="button" className="usr-link-btn" onClick={selectAllShown} data-testid="button-select-all-shown">
          Select all shown
        </button>
        <span aria-hidden="true">·</span>
        <button type="button" className="usr-link-btn" onClick={clearAll} data-testid="button-clear-properties">
          Clear
        </button>
      </div>
      <div className="usr-checklist-list" role="group" aria-label="Properties">
        {shown.length === 0 ? (
          <div className="usr-checklist-empty">No matching properties.</div>
        ) : (
          shown.map((c) => (
            <label key={c.id} className="usr-checklist-row">
              <input
                type="checkbox"
                checked={selectedSet.has(c.id)}
                onChange={() => toggle(c.id)}
              />
              <span>{c.name}</span>
            </label>
          ))
        )}
      </div>
    </div>
  );
}
