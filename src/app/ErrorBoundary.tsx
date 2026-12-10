import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '@/lib/errors/reportError';

export function ErrorFallback({ onRetry, onHome }: { onRetry: () => void; onHome?: () => void }) {
  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16, boxSizing: 'border-box', background: '#f4f6f8' }}>
      <section role="alert" aria-labelledby="matca-recovery-title" style={{ width: '100%', maxWidth: 480, padding: 28, boxSizing: 'border-box', background: '#ffffff', border: '1px solid #dfe6ee', borderRadius: 20, boxShadow: '0 8px 28px rgba(23,32,42,0.05)' }}>
        <p style={{ color: '#087f74', fontWeight: 700, letterSpacing: '0.08em', fontSize: 13, marginTop: 0 }}>MATCA</p>
        <h1 id="matca-recovery-title" style={{ fontSize: 25, lineHeight: 1.25 }}>Algo salió mal en esta pantalla</h1>
        <p style={{ color: '#526575', lineHeight: 1.6 }}>Lo que ya guardaste en este teléfono se conserva. Puedes volver a intentarlo.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
          <button type="button" className="button-primary" style={{ minHeight: 44, fontSize: 15, cursor: 'pointer' }} onClick={onRetry}>Reintentar</button>
          {onHome && <button type="button" className="button-secondary" style={{ minHeight: 44, fontSize: 15, marginRight: 0, cursor: 'pointer' }} onClick={onHome}>Ir al inicio</button>}
        </div>
      </section>
    </main>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { reportError(error, { componentStack: info.componentStack }); }
  render() {
    if (this.state.failed) return <ErrorFallback onRetry={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
