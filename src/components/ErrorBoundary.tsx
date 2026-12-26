import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: string | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      error,
      errorInfo: null,
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({
      error,
      errorInfo: info.componentStack ?? null,
    });
    if (import.meta.env.DEV) {
      console.error('ErrorBoundary caught error:', error, info);
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleClearCacheAndReload = async (): Promise<void> => {
    const appBase = (import.meta.env.BASE_URL || '/').endsWith('/')
      ? import.meta.env.BASE_URL || '/'
      : `${import.meta.env.BASE_URL}/`;
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(
          registrations
            .filter((reg) => {
              try {
                return new URL(reg.scope, window.location.origin).pathname === appBase;
              } catch {
                return false;
              }
            })
            .map((reg) => reg.unregister())
        );
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith('wordfinder-') ||
                key.includes('wordfinder-ai') ||
                (appBase !== '/' && key.includes(appBase))
            )
            .map((key) => caches.delete(key))
        );
      }
    } catch {
      // Never block reload if cache API is unavailable
    }
    // Preserves IndexedDB and localStorage user data
    window.location.reload();
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message =
      this.state.error?.message ||
      'An unexpected error occurred while rendering Word Finder AI.';

    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0b1120] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-xl space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                Something went wrong
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {message}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your saved puzzles, favourites, and settings have not been deleted.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold min-h-[44px]"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-sm font-semibold min-h-[44px]"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>Reload Page</span>
            </button>
          </div>

          <button
            type="button"
            onClick={this.handleClearCacheAndReload}
            className="text-xs text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 underline"
          >
            Refresh offline app cache and reload
          </button>

          {import.meta.env.DEV && this.state.error && (
            <details className="rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto">
              <summary className="cursor-pointer font-semibold select-none">
                Developer error details
              </summary>
              <pre className="mt-2 whitespace-pre-wrap break-words">
                {this.state.error.stack}
                {this.state.errorInfo ? `\n${this.state.errorInfo}` : ''}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
