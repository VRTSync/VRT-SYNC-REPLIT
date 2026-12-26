import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { inventory, type Inventory } from "../map/data";
import { groups, label } from "../map/kinds";
export function Coverage({
  communityId,
  index,
  selected,
  set,
}: {
  communityId: string;
  index: number;
  selected: string[];
  set: (values: string[]) => void;
}) {
  const q = useQuery({
    queryKey: ["coverage", communityId],
    enabled: !!communityId,
    queryFn: ({ signal }) =>
      api<Inventory>("/api/communities/" + encodeURIComponent(communityId) + "/map-items", { signal }),
    select: inventory,
    retry: false,
  });
  const counts = new Map<string, { group: string; n: number }>();
  for (const i of q.data?.items || []) {
    if (!i.feature && (i.lat == null || i.lng == null)) continue;
    counts.set(i.type, {
      group: groups[i.layerKey] || label(i.layerKey),
      n: (counts.get(i.type)?.n || 0) + 1,
    });
  }
  for (const type of selected) if (!counts.has(type)) counts.set(type, { group: "Not mapped", n: 0 });
  return (
    <div className="ce-f ce-mt">
      What it covers on the map <em>(optional)</em>
      {q.isError ? (
        <button type="button" data-testid={"retry-coverage-" + index} onClick={() => q.refetch()}>
          Could not load mapped items. Try again
        </button>
      ) : q.isPending ? (
        <small>Loading mapped items</small>
      ) : !counts.size ? (
        <small>Nothing is mapped yet.</small>
      ) : (
        [...new Set([...counts.values()].map((i) => i.group))].map((g) => (
          <div key={g}>
            <strong>{g}</strong>
            {[...counts]
              .filter(([, i]) => i.group === g)
              .map(([type, { n }]) => (
                <label className="ce-check" key={type}>
                  <input
                    type="checkbox"
                    data-testid={`covers-${index}-${type}`}
                    checked={selected.includes(type)}
                    disabled={selected.length >= 25 && !selected.includes(type)}
                    onChange={(e) =>
                      set(e.target.checked ? [...selected, type] : selected.filter((t) => t !== type))
                    }
                  />
                  {label(type)} ({n || "Not mapped"})
                </label>
              ))}
          </div>
        ))
      )}
      <span className="ce-h">The Map uses this to show where the work happens.</span>
    </div>
  );
}
