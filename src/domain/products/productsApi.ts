import { supabase } from '@/lib/supabase/client';
import { Product, ProductCreate, ProductUpdate } from './types';
import { cacheProducts, getCachedProducts, savePendingProduct } from '@/lib/offline/localInventoryRepository';
import { createLocalId } from '@/lib/offline/offlineTypes';

function normalizeNullableText(value: unknown) {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeNonNegativeNumber(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed >= 0 ? parsed : null;
}

function normalizeNonNegativeInteger(value: unknown) {
  const parsed = normalizeNonNegativeNumber(value);
  if (parsed === null) return null;
  return Math.max(0, Math.trunc(parsed));
}

function normalizeProductPayload(payload: Record<string, unknown>) {
  const isRawMaterial = payload.is_raw_material === true || payload.item_type === 'MATERIA_PRIMA';
  const itemType = isRawMaterial ? 'MATERIA_PRIMA' : 'PRODUCTO_TERMINADO';
  const explicitSellable = typeof payload.is_sellable === 'boolean' ? payload.is_sellable : null;
  const isSellable = explicitSellable ?? !isRawMaterial;

  return {
    ...payload,
    sku: String(payload.sku ?? '').trim(),
    name: String(payload.name ?? '').trim(),
    item_type: itemType,
    is_raw_material: isRawMaterial,
    is_sellable: isSellable,
    is_active: payload.is_active === false ? false : true,
    flavor: normalizeNullableText(payload.flavor),
    presentation: normalizeNullableText(payload.presentation),
    internal_code: normalizeNullableText(payload.internal_code),
    barcode: normalizeNullableText(payload.barcode),
    category: normalizeNullableText(payload.category),
    brand: normalizeNullableText(payload.brand),
    unit: normalizeNullableText(payload.unit),
    photo_path: normalizeNullableText(payload.photo_path),
    description: normalizeNullableText(payload.description),
    size_grams: normalizeNonNegativeNumber(payload.size_grams),
    weight: normalizeNonNegativeNumber(payload.weight),
    cost_price: normalizeNonNegativeNumber(payload.cost_price),
    sale_price: normalizeNonNegativeNumber(payload.sale_price),
    iva_percent: normalizeNonNegativeNumber(payload.iva_percent),
    current_stock: normalizeNonNegativeInteger(payload.current_stock) ?? 0,
    minimum_stock: normalizeNonNegativeInteger(payload.minimum_stock) ?? 0,
    stock_max: normalizeNonNegativeInteger(payload.stock_max),
    is_production: payload.is_production === true,
    owner_operator_id: normalizeNullableText(payload.owner_operator_id),
  };
}

export async function getProducts(): Promise<Product[]> {
  try {
    const { data, error } = await supabase.from('products').select('*').order('name');
    if (error) throw error;
    if (data) {
      // cache for offline
      try {
        // @ts-ignore
        await cacheProducts(data);
      } catch (e) {
        // swallow cache errors
        console.warn('cacheProducts failed', e);
      }
      const cached = await getCachedProducts();
      const pending = new Map(cached.filter(row => ['pending', 'syncing', 'error', 'waiting_for_dependency'].includes(String(row.sync_status))).map(row => [String(row.id ?? row.local_id), row]));
      const visible = data.map(row => pending.get(String(row.id)) ?? row);
      // Keep newly created offline products visible while their first upload is pending.
      for (const row of pending.values()) if (!row.remote_id && !visible.some(item => String(item.id) === String(row.id))) visible.push(row);
      return visible as unknown as Product[];
    }
    return [];
  } catch (err) {
    // fallback to local cache
    try {
      // cached rows may have a different local type - cast safely
      const cached = await getCachedProducts();
      return (cached as unknown) as Product[];
    } catch (e) {
      console.error('getProducts error', err);
      return [];
    }
  }
}

export async function getProductById(id: string): Promise<Product | null> {
  try {
    const { data, error } = await supabase.from('products').select('*').eq('id', id).limit(1).single();
    if (error) throw error;
    if (data) return data as Product;
  } catch (err) {
    console.warn('getProductById supabase error, falling back to cache', err);
    // fallback to cache
    try {
      const cached = await getCachedProducts();
      const found = cached.find((p) => String(p.id) === String(id) || String(p.local_id) === String(id) || String(p.remote_id) === String(id));
      return (found as unknown) as Product | null;
    } catch (e) {
      return null;
    }
  }
  return null;
}

export async function createProduct(payload: ProductCreate) {
  const now = new Date().toISOString();
  const localId = String((payload as Record<string, unknown>).id ?? createLocalId('product'));
  const final = normalizeProductPayload({
    ...payload,
    id: localId,
    created_at: (payload as any).created_at ?? now,
    updated_at: now,
  } as Record<string, unknown>);

  if (!navigator.onLine && Number(final.current_stock)>0) throw new Error('Conectate para registrar las existencias iniciales en bodega. El formulario se conserva.');
  const result = navigator.onLine ? await supabase.rpc('save_product_with_inventory', { p_product: final, p_expected_version: null }) : null;
  const data = result?.data ? [result.data] : null;
  const error = result?.error ?? (!navigator.onLine ? {code:'OFFLINE',message:'Sin conexion'} : null);
  if (error && error.code !== 'OFFLINE') throw new Error(error.code==='23505' ? 'Ya existe un producto con ese SKU. Buscalo y editalo; no se creo otra copia.' : error.message);
  if (error) {
    // enqueue offline operation and return a local simulated result instead of throwing
    const simulated = { ...(final as Record<string, unknown>), id: localId, remote_id: null };
    await savePendingProduct(simulated, 'upsert', simulated);
    return [(simulated as unknown) as Product];
  }

  // cache
  if (data) {
    try {
      // @ts-ignore
      await cacheProducts(data as Record<string, unknown>[]);
    } catch (e) {
      console.warn('cacheProducts failed', e);
    }
  }

  return data as Product[];
}

export async function updateProduct(id: string, payload: ProductUpdate, expectedVersion?: string | null) {
  const provided = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
  const normalized = normalizeProductPayload({ ...provided, updated_at: new Date().toISOString() });
  const fields = new Set([...Object.keys(provided), 'updated_at']);
  if ('item_type' in provided || 'is_raw_material' in provided) {
    fields.add('item_type');
    fields.add('is_raw_material');
    fields.add('is_sellable');
  }
  const normalizedPayload = Object.fromEntries(Object.entries(normalized).filter(([field]) => fields.has(field)));
  if ('current_stock' in normalizedPayload) {
    if (!navigator.onLine) throw new Error('Conectate para actualizar el conteo fisico de bodega. No se cambio solo el catalogo.');
    const existing = await getProductById(id);
    if (!existing) throw new Error('No se encontro el producto para confirmar sus existencias.');
    const {data,error}=await supabase.rpc('save_product_with_inventory',{p_product:{...normalizedPayload,id},p_expected_version:expectedVersion ?? (existing as Product & {updated_at?:string}).updated_at});
    if(error) throw new Error(error.code==='PT409' ? 'El producto cambio desde que abriste el formulario. Actualiza y vuelve a guardar.' : error.message);
    if(!data?.id) throw new Error('El servidor no confirmo el producto y su inventario. Revisa antes de reintentar.');
    await cacheProducts([data]);return [data as Product];
  }
  for (const field of ['name', 'sku']) {
    if (field in normalizedPayload && !String(normalizedPayload[field]).trim()) {
      throw new Error('El nombre y SKU del producto no pueden quedar vacios.');
    }
  }
  const pending = (await getCachedProducts()).find(row => String(row.id ?? row.local_id) === id && ['pending', 'syncing', 'error', 'waiting_for_dependency'].includes(String(row.sync_status)));
  if (pending) {
    const simulated = { ...pending, ...normalizedPayload, id };
    await savePendingProduct(simulated, 'update', { ...normalizedPayload, id });
    return [simulated as unknown as Product];
  }
  const { data, error } = await supabase.from('products').update(normalizedPayload).eq('id', id).select();
  if (error) {
    const existing = await getProductById(id);
    if (!existing) throw error;
    const localId = String((payload as any).id ?? id ?? createLocalId('product'));
    const simulated = { ...existing, ...normalizedPayload, id: localId };
    await savePendingProduct(simulated, 'update', { ...normalizedPayload, id: localId });
    return [(simulated as unknown) as Product];
  }

  if (!data?.length) throw new Error('No se encontro el producto o no tienes permiso para modificarlo.');

  if (data) {
    try {
      // @ts-ignore
      await cacheProducts(data as Record<string, unknown>[]);
    } catch (e) {
      console.warn('cacheProducts failed', e);
    }
  }

  return data as Product[];
}

export async function toggleProductActive(id: string, active: boolean) {
  return updateProduct(id, { is_active: active });
}

export async function searchProducts(q: string) {
  if (!q) return getProducts();
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .or(
      `name.ilike.%${q}%,sku.ilike.%${q}%,barcode.ilike.%${q}%,internal_code.ilike.%${q}%,category.ilike.%${q}%,brand.ilike.%${q}%`,
    )
    .order('name');
  if (error) {
    console.warn('searchProducts supabase error', error);
    return [] as Product[];
  }
  return data as Product[];
}
