import { reloadApplicationCode } from '@/lib/pwa/reloadApplicationCode';
import { Component, Suspense, lazy, useState, type ComponentType, type ComponentProps, type ReactNode } from 'react';

class PageImportError extends Error {
  constructor(public readonly originalError: unknown) {
    super('No se pudo descargar esta pantalla.');
  }
}

class PageDownloadBoundary extends Component<{
  children: ReactNode;
  onRetry: () => void;
}, { error: Error | null; recovering: boolean; notice: string }> {
  state: { error: Error | null; recovering: boolean; notice: string } = { error: null, recovering: false, notice: '' };

  recover = async () => {
    if (!navigator.onLine) { this.setState({ notice: 'Conéctate a internet para cargar la versión actual.' }); return; }
    this.setState({ recovering: true, notice: '' });
    try { await reloadApplicationCode(); } finally { this.setState({ recovering: false }); }
  };

  static getDerivedStateFromError(error: Error) { return { error }; }

  render() {
    if (!this.state.error) return this.props.children;
    if (!(this.state.error instanceof PageImportError)) throw this.state.error;
    return (
      <section className="card" role="alert" aria-label="Pantalla no disponible">
        <h2>No pudimos abrir esta pantalla</h2>
        <p>Puede faltar conexión o haber una versión nueva. Tus datos guardados se conservan.</p>
        <button type="button" className="btn btn-primary" onClick={this.props.onRetry}>Reintentar pantalla</button>
        <button type="button" className="btn btn-outline" disabled={this.state.recovering} onClick={() => { void this.recover(); }}>{this.state.recovering ? 'Preparando actualización…' : 'Cargar versión actual'}</button>
        {this.state.notice && <p role="status">{this.state.notice}</p>}
      </section>
    );
  }
}

// Imports contain application code only. Access checks remain outside this component.
export function deferredPage<PageComponent extends ComponentType<any>>(load: () => Promise<{ default: PageComponent }>) {
  const createPage = () => lazy(() => load().catch(error => { throw new PageImportError(error); }));
  let CurrentPage = createPage();
  return function DeferredPage(props: ComponentProps<PageComponent>) {
    const [page, setPage] = useState(() => ({ Component: CurrentPage, attempt: 0 }));
    const Page = page.Component as ComponentType<ComponentProps<PageComponent>>;
    return (
      <PageDownloadBoundary key={page.attempt} onRetry={() => {
        CurrentPage = createPage();
        setPage(previous => ({ Component: CurrentPage, attempt: previous.attempt + 1 }));
      }}>
        <Suspense fallback={<section className="card" role="status" aria-live="polite">Abriendo pantalla…</section>}>
          <Page {...props} />
        </Suspense>
      </PageDownloadBoundary>
    );
  };
}
