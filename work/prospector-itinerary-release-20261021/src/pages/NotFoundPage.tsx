import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <main className="not-found-page">
      <section>
        <p className="section-kicker">404</p>
        <h1>Pagina no encontrada</h1>
        <Link to="/">Volver al inicio</Link>
      </section>
    </main>
  );
}
