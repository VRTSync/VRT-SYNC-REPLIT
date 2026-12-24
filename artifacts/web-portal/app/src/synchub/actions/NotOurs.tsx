import { Radio, Text, type Props } from "./Fields";
export function NotOurs(p: Props) {
  return (
    <>
      <Radio
        p={p}
        name="reason"
        label="Reason *"
        options={{
          not_in_contract: "Not in our contract",
          wrong_property: "Not on this property",
          already_reported: "Already reported",
          other: "Something else",
        }}
      />
      <Text p={p} label="Details *" />
    </>
  );
}
