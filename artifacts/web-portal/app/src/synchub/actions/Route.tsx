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
          : "No contractor has a contract here yet. Use Handled outside VRTSync."}
      </div>
    );
  return (
    <>
      <Radio
        p={p}
        name="companyId"
        label="Contractor *"
        options={Object.fromEntries(
          options.map((o) => [
            o.companyId,
            <>
              <b>{o.name}</b>
              {o.holdsCategory && <em>Holds {CATEGORY_LABEL[i.category as Category]}</em>}
              {o.extraContractorReason && <small>{o.extraContractorReason}</small>}
            </>,
          ]),
        )}
      />
      {!move && <Text p={p} label="Note to the contractor (optional)" />}
    </>
  );
}
