import { Radio, Text, Files, type Props } from "./Fields";
import { today } from "./validate";
export function HandledOutside(p: Props) {
  return (
    <>
      <div className="warn">
        Only use this if someone outside VRTSync did the work. This closes the work order without a contractor
        approval.
      </div>
      <Radio
        p={p}
        name="reason"
        label="Why *"
        options={{
          no_contractor: "No contractor here does this work",
          urgent: "Urgent, couldn't wait",
          board_picked: "The board picked a vendor",
          cheaper: "Cheaper or better quote elsewhere",
          other: "Something else",
        }}
      />
      <Text p={p} name="vendor" type="text" label="Who did the work *" />
      <Text p={p} />
      <Text p={p} name="doneOn" type="date" max={today()} label="Done on (optional)" />
      <Files p={p} />
      <Files p={p} pdf="PDF" />
    </>
  );
}
