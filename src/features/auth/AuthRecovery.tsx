type AuthRecoveryProps = { message: string; onRetry: () => void };

export function AuthRecovery({ message, onRetry }: AuthRecoveryProps) {
  return (
    <main className="login-page">
      <section className="login-panel" role="alert">
        <p className="brand-kicker">MATCA ERP</p>
        <h1>No pudimos comprobar tu sesión</h1>
        <p>{message}</p>
        <p>Tu información guardada se conserva.</p>
        <div className="login-form"><button type="button" onClick={onRetry}>Reintentar</button></div>
      </section>
    </main>
  );
}
