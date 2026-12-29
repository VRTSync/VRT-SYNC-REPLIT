import { useState } from "react";
import { CATEGORY_LABEL, dollars, type ViewerKind } from "../model";
import type { RouteOption } from "../api";
import { cents, type Draft } from "./validate";
export function RoutePreview({
  d,
  viewer,
  limit,
  options,
  choose,
  retry,
}: {
  d: Draft;
  viewer: ViewerKind;
  limit?: number;
  options?: RouteOption[];
  choose: (id: string) => void;
  retry?: () => void;
}) {
  const [expanded, set] = useState(false);
  if (!d.category) return <div className="cr-route neutral">Pick a category to see who it goes to.</div>;
  const name = CATEGORY_LABEL[d.category];
  if (viewer === "am")
    return (
      <div className="cr-route" data-testid="route-preview">
        Goes to your company.{" "}
        {d.type === "extra_work" && limit != null && (
          <div>
            {cents(d.price) > limit
              ? `Over the ${dollars(limit)} limit: the HOA Admin approves after the Property Manager reviews it`
              : `The Property Manager approves (up to ${dollars(limit)})`}
          </div>
        )}
      </div>
    );
  if (!options)
    return retry ? (
      <button type="button" className="linkbtn" data-testid="route-retry" onClick={retry}>
        Couldn't load contractors. Try again
      </button>
    ) : (
      <div role="status">Checking contractors…</div>
    );
  const holders = options.filter((o) => o.holdsCategory),
    single = holders.length === 1 ? holders[0] : null;
  const auto = d.routeTo === "auto",
    hold = d.routeTo === "hold",
    multiple = holders.length > 1 && auto;
  const selected = auto ? single : options.find((o) => o.companyId === d.routeTo);
  const changed = !auto && d.routeTo !== (single?.companyId ?? "hold");
  return (
    <div data-testid="route-preview">
      <div className={"cr-route " + (!selected ? "amber" : "")}>
        <button type="button" className="linkbtn" data-testid="change-route" onClick={() => set(!expanded)}>
          {expanded ? "Done" : "Change"}
        </button>
        {multiple ? (
          `Two contractors here have ${name} in their contract. Pick one.`
        ) : hold ? (
          "Choose the contractor later"
        ) : selected ? (
          <>
            Goes to <b>{selected.name}</b>. {selected.holdsCategory && `${name} is in their contract.`}
          </>
        ) : (
          <>
            No contractor here has {name} in their contract.{" "}
            {viewer === "pm" ? (
              "It waits for you to choose a contractor."
            ) : (
              <>
                <b>The Property Manager</b> chooses who gets it.
              </>
            )}
          </>
        )}
        {viewer === "hoa_admin" && changed && <div>The Property Manager will be told.</div>}
      </div>
      {(expanded || multiple) && (
        <div className="cr-options">
          {(expanded ? options : holders).map((o) => (
            <button
              type="button"
              key={o.companyId}
              data-testid={"route-" + o.companyId}
              aria-pressed={d.routeTo === o.companyId || (auto && single === o)}
              onClick={() => {
                choose(o.companyId);
                set(false);
              }}
            >
              {o.holdsCategory ? <b>{o.name}</b> : o.name}
              <small>
                {o.holdsCategory ? name + " is in their contract" : name + " is not in their contract"}
                {o.extraContractorReason && " · " + o.extraContractorReason}
              </small>
            </button>
          ))}
          {expanded && (
            <button
              type="button"
              data-testid="route-hold"
              aria-pressed={hold}
              onClick={() => {
                choose("hold");
                set(false);
              }}
            >
              Choose the contractor later
            </button>
          )}
        </div>
      )}
    </div>
  );
}
