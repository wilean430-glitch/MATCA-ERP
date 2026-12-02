export type InventoryMovementType = 'Entrada' | 'Salida' | 'Ajuste' | 'Producción' | 'Venta' | 'Compra' | 'Ruta' | 'Cambio';

export type InventoryMovementRow = {
  id: string;
  date: string;
  time: string;
  type: InventoryMovementType;
  quantity: number;
  origin: string;
  user: string;
  notes: string;
};

type Props = {
  rows: InventoryMovementRow[];
};

export default function InventoryMovementTable({ rows }: Props) {
  if (rows.length === 0) {
    return <div className="product-empty-layout">Aún no existen movimientos para este producto.</div>;
  }

  return (
    <div className="product-table-wrapper">
      <table className="product-table inventory-movement-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Hora</th>
            <th>Tipo</th>
            <th>Cantidad</th>
            <th>Origen</th>
            <th>Usuario</th>
            <th>Observaciones</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="product-table-row">
              <td>{row.date}</td>
              <td>{row.time}</td>
              <td>{row.type}</td>
              <td>{row.quantity}</td>
              <td>{row.origin}</td>
              <td>{row.user}</td>
              <td>{row.notes}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}