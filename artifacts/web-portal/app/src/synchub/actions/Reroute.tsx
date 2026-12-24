import { Text, Tick, type Props } from "./Fields";
import { Route } from "./Route";
export function Reroute(p: Props) {
  return (
    <>
      Currently with <b>{p.item.contractor?.name}</b>
      <Route {...p} />
      <Text p={p} name="reason" label="Why * · at least 10 characters" />
      {p.confirmation && (
        <div className="danger">
          <b>Already done</b>
          {p.confirmation.map((t) => (
            <div key={t}>{t}</div>
          ))}
          <Tick p={p}>I understand {p.item.contractor?.name} will be taken off it</Tick>
        </div>
      )}
      <p>It starts again at Submitted. Any date and price are cleared; messages and photos stay.</p>
    </>
  );
}
