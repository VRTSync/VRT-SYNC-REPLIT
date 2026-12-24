import { dollars } from "../model";
import { cents } from "../create/validate";
import { Text, Files, type Props } from "./Fields";
export function Price(p: Props) {
  const old = p.item.price,
    limit = p.limit ?? old?.limitCents;
  return (
    <>
      {old && (
        <>
          Previous price: <s>{dollars(old.cents)}</s>
        </>
      )}
      <Text p={p} name="price" label="Price *" type="text" />
      {limit != null && (
        <div className="info">
          {cents(p.d.v.price || "") > limit
            ? `Over the ${dollars(limit)} limit: the HOA Admin approves after the Property Manager screens it`
            : `The Property Manager approves (up to ${dollars(limit)})`}
        </div>
      )}
      <Text p={p} name="included" label="What's included (optional)" />
      {old && <Text p={p} name="reason" label="Reason * · at least 10 characters" />}
      <Files p={p} pdf="Quote PDF" />
    </>
  );
}
