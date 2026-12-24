import { Radio, Text, Tick, type Props } from "./Fields";
export function Cancel(p: Props) {
  return (
    <>
      <div className="warn">Was the work done elsewhere? Use Handled outside VRTSync instead.</div>
      <Radio
        p={p}
        name="reason"
        label="Why *"
        options={{
          no_longer_needed: "No longer needed",
          duplicate: "Duplicate",
          mistake: "Sent by mistake",
          other: "Something else",
        }}
      />
      <Text p={p} />
      {p.confirmation && (
        <div className="danger">
          <Tick p={p}>
            I understand {p.item.contractor?.name} may already have planned this and will be told it's cancelled.
          </Tick>
        </div>
      )}
    </>
  );
}
