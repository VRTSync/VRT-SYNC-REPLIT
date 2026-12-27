import type { CSSProperties } from "react";
import type { ScheduleContract, ScheduleService } from "../../schedule/api";
import { motion as m } from "../motion";
export function serviceState(s: ScheduleService) {
  const states = s.windows.map((w) => w.state);
  if (states.includes("overdue")) return "Overdue";
  if (states.some((v) => v === "open" || v === "in_season")) return "Open now";
  if (states.length && states.every((v) => v === "done")) return "Done";
  if (states.includes("upcoming")) return "Coming up";
  if (states.includes("past")) return "Past season";
  return "On request";
}
export function Services({
  contracts,
  active,
  choose,
}: {
  contracts: ScheduleContract[];
  active?: string;
  choose: (s: ScheduleService) => void;
}) {
  return (
    <>
      <p className="mp">Pick a service to see where it happens.</p>
      {contracts.map((c) =>
        !c.services.length ? null : (
          <section key={c.id}>
            {contracts.length > 1 && <h4 className="mfh">{c.company?.name || c.title}</h4>}
            {c.summary.countedTotal > 0 && (
              <small>
                {c.summary.done} of {c.summary.countedTotal} visits done
              </small>
            )}
            {c.services.map((s) => {
              const state = serviceState(s);
              return (
                <div key={s.id}>
                  <button
                    className="mse"
                    style={{ "--c": m.states[state] } as CSSProperties}
                    aria-pressed={s.id === active}
                    data-testid={"service-" + s.id}
                    onClick={() => choose(s)}
                  >
                    <i />
                    <span>
                      <b>{s.name}</b>
                      <small>{state}</small>
                    </span>
                  </button>
                  {s.id === active && !s.covers?.length && (
                    <p>
                      Where this happens isn't set yet.{" "}
                      {c.canEdit && (
                        <a
                          href={`/app/schedule/contract/${encodeURIComponent(c.id)}/edit`}
                          data-testid="set-coverage"
                        >
                          Set it
                        </a>
                      )}
                    </p>
                  )}
                </div>
              );
            })}
          </section>
        ),
      )}
      <a className="mv-action" href="/app/schedule" data-testid="open-schedule">
        Open in Schedule
      </a>
    </>
  );
}
