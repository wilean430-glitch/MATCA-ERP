type LoadingScreenProps = {
  label?: string;
};

export function LoadingScreen({ label = 'Cargando' }: LoadingScreenProps) {
  return (
    <main className="loading-screen">
      <div className="loading-mark" />
      <p>{label}</p>
    </main>
  );
}
