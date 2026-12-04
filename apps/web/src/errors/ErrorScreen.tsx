// What a screen that failed to draw shows instead of a blank page: a short pt-BR message and a way
// out. It also reports the error to the registry (reporter.ts). Used as TanStack Router's
// `defaultErrorComponent` for every route, and by `AppErrorBoundary` around the whole app for
// anything outside the router.
import { Component, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { reportApiFailure } from './capture.js';
import { errorReporter } from './reporter.js';

/** Reports a screen's error once: as the API failure it is, or else as a render error. */
function reportRenderError(error: unknown): void {
  if (reportApiFailure(errorReporter, error)) return;
  errorReporter.report('render_error', error);
}

export function ErrorScreen({ error, reset }: { error: unknown; reset?: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    reportRenderError(error);
  }, [error]);

  return (
    <main className="error-screen" role="alert">
      <div className="error-screen__panel">
        <h1 className="error-screen__title">{t('errorScreen.title')}</h1>
        <p className="error-screen__text">{t('errorScreen.text')}</p>
        <div className="error-screen__actions">
          {reset && (
            <button type="button" className="button button--outline" onClick={reset}>
              {t('app.retry')}
            </button>
          )}
          <button type="button" className="button" onClick={() => window.location.reload()}>
            {t('errorScreen.reload')}
          </button>
        </div>
      </div>
    </main>
  );
}

/** Catches what the router's own boundary cannot (the providers around it). */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    if (this.state.error !== null) return <ErrorScreen error={this.state.error} />;
    return this.props.children;
  }
}
