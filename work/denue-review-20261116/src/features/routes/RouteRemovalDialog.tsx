import { useEffect, useId, useRef, useState } from 'react';
import { Archive, LoaderCircle, RotateCcw, Trash2, X } from 'lucide-react';
import { archiveUsedRoute, deleteUnusedRoute, getRouteHistoricalReferences, routeRemovalError, type RouteReference } from '@/domain/routes/routeRemoval';
import './route-removal-dialog.css';

type Props = { route: { id: string; name: string }; onCancel: () => void; onRemoved: (archived: boolean) => void };

export function RouteRemovalDialog({ route, onCancel, onRemoved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const actionBusy = useRef(false);
  const [references, setReferences] = useState<RouteReference[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    let current = true;
    setError(''); setReferences(null);
    void getRouteHistoricalReferences(route.id).then(result => { if (current) setReferences(result); })
      .catch(reason => { if (current) setError(routeRemovalError(reason)); });
    return () => { current = false; };
  }, [route.id, attempt]);

  const archive = Boolean(references?.length);
  async function confirm() {
    if (actionBusy.current || references === null) return;
    actionBusy.current = true; setBusy(true); setError('');
    try {
      if (archive) await archiveUsedRoute(route.id);
      else await deleteUnusedRoute(route.id);
      onRemoved(archive);
    } catch (reason) { setError(routeRemovalError(reason)); }
    finally { actionBusy.current = false; setBusy(false); }
  }

  return <dialog ref={dialogRef} className="route-removal-dialog" aria-modal="true" aria-labelledby={titleId}
    aria-busy={busy || references === null && !error}
    onCancel={event => { event.preventDefault(); if (!actionBusy.current) onCancel(); }}>
    <header><h2 id={titleId}>{archive ? 'Archivar ruta' : 'Eliminar ruta'}</h2>
      <button type="button" className="icon-button" title="Cerrar" aria-label="Cerrar" disabled={busy} onClick={onCancel}><X size={20} /></button></header>
    <strong className="route-removal-name">{route.name}</strong>
    {references === null && !error ? <p role="status"><LoaderCircle size={18} /> Revisando historial...</p> : null}
    {references !== null ? <>
      <p>{archive ? 'Esta ruta tiene historial. Al archivarla dejara de aparecer en las listas activas; sus ventas y movimientos se conservan.'
        : 'Se eliminara esta ruta y sus asignaciones de tiendas. Las tiendas del catalogo se conservan.'}</p>
      {archive ? <ul>{references.map(reference => <li key={reference.table}>{reference.label}: {reference.count}</li>)}</ul> : null}
    </> : null}
    {error ? <p role="alert" className="route-removal-error">{error}</p> : null}
    <footer>
      <button type="button" className="button-secondary" disabled={busy} onClick={onCancel}>Cancelar</button>
      {references === null && error ? <button type="button" className="button-secondary" onClick={() => setAttempt(value => value + 1)}><RotateCcw size={16} /> Reintentar</button> : null}
      {references !== null ? <button type="button" className="route-removal-confirm" disabled={busy} onClick={() => void confirm()}>
        {busy ? <LoaderCircle size={16} /> : archive ? <Archive size={16} /> : <Trash2 size={16} />}
        {busy ? 'Guardando...' : archive ? 'Archivar ruta' : 'Eliminar definitivamente'}
      </button> : null}
    </footer>
  </dialog>;
}
