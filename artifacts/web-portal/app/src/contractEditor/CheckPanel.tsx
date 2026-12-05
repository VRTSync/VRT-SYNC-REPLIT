import type { Problem } from "./state";

export default function CheckPanel({ counts, problems, onGo }: { counts: { services: number; counted: number; done: number }; problems: Problem[]; onGo: (serviceKey: string) => void }) {
  return (
    <aside className="ce-side" aria-labelledby="ce-check-h">
      <section className="ce-card" data-testid="panel-check">
        <h3 id="ce-check-h">Check</h3>
        <div className="ce-kv"><span>Services</span><b data-testid="text-check-services">{counts.services}</b></div>
        <div className="ce-kv"><span>Counted windows</span><b data-testid="text-check-counted">{counts.counted}</b></div>
        <div className="ce-kv"><span>Already marked done</span><b data-testid="text-check-done">{counts.done}</b></div>
        {problems.length ? (
          <ul className="ce-prob" aria-live="polite">
            {problems.map((p, i) => (
              <li key={i}>
                {p.serviceKey
                  ? <button type="button" onClick={() => onGo(p.serviceKey!)} data-testid={"button-problem-" + i}>{p.text}</button>
                  : <span data-testid={"text-problem-" + i}>{p.text}</span>}
              </li>
            ))}
          </ul>
        ) : <div className="ce-ok" data-testid="text-check-ok">No problems. Ready to save.</div>}
      </section>
    </aside>
  );
}
