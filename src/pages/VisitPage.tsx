import { useEffect, useState } from 'react';
import {
  useParams,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { supabase } from '@/lib/supabase/client';
import { useAuth } from '@/app/providers/AuthProvider';
import { calculateRouteProgress } from '@/domain/routes/routeExecution';
import { saveLocalVisit, getCachedOpenVisit, getCachedVisits } from '@/lib/offline/localVisitRepository';
import {
  saveLocalSale,
  saveLocalSaleItem,
  getCachedSales,
  getCachedSaleItems,
  saveLocalPayment,
  getCachedPayments,
} from '@/lib/offline/localSalesRepository';
import { saveLocalChange, saveLocalChangeItem, getCachedChanges, getCachedChangeItems } from '@/lib/offline/localChangesRepository';
import { adjustLocalInventory, cacheProducts, getCachedProducts } from '@/lib/offline/localInventoryRepository';
import { getCachedRouteStops, getCachedStore, saveCachedRouteProgress } from '@/lib/offline/localRouteRepository';
import { processSyncQueue, startAutoSync } from '@/lib/offline/syncProcessor';

function mergeById<T extends { id?: unknown; local_id?: unknown }>(remote: T[], local: T[]) {
  const merged = new Map<string, T>();
  for (const item of [...remote, ...local]) {
    merged.set(String(item.id ?? item.local_id), item);
  }
  return [...merged.values()];
}

export function VisitPage() {
  const { storeId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate =
  useNavigate();
  const { user } = useAuth();
  const routeId = searchParams.get('routeId');
const [products, setProducts] = useState<any[]>([]);
  const [storeName, setStoreName] = useState('');
  const [visitId,setVisitId] =
  useState('');

  useEffect(() => {

  if (!storeId || !user?.id) return;

  createVisit();

  loadProducts();
  loadPayments();
  loadSales();
  loadSaleItems();
  loadMovements();
  loadChanges();
  loadChangeItems();
  loadStore();

}, [storeId, user?.id]);

useEffect(() => startAutoSync(), []);

async function finalizeVisit() {

  let currentVisitId = visitId;

if (!currentVisitId && user?.id) {

  const cachedOpenVisit =
    await getCachedOpenVisit(
      String(storeId),
      user.id
    );

  if (cachedOpenVisit) {
    currentVisitId = String(
      cachedOpenVisit.id ??
      cachedOpenVisit.local_id
    );

    setVisitId(currentVisitId);
  }
}

if (!currentVisitId) {
  alert(
    'No hay visita activa'
  );
  return;
}

  await saveLocalVisit({
    id: currentVisitId,
    store_id: storeId,
    seller_id: user?.id,
    route_id: routeId || null,
    status: 'cerrada',
    departure_at: new Date().toISOString(),
  });

  if (routeId && user?.id) {
    const [routeStops, routeVisits] = await Promise.all([
      getCachedRouteStops(routeId),
      getCachedVisits(routeId, user.id),
    ]);
    const progress = calculateRouteProgress(routeStops as never, routeVisits as never);
    await saveCachedRouteProgress(routeId, user.id, progress.nextStop?.store_id ?? null);
  }

  void processSyncQueue();

  alert(
    'Visita finalizada correctamente'
  );

  navigate('/ruta');
}


async function createVisit() {
  const currentUserId = user?.id;

  if (!currentUserId) return;

  const cachedOpenVisit = await getCachedOpenVisit(String(storeId), currentUserId);

  if (cachedOpenVisit) {
    setVisitId(String(cachedOpenVisit.id ?? cachedOpenVisit.local_id));
    return;
  }

  const localVisit = await saveLocalVisit({
    store_id: storeId,
    seller_id: currentUserId,
    route_id: routeId || null,
    arrival_at: new Date().toISOString(),
    status: 'en_curso',
  });

  setVisitId(String(localVisit.id));
  void processSyncQueue();
}
async function loadProducts() {
  const cached = await getCachedProducts();
  if (cached.length > 0) setProducts(cached);
  if (!navigator.onLine) return;

  const { data, error } = await supabase.from('products').select('*').order('name');
  if (error || !data) return;
  await cacheProducts(data);
  setProducts(data);
}

async function loadSales() {
  if (!storeId) return;
  const cached = await getCachedSales(storeId);
  setSales(cached);
  if (!navigator.onLine) return;

  const { data } = await supabase
    .from('sales')
    .select('*')
    .eq('store_id', storeId);

  if (data) setSales(mergeById(data, cached));
}
async function loadPayments() {
  if (!storeId) return;
  const cached = await getCachedPayments(storeId);
  setPayments(cached);
  if (!navigator.onLine) return;

  const { data } = await supabase
    .from('payments')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', {
      ascending: false,
    });

  if (data) setPayments(mergeById(data, cached));
}
async function loadMovements() {
  if (!navigator.onLine) return;

  const { data } = await supabase
    .from('movements')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', {
      ascending: false,
    });
    

  if (data) {
    setMovements(data);
  }
}
async function loadChanges() {
  if (!storeId) return;
  const cached = await getCachedChanges(storeId);
  setChanges(cached);
  if (!navigator.onLine) return;

  const { data } = await supabase
    .from('change_headers')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', {
      ascending: false,
    });

  if (data) setChanges(mergeById(data, cached));
}
async function loadSaleItems() {
  const cached = await getCachedSaleItems();
  setSaleItemsData(cached);
  if (!navigator.onLine) return;

  const { data } =
    await supabase
      .from('sale_items')
      .select('*');

  if (data) setSaleItemsData(mergeById(data, cached));
}
async function loadChangeItems() {
  const cached = await getCachedChangeItems();
  setChangeItems(cached);
  if (!navigator.onLine) return;

  const { data } = await supabase
    .from('change_items')
    .select('*');

  if (data) setChangeItems(mergeById(data, cached));
}
  async function loadStore() {
    const cached = await getCachedStore(String(storeId));
    if (cached?.name) setStoreName(String(cached.name));
    if (!navigator.onLine) return;

    const { data } = await supabase
      .from('stores')
      .select('name')
      .eq('id', storeId)
      .single();

    if (data) {
      setStoreName(data.name);
    }
  }
