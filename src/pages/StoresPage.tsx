import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { useNavigate } from 'react-router-dom';

type Store = {
  id: string;
  code: string | null;
  name: string;
  operative_status: string;
  priority: number;

  store_locations?: {
    id: string;
    latitude: number | null;
    longitude: number | null;
    address: string | null;
    reference: string | null;
  }[];
};

export function StoresPage() {
  const navigate = useNavigate();
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [reference, setReference] = useState('');
  const [priority, setPriority] = useState('3');

  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [editingStoreId, setEditingStoreId] = useState<string | null>(null);

  const inputStyle = {
    width: '100%',
    padding: '14px',
    borderRadius: '10px',
    border: '1px solid #d9d9d9',
    fontSize: '16px',
    outline: 'none',
  };

async function loadStores() {
  const { data, error } = await supabase
    .from('stores')
    .select(`
      *,
      store_locations(*)
    `)
    .is('deleted_at', null)
    .order('name');

  console.log(JSON.stringify(data, null, 2));
  console.log(error);

  setStores((data as Store[]) || []);
  setLoading(false);
}

  function captureLocation() {
    if (!navigator.geolocation) {
      alert('Tu dispositivo no soporta GPS');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLatitude(position.coords.latitude);
        setLongitude(position.coords.longitude);

        alert('Ubicación capturada correctamente');
      },
      () => {
        alert('No fue posible obtener la ubicación');
      },
      {
        enableHighAccuracy: true,
      },
    );
  }

 async function updateStore() {
  if (!editingStoreId) return;

  const { error } = await supabase
    .from('stores')
    .update({
      code: code || null,
      name,
      priority: Number(priority),
    })
    .eq('id', editingStoreId);

  if (error) {
    alert(error.message);
    return;
  }

  // ACTUALIZAR CONTACTO
  if (contactName || phone) {
    await supabase
      .from('store_contacts')
      .upsert({
        store_id: editingStoreId,
        name: contactName || 'Principal',
        phone: phone || null,
        is_primary: true,
      });
  }

 // ACTUALIZAR GPS
if (latitude && longitude) {

  const { data: existingLocation } = await supabase
    .from('store_locations')
    .select('id')
    .eq('store_id', editingStoreId)
    .limit(1)
    .maybeSingle();

  if (existingLocation) {

    await supabase
      .from('store_locations')
      .update({
        latitude,
        longitude,
        reference: reference || null,
      })
      .eq('id', existingLocation.id);

  } else {

    await supabase
      .from('store_locations')
      .insert({
        store_id: editingStoreId,
        latitude,
        longitude,
        reference: reference || null,
        is_primary: true,
      });

  }
}

  setEditingStoreId(null);

  setCode('');
  setName('');
  setContactName('');
  setPhone('');
  setReference('');
  setPriority('3');

  setLatitude(null);
  setLongitude(null);

  await loadStores();

  alert('Tienda actualizada correctamente');
}
    async function createStore() {
  if (!name.trim()) {
      alert('El nombre de la tienda es obligatorio');
      return;
    }

    const { data: storeData, error: storeError } = await supabase
      .from('stores')
      .insert({
        code: code || null,
        name,
        operative_status: 'activa',
        priority: Number(priority),
      })
      .select()
      .single();

    if (storeError) {
      alert(storeError.message);
      return;
    }

    if (contactName || phone) {
      await supabase.from('store_contacts').insert({
        store_id: storeData.id,
        name: contactName || 'Principal',
        phone: phone || null,
        is_primary: true,
      });
    }

    if (latitude && longitude) {
      await supabase.from('store_locations').insert({
        store_id: storeData.id,
        latitude,
        longitude,
        reference: reference || null,
        is_primary: true,
      });
    }

    setCode('');
    setName('');
    setContactName('');
    setPhone('');
    setReference('');
    setPriority('3');

    setLatitude(null);
    setLongitude(null);

    await loadStores();

    alert('Tienda guardada correctamente');
  }

  useEffect(() => {
    loadStores();
  }, []);

  return (
    <div className="page">
      <p className="section-kicker">CATÁLOGO</p>

      <h2 style={{ marginBottom: '10px' }}>
        🏪 Tiendas
      </h2>

      <p
        style={{
          color: '#666',
          marginBottom: '30px',
        }}
      >
        Administra clientes, ubicaciones y prioridades de visita.
      </p>

      <div
        style={{
          background: '#fff',
          padding: '30px',
          borderRadius: '18px',
          boxShadow: '0 2px 12px rgba(0,0,0,0.05)',
          marginBottom: '30px',
        }}
      >
        <h3 style={{ marginBottom: '24px' }}>
          Nueva tienda
        </h3>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(250px,1fr))',
            gap: '14px',
          }}
        >
          <input
            placeholder="Código"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Nombre de tienda"
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Nombre contacto"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Teléfono"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            style={inputStyle}
          />

          <input
            placeholder="Referencia"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            style={inputStyle}
          />

          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            style={inputStyle}
          >
            <option value="1">⭐ Prioridad 1</option>
            <option value="2">⭐⭐ Prioridad 2</option>
            <option value="3">⭐⭐⭐ Prioridad 3</option>
            <option value="4">⭐⭐⭐⭐ Prioridad 4</option>
            <option value="5">⭐⭐⭐⭐⭐ Prioridad 5</option>
          </select>
        </div>

        <button
          onClick={captureLocation}
          style={{
            marginTop: '20px',
            marginRight: '12px',
            background: '#2563eb',
            color: '#fff',
            border: 'none',
            padding: '14px 24px',
            borderRadius: '10px',
            cursor: 'pointer',
            fontWeight: 700,
          }}
        >
          📍 Capturar ubicación
        </button>

        <button
  onClick={
    editingStoreId
      ? updateStore
      : createStore
  }
          style={{
            marginTop: '20px',
            background: '#4fd1a1',
            color: '#fff',
            border: 'none',
            padding: '14px 24px',
            borderRadius: '10px',
            cursor: 'pointer',
            fontWeight: 700,
          }}
        >
          {editingStoreId
  ? 'Actualizar tienda'
  : 'Guardar tienda'}
        </button>

        {latitude && longitude && (
          <div
            style={{
              marginTop: '15px',
              color: '#166534',
              fontWeight: 600,
            }}
          >
            📍 Ubicación capturada
            <br />
            {latitude.toFixed(6)}, {longitude.toFixed(6)}
          </div>
        )}
      </div>

      {loading && <p>Cargando tiendas...</p>}

      {!loading && (
        <div
          style={{
            background: '#fff',
            borderRadius: '18px',
            overflow: 'hidden',
            boxShadow: '0 2px 12px rgba(0,0,0,0.05)',
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
            }}
          >
           <thead>
              <tr style={{ background: '#f7f8fa' }}>
                <th style={{ padding: '16px', textAlign: 'left' }}>Código</th>
                <th style={{ padding: '16px', textAlign: 'left' }}>Tienda</th>
                <th style={{ padding: '16px', textAlign: 'left' }}>Prioridad</th>
                <th style={{ padding: '16px', textAlign: 'left' }}>Estado</th>
                <th>Ubicación</th>
                <th>Acciones</th>
              </tr>
            </thead>

            <tbody> 
              {stores.map((store) => (
                <tr
                  key={store.id}
                  style={{
                    borderTop: '1px solid #eee',
                  }}
                >
                  <td style={{ padding: '16px' }}>
                    {store.code || '-'}
                  </td>

                  <td
                    style={{
                      padding: '16px',
                      fontWeight: 600,
                    }}
                  >
                    {store.name}
                  </td>

                  <td style={{ padding: '16px' }}>
                    {'⭐'.repeat(store.priority)}
                  </td>

                  <td style={{ padding: '16px' }}>
                    <span
                      style={{
                        background: '#dcfce7',
                        color: '#166534',
                        padding: '6px 12px',
                        borderRadius: '999px',
                        fontSize: '12px',
                        fontWeight: 700,
                      }}
                    >
                      Activa
                    </span>
                  </td>
                  <td style={{ padding: '16px' }}>
  {store.store_locations &&
  store.store_locations.length > 0 &&
  store.store_locations[0].latitude !== null &&
  store.store_locations[0].longitude !== null ? (
    <button
      onClick={() => {
        const lat = store.store_locations![0].latitude;
        const lng = store.store_locations![0].longitude;

        window.open(
          `https://www.google.com/maps?q=${lat},${lng}`,
          '_blank'
        );
      }}
      style={{
        background: '#2563eb',
        color: '#fff',
        border: 'none',
        borderRadius: '8px',
        padding: '8px 12px',
        cursor: 'pointer',
        fontWeight: 600,
      }}
    >
      🗺️ Ir
    </button>
  ) : (
    <span
      style={{
        color: '#999',
        fontSize: '12px',
      }}
    >
      Sin GPS
    </span>
  )}
</td>

<td style={{ padding: '16px' }}>
  <button
    onClick={() => {
      setEditingStoreId(store.id);

      setCode(store.code || '');
      setName(store.name);
      setPriority(String(store.priority));

      window.scrollTo({
        top: 0,
        behavior: 'smooth',
      });
    }}
    style={{
      background: '#f59e0b',
      color: '#fff',
      border: 'none',
      borderRadius: '8px',
      padding: '8px 12px',
      cursor: 'pointer',
      fontWeight: 600,
    }}
  >
    ✏️ Editar
  </button>
  <button
  onClick={() => {
    navigate(`/visit/${store.id}`);
  }}
  style={{
    background: '#10b981',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    padding: '8px 12px',
    cursor: 'pointer',
    fontWeight: 600,
    marginLeft: '8px',
  }}
>
  🚚 Visitar
</button>
</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}