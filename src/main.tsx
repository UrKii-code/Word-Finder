import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

declare global {
  interface Window {
    __wfShowStartupError?: (detail?: string) => void;
  }
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    try {
      registerSW({
        immediate: true,
        onRegisterError(err) {
          console.warn('Service worker registration skipped:', err);
        },
      });
    } catch (err) {
      console.warn('Service worker registration failed:', err);
    }
  } else {
    // Avoid stale Word Finder service workers interfering with local dev or preview environments
    const appBase = (import.meta.env.BASE_URL || '/').endsWith('/')
      ? import.meta.env.BASE_URL || '/'
      : `${import.meta.env.BASE_URL}/`;
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        for (const reg of regs) {
          try {
            if (new URL(reg.scope, window.location.origin).pathname === appBase) {
              reg.unregister().catch(() => {});
            }
          } catch {
            // Ignore malformed scope URLs
          }
        }
      })
      .catch(() => {});
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    );
    rootEl.setAttribute('data-app-mounted', 'true');
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Word Finder AI failed to initialize.';
    if (typeof window.__wfShowStartupError === 'function') {
      window.__wfShowStartupError(message);
    }
    console.error('Startup error:', err);
  }
}
