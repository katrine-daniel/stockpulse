import { Component, type ReactNode } from "react";

/** Catches render errors so a bug shows a recovery screen instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas p-6">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600">The demo hit an unexpected error. Resetting the demo data usually fixes it.</p>
          <p className="mt-3 rounded bg-slate-50 px-3 py-2 font-mono text-xs text-slate-500">{this.state.error.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <button className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50" onClick={() => location.reload()}>
              Reload
            </button>
            <button
              className="h-10 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800"
              onClick={() => {
                try {
                  localStorage.removeItem("stockpulse-demo-v2");
                } catch {
                  /* ignore */
                }
                location.hash = "";
                location.reload();
              }}
            >
              Reset demo and reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
