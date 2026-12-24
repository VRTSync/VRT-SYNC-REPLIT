import { useState } from "react";
import { Section } from "../ui/Section";
import type { OverviewCompany } from "./model";
import { usePatchCompany } from "./useUsers";
export function CrewSwitch({ company: c, notify }: { company: OverviewCompany; notify: (msg: string) => void }) {
  const [confirm, ask] = useState(false),
    patch = usePatchCompany();
  const on = !!c.crewFeatures;
  const save = (crewFeatures: boolean) =>
    patch.mutate(
      { id: c.id, crewFeatures },
      {
        onSuccess: () => {
          ask(false);
          notify("Crew features turned " + (crewFeatures ? "on" : "off"));
        },
        onError: () => ask(false),
      },
    );
  return (
    <Section title="Crew features" icon="users" tone="amber" data-testid="crew-section">
      {!on && c.crewFeaturesRequestedAt && (
        <div className="hf-note amber">
          <b>
            Requested{" "}
            {new Date(c.crewFeaturesRequestedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          </b>{" "}
          by {c.crewFeaturesRequestedByName || "the Account Manager"}. Sort out billing with them, then turn it on.
        </div>
      )}
      <div className="hf-switch">
        <div>
          <b>Crew features are {on ? "on" : "off"}</b>
          {on
            ? "Its Account Managers can put crews on jobs, and its Crew Supervisors see My work."
            : "Only its Account Managers use SyncHub. Its Crew Supervisors see nothing there."}
        </div>
        <button
          role="switch"
          aria-label="Crew features"
          aria-checked={on}
          data-testid="crew-switch"
          disabled={!c.isActive || patch.isPending || confirm}
          onClick={() => (on ? ask(true) : save(true))}
        />
      </div>
      {confirm && on && (
        <div className="hf-note red">
          <b>Turn crew features off?</b> Crews come off all of this company's open jobs, and its Crew Supervisors
          stop seeing SyncHub. History keeps who was on each job.
          <div className="usr-mt-sm">
            <button
              className="btn hf-danger"
              disabled={patch.isPending || !c.isActive}
              data-testid="crew-off"
              onClick={() => save(false)}
            >
              Turn off
            </button>{" "}
            <button
              className="btn btn-secondary"
              data-testid="crew-keep"
              disabled={patch.isPending}
              onClick={() => ask(false)}
            >
              Keep them on
            </button>
          </div>
        </div>
      )}
      {patch.isError && (
        <p role="alert" className="hf-note red">
          {patch.error.message}
        </p>
      )}
    </Section>
  );
}
