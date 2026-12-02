import type { LiquidationDelivery } from '@/domain/routes/liquidationLedger';
import './deliveries.css';
export function VehicleDeliverySummary({ deliveries }: { deliveries: LiquidationDelivery[] }) {
  if(!deliveries.length)return null;
  const total=deliveries.reduce((sum,delivery)=>sum+delivery.pieces,0);
  return <section className="delivery-card" aria-label="Cargas y recargas de la liquidación">
    <div className="delivery-heading"><div><h2>Cargas y recargas</h2><p>Entregas confirmadas desde la última devolución a bodega, hasta el cierre de esta jornada.</p></div><span className="delivery-badge">{deliveries.length} entregas</span></div>
    <table className="delivery-table"><thead><tr><th>Entrega</th><th>Recibida</th><th>Piezas</th></tr></thead><tbody>{deliveries.map(delivery=><tr key={delivery.id}>
      <td>{delivery.kind==='initial'?'Carga inicial':'Recarga'}</td><td>{new Date(delivery.receivedAt).toLocaleString('es-MX',{timeZone:'America/Mexico_City',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</td><td>{delivery.pieces}</td>
    </tr>)}</tbody></table><div className="delivery-total"><span>Total entregado en el periodo</span><strong>{total} piezas</strong></div>
    <p>Las piezas vendidas y los cambios se revisan por separado. Si hubo jornadas previas sin devolver producto, el sobrante se conserva en el saldo del vehículo.</p>
  </section>;
}
