import { useEffect, useId, useRef } from 'react';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, LoaderCircle, Package, Power, PowerOff, ShieldCheck, X } from 'lucide-react';
import type { Product } from '@/domain/products/types';

type Props = {
  product: Product;
  active: boolean;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export default function ProductStatusDialog({ product, active, busy, error, onCancel, onConfirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const stock = Number(product.current_stock ?? 0);

  useEffect(() => {
    const dialog = ref.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog?.showModal();
    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`product-status-dialog ${active ? 'is-activating' : 'is-inactivating'}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      aria-modal="true"
      aria-busy={busy}
      onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      onClick={event => {
        if (busy || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onCancel();
      }}
    >
      <div className="product-status-dialog-content">
        <header className="product-status-dialog-heading">
          <span className="product-status-dialog-icon" aria-hidden="true">
            {active ? <CheckCircle2 size={26} /> : <AlertTriangle size={26} />}
          </span>
          <div>
            <p className="product-status-dialog-kicker">CONFIRMAR CAMBIO DE ESTADO</p>
            <h2 id={titleId}>{active ? 'Activar producto' : 'Inactivar producto'}</h2>
          </div>
          <button type="button" className="icon-button product-status-dialog-close" title="Cancelar" aria-label="Cancelar cambio de estado" disabled={busy} onClick={onCancel}>
            <X size={20} />
          </button>
        </header>

        <section className="product-status-dialog-product" aria-label="Producto seleccionado">
          <strong>{product.name}</strong>
          <span>SKU: {product.sku || '-'}</span>
          <div className="product-status-dialog-transition">
            <span className={`badge ${product.is_active !== false ? 'badge-success' : 'badge-muted'}`}>
              {product.is_active !== false ? 'Activo' : 'Inactivo'}
            </span>
            <ArrowRight size={16} aria-hidden="true" />
            <span className={`badge ${active ? 'badge-success' : 'badge-warning'}`}>{active ? 'Activo' : 'Inactivo'}</span>
          </div>
        </section>

        <p id={descriptionId} className="product-status-dialog-impact">
          {active ? 'El producto volverá a figurar como activo en el catálogo.' : 'El producto quedará marcado como inactivo en el catálogo. Puedes volver a activarlo después.'}
        </p>

        <ul className="product-status-dialog-preserved">
          <li><Package size={20} aria-hidden="true" /><span><strong>{stock.toLocaleString('es-MX')} {product.is_raw_material ? (product.unit || 'unidades') : 'piezas'}</strong> permanecen en inventario</span><Check size={17} aria-hidden="true" /></li>
          <li><ShieldCheck size={20} aria-hidden="true" /><span>Precios, datos e historial <strong>se conservan</strong></span><Check size={17} aria-hidden="true" /></li>
        </ul>

        {error ? <div className="product-status-dialog-error" role="alert"><AlertTriangle size={18} aria-hidden="true" /><span>{error}</span></div> : null}

        <footer className="product-status-dialog-actions">
          <button type="button" className="button-secondary" autoFocus disabled={busy} onClick={onCancel}>Cancelar</button>
          <button type="button" className="product-status-dialog-confirm" aria-label={`${active ? 'Confirmar activacion' : 'Confirmar inactivacion'} de ${product.name}`} disabled={busy} onClick={onConfirm}>
            {busy ? <LoaderCircle className="product-status-dialog-spinner" size={18} aria-hidden="true" /> : active ? <Power size={18} aria-hidden="true" /> : <PowerOff size={18} aria-hidden="true" />}
            {busy ? 'Guardando...' : active ? 'Sí, activar' : 'Sí, inactivar'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
