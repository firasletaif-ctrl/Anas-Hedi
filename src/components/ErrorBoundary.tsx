import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Keeps a rendering bug from leaving the visitor with a blank page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erreur React:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center bg-white text-[#0A0A0A]">
        <div className="max-w-md space-y-4">
          <h1 className="font-display text-2xl font-bold">Une erreur est survenue</h1>
          <p className="text-sm text-neutral-500">
            La page n'a pas pu s'afficher. Rechargez pour réessayer.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2.5 rounded-full bg-[#0A0A0A] text-white text-sm font-semibold cursor-pointer"
          >
            Recharger la page
          </button>
        </div>
      </div>
    );
  }
}
