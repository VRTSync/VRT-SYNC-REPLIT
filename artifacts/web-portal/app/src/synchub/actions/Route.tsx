import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRouteOptions } from "../api";
import { CATEGORY_LABEL, type Category } from "../model";
import { Radio, Text, type Props } from "./Fields";
export function useOptions(i: Props["item"], enabled: boolean) {
  return useQuery({
    queryKey: ["synchub", "route-options", i.communityId, i.category],
    queryFn: ({ signal }) => getRouteOptions(i.communityId, i.category, signal),
    enabled,
    retry: false,
  });
}
export function Route(p: Props) {
  const i = p.item,
    q = useOptions(i, true),
    move = p.action === "reroute";
  const options = q.data?.options.filter((o) => o.companyId !== i.contractor?.companyId);
  const only = options?.length === 1 ? options[0].companyId : null;
  useEffect(() => {
    if (only && !p.d.v.companyId) p.set("companyId", only);
  }, [only]);
  const category = CATEGORY_LABEL[i.category as Category];
  if (!options)
    return q.isError ? (
      <button className="linkbtn" data-testid="retry-options" onClick={() => void q.refetch()}>
        Couldn't load contractors. Try again
      </button>
    ) : (
      <>Loading contractors…</>
    );
  if (!options.length)
    return (
      <div className="warn">
        {move
          ? "No other contractor is available."
          : "No contractor is set up on this property yet. A contractor needs an Account Manager here first."}
      </div>
    );
  return (
    <>
      {!options.some((o) => o.holdsCategory) && (
        <div className="warn" data-testid="nobody-holds">
          No contractor here has {category} in their contract. You can still choose one.
        </div>
      )}
      <Radio
        p={p}
        name="companyId"
        label="Contractor *"
        options={Object.fromEntries(
          options.map((o) => [
            o.companyId,
            <>
              <b>{o.name}</b>
              {o.holdsCategory && <em>{category} is in their contract</em>}
              {o.extraContractorReason && <small>{o.extraContractorReason}</small>}
            </>,
          ]),
        )}
      />
      {!move && <Text p={p} label="Note to the contractor (optional)" />}
      {!move && i.actions.some((a) => a.key === "handled_outside") && (
        <div>
          Nobody on VRTSync can do it?{" "}
          <button className="linkbtn" data-testid="to-outside" onClick={() => p.switchTo("handled_outside")}>
            Handled outside VRTSync ›
          </button>
        </div>
      )}
    </>
  );
}
