type PlaceholderPageProps = {
  title: string;
};

export function PlaceholderPage({ title }: PlaceholderPageProps) {
  return (
    <div className="page">
      <p className="section-kicker">Modulo</p>
      <h2>{title}</h2>
      <p className="page-description">Estructura lista. La logica de negocio se implementara en la siguiente fase.</p>
    </div>
  );
}
