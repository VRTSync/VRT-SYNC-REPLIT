import { Field, Text, type Props } from "./Fields";
import { today, shift, workingDays } from "./validate";
import { itemDate } from "../model";
export function Dates(p: Props) {
  const done = ["complete", "crew_done"].includes(p.action),
    day = today(),
    name = done ? "completedOn" : "plannedDate",
    v = p.d.v;
  const choices = done
    ? [
        [day, "Today"],
        [shift(day, -1), "Yesterday"],
      ]
    : workingDays(day).map((d) => [
        d,
        new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(d)) +
          " " +
          itemDate(d),
      ]);
  choices.push(["pick", "Pick a date"]);
  if (p.action === "acknowledge") choices.push(["", "No date yet"]);
  else if (!done && p.item.plannedDate) choices.push(["", "Remove the date"]);
  return (
    <Field p={p} name={name} label={done ? "Completed on *" : "Date"}>
      <div className="aw-options">
        {choices.map(([k, label]) => (
          <button
            key={k}
            data-testid={"date-" + (k || "none")}
            aria-pressed={v.pick === "yes" ? k === "pick" : k === v[name]}
            onClick={() =>
              p.patch({ v: { ...v, pick: k === "pick" ? "yes" : "no", [name]: k === "pick" ? "" : k } })
            }
          >
            {label}
          </button>
        ))}
      </div>
      {v.pick === "yes" && (
        <input
          type="date"
          aria-label="Pick a date"
          data-testid="aw-date"
          min={done ? shift(day, -30) : day}
          max={done ? day : shift(day, 365)}
          value={v[name]}
          onChange={(e) => p.set(name, e.target.value)}
        />
      )}
    </Field>
  );
}
export function PlanDate(p: Props) {
  return (
    <>
      <Dates {...p} />
      {p.item.daysLate > 0 && <p className="aw-hint">It was planned for {itemDate(p.item.plannedDate)}. The new date shows on the work order and in the history.</p>}
      <Text p={p} label={p.item.daysLate > 0 ? "What happened? (optional)" : "Note (optional)"} />
    </>
  );
}
