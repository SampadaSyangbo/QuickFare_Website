// Shows a friendly message instead of a blank page if a screen crashes,
// with the technical details underneath to help find the cause.
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('QuickFare page error:', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // moving to another page clears the error
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-lg py-12 text-center">
        <div className="text-5xl" aria-hidden>⚠️</div>
        <h1 className="mt-3 text-2xl font-bold">Something went wrong on this page</h1>
        <p className="mt-2 text-muted">Please reload. If it keeps happening, send this message to the developer:</p>
        <pre className="mt-4 overflow-x-auto rounded-xl bg-stone-100 p-3 text-left text-xs text-red-800">{String(this.state.error.message || this.state.error)}</pre>
        <div className="mt-5 flex justify-center gap-2">
          <button className="min-h-12 rounded-xl bg-brand-700 px-5 font-semibold text-white" onClick={() => window.location.reload()}>Reload</button>
          <a href="/" className="inline-flex min-h-12 items-center rounded-xl border border-stone-300 bg-white px-5 font-semibold">Go home</a>
        </div>
      </div>
    );
  }
}
