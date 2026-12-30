import { Component, type ReactNode } from "react";
import { Section } from "./Section";
/** Keeps the menu and top bar on screen when a page breaks, so nobody is left with a blank window. */
export class PageGuard extends Component<{ path: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  /** Going to another page clears it. */
  componentDidUpdate(before: { path: string }) {
    if (this.state.failed && before.path !== this.props.path) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Section title="This page stopped working" icon="alert" tone="red" data-testid="page-failed">
        <p className="usr-muted-p">Nothing you saved was lost. Load the page again to keep going.</p>
        <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => window.location.reload()} data-testid="page-reload">
          Load it again
        </button>
      </Section>
    );
  }
}
