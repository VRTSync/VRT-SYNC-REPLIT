import { Radio, Text, Files, type Props } from "./Fields";
export function Reopen(p: Props) {
  return (
    <>
      <Radio
        p={p}
        name="reason"
        label="What's wrong *"
        options={{
          not_done: "Not finished",
          not_right: "Not done right",
          damage: "Caused damage",
          came_back: "Problem came back",
          other: "Something else",
        }}
      />
      <Text p={p} label="Note for the contractor *" />
      <Files p={p} />
      <p>
        It goes back to {p.item.contractor?.name} as Reopened. Same job and price; more cost needs a price change
        and approval.
      </p>
    </>
  );
}
