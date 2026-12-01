import { Component, type ReactNode } from "react";
import { Button } from "./ui/button";

/** Last resort for an unexpected crash, so the page never just goes blank. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app-loading" role="alert">
        <h1>Something went wrong</h1>
        <p>Reload the page to carry on. If it keeps happening, try again later.</p>
        <Button onClick={() => window.location.assign("/map")}>Reload</Button>
      </div>
    );
  }
}
