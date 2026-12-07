import { Component, createRef, lazy, Suspense, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { Landing, FaqJsonLd } from './ui/marketing/Landing';

const Editor = lazy(() => import('./ui/editor/Editor').then(module => ({ default: module.Editor })));
const GuidePage = lazy(() => import('./ui/pages/GuidePage').then(module => ({ default: module.GuidePage })));
const SupportPage = lazy(() => import('./ui/pages/SupportPage').then(module => ({ default: module.SupportPage })));
const LegalPage = lazy(() => import('./ui/pages/LegalPage').then(module => ({ default: module.LegalPage })));

/** Scroll to top on navigation, except for in-page anchors. */
function useScrollReset() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      document.querySelector(hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname, hash]);
}

export function App() {
  useScrollReset();
  const { pathname } = useLocation();
  return (
    <>
      <RouteErrorBoundary key={pathname}>
        <Suspense fallback={<div className="route-loading" role="status">Loading page…</div>}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/app" element={<Editor />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/support" element={<SupportPage />} />
            <Route path="/legal/:doc" element={<LegalPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
      <Routes>
        <Route path="/" element={<FaqJsonLd />} />
      </Routes>
    </>
  );
}

interface RouteErrorBoundaryState {
  error: Error | null;
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, RouteErrorBoundaryState> {
  override state: RouteErrorBoundaryState = { error: null };
  private readonly errorRegionRef = createRef<HTMLElement>();

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Deliberately do not send route errors or project content to a remote service.
  }

  override componentDidUpdate(_previousProps: Readonly<{ children: ReactNode }>, previousState: Readonly<RouteErrorBoundaryState>): void {
    if (!previousState.error && this.state.error) this.errorRegionRef.current?.focus();
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <main ref={this.errorRegionRef} className="route-error" tabIndex={-1} aria-live="assertive" aria-labelledby="route-error-heading">
        <p className="eyebrow">This page hit a problem</p>
        <h1 id="route-error-heading">The page could not be loaded.</h1>
        <p>Previously saved projects remain in this browser. Unsaved edits since the last save may not be recoverable. You can retry this route or return to the studio.</p>
        <div className="route-error-actions">
          <button className="btn btn-primary" type="button" onClick={() => window.location.reload()}>Reload and retry</button>
          <a className="btn btn-ghost" href="/app">Return to the studio</a>
          <a className="btn btn-ghost" href="/">Home</a>
        </div>
      </main>
    );
  }
}

function NotFound() {
  return (
    <div className="prose">
      <h1>That page does not exist</h1>
      <p className="updated">Error 404</p>
      <p>
        The link may be out of date. The studio is at <a href="/app">/app</a> and the guide is at{' '}
        <a href="/guide">/guide</a>.
      </p>
    </div>
  );
}
