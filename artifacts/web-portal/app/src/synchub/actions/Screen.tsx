import { PriceTop, Statement, recommendations } from "./Decide";
import { Text, Radio, type Props } from "./Fields";
export function Screen(p: Props) {
  return (
    <>
      <PriceTop {...p} />
      <Radio p={p} name="rec" label="Recommendation *" options={recommendations} />
      <Statement
        text={
          p.item.price?.statements?.[
            ({ approve: "recommendApprove", decline: "recommendDecline", none: "recommendNone" } as const)[
              p.d.v.rec as "approve"
            ]
          ]
        }
      />
      <Text p={p} label="Note to the HOA Admin (optional) · the contractor won't see this" />
    </>
  );
}
