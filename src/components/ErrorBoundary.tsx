import React, { Component } from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('SHADOW LEGION OS boundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center bg-slate-950 text-slate-100 p-6 text-center">
          <h1 className="font-display text-2xl font-semibold mb-2">
            Workspace recovery
          </h1>
          <p className="text-sm text-slate-400 max-w-md mb-6">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-medium hover:bg-sky-500 transition-colors"
          >
            Reload Workspace
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