const [showSaleForm, setShowSaleForm] = useState(false);
const [showPaymentForm, setShowPaymentForm] =
  useState(false);
  const [showMovementForm,
  setShowMovementForm] =
  useState(false);
  const [changeType, setChangeType] =
  useState('');

const [showDeliveredSection,
  setShowDeliveredSection] =
  useState(false);
  const [returnedItems,
  setReturnedItems] =
  useState<any[]>([]);
  const [deliveredItems,
  setDeliveredItems] =
  useState<any[]>([]);
  const [movementProductId,
  setMovementProductId] =
  useState('');

const [movementQuantity,
  setMovementQuantity] =
  useState(1);

const [movementReason,
  setMovementReason] =
  useState('');

const [movementNotes,
  setMovementNotes] =
  useState('');
const [selectedProductId, setSelectedProductId] = useState('');
const [quantity, setQuantity] = useState(1);
const [paymentAmount, setPaymentAmount] =
  useState('');
  const [payments, setPayments] =
  useState<any[]>([]);
  const [sales, setSales] =
  useState<any[]>([]);
  const [saleItemsData,
  setSaleItemsData] =
  useState<any[]>([]);
  const [paymentReference, setPaymentReference] =
  useState('');
const [saleItems, setSaleItems] = useState<any[]>([]);
const [movements, setMovements] =
  useState<any[]>([]);
  const [changes, setChanges] =
  useState<any[]>([]);
  const [showVisitSummary,
  setShowVisitSummary] =
  useState(false);
  
  const [changeItems,
  setChangeItems] =
  useState<any[]>([]);
const totalSold = sales.reduce(
  (sum, sale) => sum + Number(sale.total || 0),
  0
);

const totalCollected = payments.reduce(
  (sum, payment) => sum + Number(payment.amount || 0),
  0
);

const pendingBalance =
  totalSold - totalCollected;
  const currentVisitSales = sales.filter(
  (sale) =>
    sale.visit_id === visitId
);
const currentVisitSaleIds =
  currentVisitSales.map(
    (sale) => sale.id
  );
  const currentVisitSaleItems =
  saleItemsData.filter(
    (item) =>
      currentVisitSaleIds.includes(
        item.sale_id
      )
  );
  const currentVisitChanges =
  changes.filter(
    (change) =>
      change.visit_id === visitId
  );

const currentVisitChangeIds =
  currentVisitChanges.map(
    (change) => change.id
  );

const currentVisitChangeItems =
  changeItems.filter(
    (item) =>
      currentVisitChangeIds.includes(
        item.change_id
      )
  );
  const changedPieces =
  currentVisitChangeItems
    .filter(
      (item) =>
        item.direction ===
        'received'
    )
    .reduce(
      (sum, item) =>
        sum +
        Number(item.quantity || 0),
      0
    );
const currentVisitPayments =
  payments.filter(
    (payment) =>
      payment.visit_id === visitId
  );

const currentVisitCollected =
  currentVisitPayments.reduce(
    (sum, payment) =>
      sum + Number(payment.amount || 0),
    0
  );

const currentVisitTotal =
  currentVisitSales.reduce(
    (sum, sale) =>
      sum + Number(sale.total || 0),
    0
  );
const saleDraftTotal = saleItems.reduce(
  (sum, item) => sum + Number(item.subtotal || 0),
  0
);
const hasValidSaleDraft =
  saleItems.length > 0 &&
  saleDraftTotal > 0;
const hasValidCurrentVisitSale =
  currentVisitSales.length > 0 &&
  currentVisitSaleItems.length > 0 &&
  currentVisitTotal > 0;
