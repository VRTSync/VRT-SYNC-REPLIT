import { Component, type ReactNode } from "react";
import { type Detail, type Problem } from "../model";
import type { WorkPin } from "../../dashboard/layers";
export type Community = Detail & {
  mapCreatorLockedAt: string | null;
  profile: { liveBy: string | null };
  problems: Problem[];
  workOrderPins: WorkPin[];
  inSystem: {
    missingDetails: number;
    safety: number;
    services: { overdue: number };
    nextContractEnd: string | null;
    invoicesThisYear: number;
  };
};
export const legacy = (id: string, tool: "tasks" | "layers" | "assets") =>
  `/web/admin/community/${encodeURIComponent(id)}/${tool}`;
export function Load({ retry, error }: { retry: () => void; error: boolean }) {
  return error ? (
    <div role="alert">
      Couldn't load this section.{" "}
      <button
        data-testid="section-retry"
        className="btn btn-secondary"
        onClick={retry}
      >
        Try again
      </button>
    </div>
  ) : (
    <p role="status">Loading…</p>
  );
}
export class TabBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <Load error retry={() => this.setState({ failed: false })} />
    ) : (
      this.props.children
    );
  }
}
export const day = (v: string) =>
  new Date(v + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "America/Denver" });
export function Line({
  label,
  children,
  action,
}: {
  label: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="cv-line">
      <strong>{label}</strong>
      <div>{children}</div>
      {action && <div className="cv-actions">{action}</div>}
    </div>
  );
}
