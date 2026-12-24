import { PriceTop, recommendations } from "./Decide";
import { Text, Radio, type Props } from "./Fields";
export function Screen(p: Props) {
  return (
    <>
      <PriceTop {...p} />
      <Radio p={p} name="rec" label="Recommendation *" options={recommendations} />
      <Text p={p} label="Note to the HOA Admin * · the contractor won't see this" />
    </>
  );
}