const paymentAmountNumber = Number(paymentAmount);
const canRegisterPayment =
  hasValidCurrentVisitSale &&
  pendingBalance > 0 &&
  paymentAmountNumber > 0 &&
  paymentAmountNumber <= pendingBalance;
const deliveredItemsTotal = deliveredItems.reduce(
  (sum, item) => sum + Number(item.quantity || 0),
  0
);
const returnedItemsTotal = returnedItems.reduce(
  (sum, item) => sum + Number(item.quantity || 0),
  0
);
const canRegisterChange =
  deliveredItemsTotal > 0 &&
  returnedItemsTotal > 0 &&
  deliveredItemsTotal === returnedItemsTotal;
  return (
  <div style={{ padding: '24px' }}>
      <h1>🚚 Visita de tienda</h1>

      <div
        style={{
          background: '#fff',
          borderRadius: '12px',
          padding: '24px',
          marginTop: '20px',
        }}
      >
        <h2>{storeName}</h2>

        <p>
          <strong>ID:</strong> {storeId}
        </p>
        <div
  style={{
    background: '#f8fafc',
    
    border: '1px solid #ddd',
    borderRadius: '12px',
    padding: '16px',
    marginTop: '20px',
    marginBottom: '20px',
  }}
  
  
>
  <h3>💳 Estado de Cuenta</h3>

  <p>
    <strong>Total vendido:</strong> $
    {totalSold.toFixed(2)}
  </p>
  

  <p>
    <strong>Total cobrado:</strong> $
    {totalCollected.toFixed(2)}
  </p>

  <p>
    <strong>Saldo pendiente:</strong> $
    {pendingBalance.toFixed(2)}
  </p>

  <p>
    <strong>Estado:</strong>{' '}
    {pendingBalance <= 0
      ? '🟢 PAGADO'
      : '🟠 PENDIENTE'}
  </p>
  
</div>
<div
  style={{
    background: '#fefce8',
    border: '1px solid #ddd',
    borderRadius: '12px',
    padding: '16px',
    marginBottom: '20px',
  }}
>
  <h3>📅 Resumen de esta visita</h3>

  <p>
    <strong>Vendido hoy:</strong> $
    {currentVisitTotal.toFixed(2)}
  </p>


   

  <p>
  </p>
</div>

{showVisitSummary && (
  <div
    style={{
      marginTop: '20px',
      padding: '20px',
      border: '1px solid #ddd',
      borderRadius: '12px',
      background: '#fafafa',
    }}
  >
    <h3>
      📝 Generar nota
    </h3>
<hr />
<h4>
🛒 Ventas
</h4>

{currentVisitSaleItems.map(
  (item, index) => {
    const product =
      products.find(
        (p) =>
          p.id ===
          item.product_id
      );

    return (
      <div key={index}>
        • {product?.name}
        {' x'}
        {item.quantity}
      </div>
    );
  }
)}
<hr />

<h4>
  🔄 Cambios
</h4>

<p>
  📥 Recibido
</p>

{currentVisitChangeItems
  .filter(
    (item) =>
      item.direction ===
      'received'
  )
  .map((item, index) => {
    const product =
      products.find(
        (p) =>
          p.id ===
          item.product_id
      );

    return (
      <div key={index}>
        • {product?.name}
        {' x'}
        {item.quantity}
      </div>
    );
  })}
  <p
  style={{
    marginTop: '10px',
  }}
>
  📤 Entregado
</p>


{currentVisitChangeItems
  .filter(
    (item) =>
      item.direction ===
      'delivered'
  )
  .map((item, index) => {
    const product =
      products.find(
        (p) =>
          p.id ===
          item.product_id
      );

    return (
      <div key={index}>
        • {product?.name}
        {' x'}
        {item.quantity}
      </div>
    );
  })}
  <p>
  🔄 Piezas cambiadas:
  {' '}
  {changedPieces}
</p>
   <p>
  🛒 Ventas:
  {' '}
  ${currentVisitTotal}
</p>

   <p>
  💰 Cobros:
  {' '}
  ${currentVisitCollected}
</p>

  <p>
  📌 Pendiente:
  {' '}
  ${pendingBalance.toFixed(2)}
</p>
  </div>
)}
<div
  style={{
    display: 'flex',
    gap: '12px',
    marginTop: '20px',
    flexWrap: 'wrap',
  }}
>
<button
  onClick={() => {
    setShowSaleForm(!showSaleForm);

    setShowPaymentForm(false);
    setShowMovementForm(false);
  }}
>
  📦 Venta
</button>
         <button
  onClick={() => {
    setShowPaymentForm(
      !showPaymentForm
    );

    setShowSaleForm(false);
    setShowMovementForm(false);
  }}
>
  💰 Cobro
</button>
<button
  onClick={() => {
    setShowMovementForm(
      !showMovementForm
    );

    setShowSaleForm(false);
    setShowPaymentForm(false);
  }}
>
  🔄 Movimiento
</button>

          <button
  onClick={() => {
    setShowVisitSummary(
      !showVisitSummary
    );

    setShowSaleForm(false);
    setShowPaymentForm(false);
    setShowMovementForm(false);
  }}
>
  📝 Nota
</button>
</div>

        <div
          style={{
            display: 'flex',
            gap: '12px',
            marginTop: '20px',
            flexWrap: 'wrap',
          }}
        >
            {showSaleForm && (
  <div
    style={{
      marginTop: '24px',
      padding: '20px',
      border: '1px solid #ddd',
      borderRadius: '12px',
      background: '#fafafa',
    }}
    
  >
    <h3>📦 Registrar venta</h3>
 
<hr style={{ marginTop: '20px' }} />


    <div style={{ marginTop: '12px' }}>
      <label>Producto</label>

 <select
  value={selectedProductId}
  onChange={(e) => setSelectedProductId(e.target.value)}
  style={{
    width: '100%',
    padding: '10px',
    marginTop: '6px',
  }}
>
    <option value="">
  Selecciona un producto
</option>
  {products.map((product) => (
    <option
      key={product.id}
      value={product.id}
    >
      {product.name}
    </option>
  ))}
</select>
    </div>

    <div style={{ marginTop: '12px' }}>
      <label>Cantidad</label>

      <input
  type="number"
  value={quantity}
  onChange={(e) => setQuantity(Number(e.target.value))}
        style={{
          width: '100%',
          padding: '10px',
          marginTop: '6px',
        }}
      />
    </div>
    <button
  onClick={() => {
    const product = products.find(
      (p) => p.id === selectedProductId
    );

    if (!product) {
      alert('Selecciona un producto');
      return;
    }

    const newItem = {
  product_id: product.id,
  product_name: product.name,
  quantity,
  unit_price: product.sale_price,
  subtotal: quantity * product.sale_price,
};

    const existingItem = saleItems.find(
  (item) => item.product_id === product.id
);

if (existingItem) {
  setSaleItems(
    saleItems.map((item) =>
      item.product_id === product.id
        ? {
            ...item,
            quantity: item.quantity + quantity,
            subtotal:
              (item.quantity + quantity) *
              item.unit_price,
          }
        : item
    )
  );
} else {
  setSaleItems([...saleItems, newItem]);
}

    setSelectedProductId('');
    setQuantity(1);
  }}
>
  ➕ Agregar producto
</button>
<div style={{ marginTop: '20px' }}>
  <h4>🛒 Productos de la venta</h4>

  {saleItems.map((item, index) => (
    <div
      key={index}
      style={{
        border: '1px solid #ddd',
        padding: '10px',
        marginBottom: '8px',
        borderRadius: '8px',
      }}
    >
      <strong>{item.product_name}</strong>

<br />

Cantidad: {item.quantity}
<br />

<button
  onClick={() => {
    setReturnedItems(
      returnedItems.filter(
        (_, i) => i !== index
      )
    );
  }}
>
  🗑 Eliminar
</button>
<br />

<button
  onClick={() => {
    setSaleItems(
      saleItems.map((saleItem, i) =>
        i === index
          ? {
              ...saleItem,
              quantity: Math.max(
                1,
                saleItem.quantity - 1
              ),
              subtotal:
                Math.max(
                  1,
                  saleItem.quantity - 1
                ) * saleItem.unit_price,
            }
          : saleItem
      )
    );
  }}
>
  ➖
</button>

<span style={{ margin: '0 10px' }}>
  {item.quantity}
</span>

<button
  onClick={() => {
    setSaleItems(
      saleItems.map((saleItem, i) =>
        i === index
          ? {
              ...saleItem,
              quantity: saleItem.quantity + 1,
              subtotal:
                (saleItem.quantity + 1) *
                saleItem.unit_price,
            }
          : saleItem
      )
    );
  }}
>
  ➕
</button>

<br />

Precio: ${item.unit_price}

<br />

Subtotal: ${item.subtotal}
<br />

<button
  onClick={() => {
    setSaleItems(
      saleItems.filter(
        (_, i) => i !== index
      )
    );
  }}
>
  🗑 Eliminar
</button>
    </div>
  ))}
  <hr />

<p>
  <p>
  Subtotal: $

  {saleItems.reduce(
    (sum, item) => sum + item.subtotal,
    0
  )}
</p>

<p>
  Descuento: $0
</p>

<p
  style={{
    fontSize: '20px',
    fontWeight: 'bold',
  }}
>
  TOTAL: $

  {saleItems.reduce(
    (sum, item) => sum + item.subtotal,
    0
  )}
</p>
</p>
</div>


<button
  onClick={async () => {
   const saleSubtotal = saleItems.reduce(
  (sum, item) => sum + item.subtotal,
  0
);

if (saleItems.length === 0 || saleSubtotal <= 0) {
  alert('Debes agregar al menos un producto antes de guardar la venta.');
  return;
}

const saleData = {
  visit_id: visitId,
  store_id: storeId,
  seller_id: user?.id,

  subtotal: saleSubtotal,
  discount_total: 0,
  total: saleSubtotal,
};

  if (!visitId || !user?.id) {
    alert('No hay visita activa');
    return;
  }

  const localSale = await saveLocalSale(saleData);
  const saleId = String(localSale.id);
  const localItems: Array<Awaited<ReturnType<typeof saveLocalSaleItem>>> = [];

  for (const item of saleItems) {
    const localItem = await saveLocalSaleItem({
      sale_id: saleId,
      product_id: item.product_id,
      quantity: item.quantity,
      unit_price: item.unit_price,
      discount_amount: 0,
      subtotal: item.subtotal,
    });
    localItems.push(localItem);
    await adjustLocalInventory(item.product_id, user.id, -Number(item.quantity), {
      storeId,
      visitId,
      reason: 'sale',
    });
  }

setSales((current) => mergeById(current, [localSale]));
setSaleItemsData((current) => mergeById(current, localItems));

setSaleItems([]);
setSelectedProductId('');
setQuantity(1);
void processSyncQueue();
alert('Venta completa guardada');
  }}
  style={{
    marginTop: '16px',
    background: hasValidSaleDraft ? '#10b981' : '#94a3b8',
    color: '#fff',
    border: 'none',
    padding: '12px 18px',
    borderRadius: '8px',
    cursor: hasValidSaleDraft ? 'pointer' : 'not-allowed',
    width: '100%',
  }}
  disabled={!hasValidSaleDraft}
>
  <div style={{ marginTop: '10px' }}>
    Producto: {selectedProductId}
    <br />
    Cantidad: {quantity}
  </div>

 Guardar venta
</button>
  </div>
)}
 {showPaymentForm && (
  <div
    style={{
      marginTop: '24px',
      padding: '20px',
      border: '1px solid #ddd',
      borderRadius: '12px',
      background: '#fafafa',
    }}
  >
    <h3>💰 Registrar cobro</h3>

    <input
  type="number"
  placeholder="Monto recibido"
  value={paymentAmount}
  onChange={(e) =>
    setPaymentAmount(
      e.target.value
    )
  }
  style={{
    width: '100%',
    padding: '10px',
    marginTop: '10px',
  }}
/>
<p>
  Monto capturado: $
  {paymentAmount || 0}
</p>
{pendingBalance > 0 ? (
  <button
    onClick={() => {
      if (!hasValidCurrentVisitSale) {
        alert('Debes agregar al menos un producto antes de registrar un pago.');
        return;
      }

      setPaymentAmount(
        pendingBalance.toString()
      );
    }}
    disabled={!hasValidCurrentVisitSale}
    style={{
      marginTop: '10px',
      width: '100%',
      padding: '10px',
      cursor: hasValidCurrentVisitSale ? 'pointer' : 'not-allowed',
      opacity: hasValidCurrentVisitSale ? 1 : 0.6,
    }}
  >
    💰 Liquidar cuenta
  </button>
) : (
  <div
    style={{
      marginTop: '10px',
      textAlign: 'center',
      padding: '10px',
    }}
  >
    🟢 Cuenta liquidada
  </div>
)}

<input
  placeholder="Referencia (opcional)"
  value={paymentReference}
  onChange={(e) =>
    setPaymentReference(
      e.target.value
    )
  }
  style={{
    width: '100%',
    padding: '10px',
    marginTop: '10px',
  }}
/><button
  onClick={async () => {
    const amount = Number(paymentAmount);

if (!hasValidCurrentVisitSale) {
  alert(
    'Debes agregar al menos un producto antes de registrar un pago.'
  );
  return;
}

if (amount <= 0) {
  alert(
    'El monto del pago debe ser mayor que cero.'
  );
  return;
}

if (amount > pendingBalance) {
  alert(
    'No puedes cobrar más de lo que debe la tienda'
  );
  return;
}

    if (!visitId || !user?.id) {
      alert('No hay visita activa');
      return;
    }

    const localPayment = await saveLocalPayment({
      store_id: storeId,
      seller_id: user.id,
      visit_id: visitId,
      amount: Number(paymentAmount),
      reference: paymentReference,
      status: 'capturado',
      paid_at: new Date().toISOString(),
    });

  setPayments((current) => mergeById(current, [localPayment]));

  setPaymentAmount('');
  setPaymentReference('');

  void processSyncQueue();
  alert('Cobro guardado');
  }}
  disabled={!canRegisterPayment}
  style={{
    marginTop: '12px',
    background: canRegisterPayment ? '#10b981' : '#94a3b8',
    color: '#fff',
    border: 'none',
    padding: '12px',
    borderRadius: '8px',
    cursor: canRegisterPayment ? 'pointer' : 'not-allowed',
    width: '100%',
  }}
>
  Guardar cobro
</button>
<h4>
  💰 Historial de cobros
</h4>

{payments.map((payment, index) => (
  <div
    key={index}
    style={{
      border: '1px solid #ddd',
      padding: '10px',
      marginBottom: '8px',
      borderRadius: '8px',
      marginTop: '8px',
    }}
  >
    <strong>
      ${payment.amount}
    </strong>

    <br />

    Ref:
    {' '}
    {payment.reference || '-'}
  </div>
))}
  </div>
  )}
  {showMovementForm && (
  <div
    style={{
      marginTop: '24px',
      padding: '20px',
      border: '1px solid #ddd',
      borderRadius: '12px',
      background: '#fafafa',
    }}
  >
    <h3>
  🔄 Cambio de Producto
</h3>

    <div style={{ marginTop: '12px' }}>
  <label>
    Tipo de cambio
  </label>
  
  <select
    value={changeType}
    onChange={(e) =>
      setChangeType(
        e.target.value
      )
    }
    style={{
      width: '100%',
      padding: '10px',
      marginTop: '6px',
    }}
  >
    <option value="">
      Selecciona una opción
    </option>

    <option value="vencido">
      Producto vencido
    </option>

    <option value="danado">
      Producto dañado
    </option>

    <option value="rotacion">
      Baja rotación / cambio de sabor
    </option>
  </select>
</div>
{changeType && (
  <div
    style={{
      marginTop: '20px',
      padding: '12px',
      background: '#f8fafc',
      borderRadius: '8px',
    }}
  >
    <strong>
      📥 Productos retirados de tienda
    </strong>

    <p>
      Captura los productos que la tienda te entrega.
    </p>
  </div>
)}
{changeType && (

    <div style={{ marginTop: '12px' }}>
  <label>Producto</label>

  <select
    value={movementProductId}
    onChange={(e) =>
      setMovementProductId(
        e.target.value
      )
    }
    style={{
      width: '100%',
      padding: '10px',
      marginTop: '6px',
    }}
  >
    <option value="">
      Selecciona un producto
    </option>

    {products.map((product) => (
      <option
        key={product.id}
        value={product.id}
      >
        {product.name}
      </option>
    ))}
  </select>
</div>
)}
<div style={{ marginTop: '12px' }}>
  <label>Cantidad</label>

  <input
    type="number"
    value={movementQuantity}
    onChange={(e) =>
      setMovementQuantity(
        Number(e.target.value)
      )
    }
    style={{
      width: '100%',
      padding: '10px',
      marginTop: '6px',
    }}
  />
</div>

<div style={{ marginTop: '12px' }}>
 
</div>
<div style={{ marginTop: '12px' }}>
  
</div>
<button
  onClick={() => {
    const product = products.find(
      (p) => p.id === movementProductId
    );

    if (!product) {
      alert(
        'Selecciona un producto'
      );
      return;
    }

    const existingItem =
  returnedItems.find(
    (item) =>
      item.product_id ===
      product.id
  );

if (existingItem) {
  setReturnedItems(
    returnedItems.map(
      (item) =>
        item.product_id ===
        product.id
          ? {
              ...item,
              quantity:
                item.quantity +
                movementQuantity,
            }
          : item
    )
  );
} else {
  setReturnedItems([
    ...returnedItems,
    {
      product_id:
        product.id,
      product_name:
        product.name,
      quantity:
        movementQuantity,
    },
  ]);
}

    setMovementProductId('');
    setMovementQuantity(1);
  }}
  style={{
    marginTop: '12px',
    width: '100%',
  }}
>
  ➕ Agregar producto retirado
</button>
<div style={{ marginTop: '20px' }}>
  <h4>
    📥 Productos retirados
  </h4>

  {returnedItems.map(
  (item, index) => (
    <div
      key={index}
      style={{
        border: '1px solid #ddd',
        padding: '10px',
        marginTop: '8px',
        borderRadius: '8px',
      }}
    >
      {item.product_name}

      <br />

      Cantidad:
      {' '}
      {item.quantity}
      <br />
{!showDeliveredSection && (
<button
  onClick={() => {
    setReturnedItems(
      returnedItems.map(
        (returnedItem, i) =>
          i === index
            ? {
                ...returnedItem,
                quantity: Math.max(
                  1,
                  returnedItem.quantity - 1
                ),
              }
            : returnedItem
      )
    );
  }}
>
  ➖
</button>
)}

<span
  style={{
    margin: '0 10px',
  }}
>
  {item.quantity}
</span>
{!showDeliveredSection && (
<button
  onClick={() => {
    setReturnedItems(
      returnedItems.map(
        (returnedItem, i) =>
          i === index
            ? {
                ...returnedItem,
                quantity:
                  returnedItem.quantity + 1,
              }
            : returnedItem
      )
    );
  }}
>
  ➕
</button>
)}
      <br />
{!showDeliveredSection && (
      <button
        onClick={() => {
          setReturnedItems(
            returnedItems.filter(
              (_, i) => i !== index
            )
          );
        }}
      >
        🗑 Eliminar
      </button>
      )}
    </div>
  )
)}
 

  <p
    style={{
      marginTop: '10px',
      fontWeight: 'bold',
    }}
  >
    Total retirado:
    {' '}
    {returnedItems.reduce(
      (sum, item) =>
        sum + item.quantity,
      0
    )}
    {' '}
    piezas
  </p>
</div>
<button
  onClick={() => {
  if (
    returnedItems.length === 0
  ) {
    alert(
      'Agrega al menos un producto retirado'
    );
    return;
  }

  setShowDeliveredSection(
    true
  );
}}
  style={{
    marginTop: '12px',
    width: '100%',
    padding: '10px',
  }}
>
  ➡ Continuar
</button>
 {showDeliveredSection && (
  <div
    style={{
      marginTop: '20px',
      padding: '12px',
      background: '#f0fdf4',
      borderRadius: '8px',
    }}
  >
    <h4>
      📤 Productos entregados a tienda
    </h4>

    <p>
      Debes entregar exactamente{' '}
      {
        returnedItems.reduce(
          (sum, item) =>
            sum +
            item.quantity,
          0
        )
      }{' '}
      piezas.
    </p>
  </div>
)}
{showDeliveredSection && (
<>
<div style={{ marginTop: '12px' }}>
  <label>
    Producto
  </label>

  <select
    value={movementProductId}
    onChange={(e) =>
      setMovementProductId(
        e.target.value
      )
    }
    style={{
      width: '100%',
      padding: '10px',
      marginTop: '6px',
    }}
  >
    <option value="">
      Selecciona un producto
    </option>

    {products.map((product) => (
      <option
        key={product.id}
        value={product.id}
      >
        {product.name}
      </option>
    ))}
  </select>
</div>

<div style={{ marginTop: '12px' }}>
  <label>
    Cantidad
  </label>

  <input
    type="number"
    value={movementQuantity}
    onChange={(e) =>
      setMovementQuantity(
        Number(e.target.value)
      )
    }
    style={{
      width: '100%',
      padding: '10px',
      marginTop: '6px',
    }}
  />
</div>
<button
  onClick={() => {
    const product = products.find(
      (p) => p.id === movementProductId
    );

    if (!product) {
      alert(
        'Selecciona un producto'
      );
      return;
    }

   const existingItem =
  deliveredItems.find(
    (item) =>
      item.product_id ===
      product.id
  );

if (existingItem) {
  setDeliveredItems(
    deliveredItems.map(
      (item) =>
        item.product_id ===
        product.id
          ? {
              ...item,
              quantity:
                item.quantity +
                movementQuantity,
            }
          : item
    )
  );
} else {
  setDeliveredItems([
    ...deliveredItems,
    {
      product_id:
        product.id,
      product_name:
        product.name,
      quantity:
        movementQuantity,
    },
  ]);
}
    setMovementProductId('');
    setMovementQuantity(1);
  }}
  style={{
    marginTop: '12px',
    width: '100%',
  }}
>
  ➕ Agregar producto entregado
</button>
<div style={{ marginTop: '20px' }}>
  <h4>
    📤 Productos entregados
  </h4>

  {deliveredItems.map(
    (item, index) => (
      <div
        key={index}
        style={{
          border:
            '1px solid #ddd',
          padding: '10px',
          marginTop: '8px',
          borderRadius: '8px',
        }}
      >
        {item.product_name}

        <br />

        Cantidad:
        {' '}
        {item.quantity}
        <br />

<button
  onClick={() => {
    setDeliveredItems(
      deliveredItems.map(
        (deliveredItem, i) =>
          i === index
            ? {
                ...deliveredItem,
                quantity: Math.max(
                  1,
                  deliveredItem.quantity - 1
                ),
              }
            : deliveredItem
      )
    );
  }}
>
  ➖
</button>

<span
  style={{
    margin: '0 10px',
  }}
>
  {item.quantity}
</span>

<button
  onClick={() => {
    setDeliveredItems(
      deliveredItems.map(
        (deliveredItem, i) =>
          i === index
            ? {
                ...deliveredItem,
                quantity:
                  deliveredItem.quantity + 1,
              }
            : deliveredItem
      )
    );
  }}
>
  ➕
</button>
        <br />

<button
  onClick={() => {
    setDeliveredItems(
      deliveredItems.filter(
        (_, i) => i !== index
      )
    );
  }}
>
  🗑 Eliminar
</button>
      </div>
    )
  )}

  <p
    style={{
      marginTop: '10px',
      fontWeight: 'bold',
    }}
  >
    Total entregado:
    {' '}
    {deliveredItems.reduce(
      (sum, item) =>
        sum + item.quantity,
      0
    )}
    {' '}
    piezas
  </p>
  <p
  style={{
    fontWeight: 'bold',
    color:
      deliveredItems.reduce(
        (sum, item) =>
          sum + item.quantity,
        0
      ) ===
      returnedItems.reduce(
        (sum, item) =>
          sum + item.quantity,
        0
      )
        ? 'green'
        : 'red',
  }}
>
  Estado:

  {' '}

  {deliveredItems.reduce(
    (sum, item) =>
      sum + item.quantity,
    0
  ) ===
  returnedItems.reduce(
    (sum, item) =>
      sum + item.quantity,
    0
  )
    ? '✅ Cantidades cuadradas'
    : '❌ Cantidades no cuadran'}
</p>
</div>
</>
)}
<button
disabled={!canRegisterChange}
  onClick={async () => {
    if (!visitId || !user?.id) {
      alert('No hay visita activa');
      return;
    }

    if (!canRegisterChange) {
      alert('Debes capturar productos entregados y recibidos antes de guardar un cambio.');
      return;
    }

    const localChange = await saveLocalChange({
      store_id: storeId,
      visit_id: visitId,
      seller_id: user.id,
      change_type: changeType,
      created_at: new Date().toISOString(),
    });

const changeId = String(localChange.id);
const localChangeItems: Array<Awaited<ReturnType<typeof saveLocalChangeItem>>> = [];
for (const item of returnedItems) {
  const localItem = await saveLocalChangeItem({
      change_id: changeId,
      product_id: item.product_id,
      quantity: item.quantity,
      direction: 'received',
    });
  localChangeItems.push(localItem);
  await adjustLocalInventory(item.product_id, user.id, Number(item.quantity), {
    storeId,
    visitId,
    reason: 'change_received',
  });
}
for (const item of deliveredItems) {
  const localItem = await saveLocalChangeItem({
      change_id: changeId,
      product_id: item.product_id,
      quantity: item.quantity,
      direction: 'delivered',
    });
  localChangeItems.push(localItem);
  await adjustLocalInventory(item.product_id, user.id, -Number(item.quantity), {
    storeId,
    visitId,
    reason: 'change_delivered',
  });
}
setReturnedItems([]);
setDeliveredItems([]);

setMovementProductId('');
setMovementQuantity(1);

setShowDeliveredSection(false);

setChanges((current) => mergeById(current, [localChange]));
setChangeItems((current) => mergeById(current, localChangeItems));
void processSyncQueue();

alert('Cambio guardado');
  }}
  style={{
    marginTop: '16px',
    background: '#f59e0b',
    color: '#fff',
    border: 'none',
    padding: '12px',
    borderRadius: '8px',
    cursor: 'pointer',
    width: '100%',
    opacity:
  deliveredItems.reduce(
    (sum, item) =>
      sum + item.quantity,
    0
  ) !==
  returnedItems.reduce(
    (sum, item) =>
      sum + item.quantity,
    0
  )
    ? 0.5
    : 1,
  }}
>
  💾 Guardar movimiento
  
</button>
<hr style={{ marginTop: '20px' }} />


<h4>
  🔄 Historial de movimientos
</h4>

{changes.map((change) => (
  <div
    key={change.id}
    style={{
      border: '1px solid #ddd',
      padding: '12px',
      borderRadius: '8px',
      marginTop: '10px',
    }}
  >
    <strong>
      Tipo:
    </strong>{' '}
    {change.change_type}

    <br />

    <strong>
      Fecha:
    </strong>{' '}
    {new Date(
      change.created_at
    ).toLocaleString()}
    <hr />

<div style={{ marginTop: '10px' }}>
  <strong>
    📥 Recibidos
  </strong>

  {changeItems
    .filter(
      (item) =>
        item.change_id ===
          change.id &&
        item.direction ===
          'received'
    )
    .map((item, index) => {
      const product =
        products.find(
          (p) =>
            p.id ===
            item.product_id
        );

      return (
        <div key={index}>
          • {product?.name} - {item.quantity}
        </div>
      );
    })}
</div>

<div style={{ marginTop: '10px' }}>
  <strong>
    📤 Entregados
  </strong>

  {changeItems
    .filter(
      (item) =>
        item.change_id ===
          change.id &&
        item.direction ===
          'delivered'
    )
    .map((item, index) => {
      const product =
        products.find(
          (p) =>
            p.id ===
            item.product_id
        );

      return (
        <div key={index}>
          • {product?.name} - {item.quantity}
        </div>
      );
    })}
</div>
  </div>
))}
  </div>
  )}
<button
  onClick={() => {
    if (pendingBalance > 0) {
  const confirmar =
    window.confirm(
      `La tienda aún debe $${pendingBalance.toFixed(2)}.
¿Deseas finalizar la visita?`
    );

  if (!confirmar) return;

  finalizeVisit();
  return;
}

const confirmar =
  window.confirm(
    '¿Finalizar visita?'
  );

if (confirmar) {
  finalizeVisit();
}

  }}
  style={{
    width: '100%',
    marginTop: '20px',
    padding: '14px',
    background: '#16a34a',
    color: 'white',
    border: 'none',
    borderRadius: '8px',
  }}
>
  🏁 Finalizar visita
</button>
  
        </div>
      </div>
      </div>
    
  );
} 
