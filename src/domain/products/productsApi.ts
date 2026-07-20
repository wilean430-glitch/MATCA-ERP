import { supabase } from '@/lib/supabase/client';
import { Product, ProductCreate, ProductUpdate } from './types';
import { cacheProducts, getCachedProducts } from '@/lib/offline/localInventoryRepository';
import { enqueueOfflineOperation } from '@/lib/offline/sync-engine';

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
      return data as Product[];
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
  const final = {
    ...payload,
    is_active: payload.is_active ?? true,
    created_at: (payload as any).created_at ?? now,
  } as Record<string, unknown>;

  const { data, error } = await supabase.from('products').insert(final).select();
  if (error) {
    // enqueue offline operation and return a local simulated result instead of throwing
    const localId = String((payload as any).id ?? 'local_' + Date.now());
    const simulated = { ...(final as Record<string, unknown>), id: localId, remote_id: null };
    await enqueueOfflineOperation({
      localId,
      entityName: 'product',
      tableName: 'products',
      operation: 'upsert',
      payload: simulated,
    });
    try {
      // cache simulated product locally
      // @ts-ignore
      await cacheProducts([simulated]);
    } catch (e) {
      console.warn('cacheProducts failed', e);
    }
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

export async function updateProduct(id: string, payload: ProductUpdate) {
  const { data, error } = await supabase.from('products').update(payload).eq('id', id).select();
  if (error) {
    // enqueue offline operation and return simulated local result
    const localId = String((payload as any).id ?? id ?? 'local_' + Date.now());
    const simulated = { ...(payload as Record<string, unknown>), id: localId };
    await enqueueOfflineOperation({
      localId,
      entityName: 'product',
      tableName: 'products',
      operation: 'upsert',
      payload: simulated,
    });
    try {
      // @ts-ignore
      await cacheProducts([simulated]);
    } catch (e) {
      console.warn('cacheProducts failed', e);
    }
    return [(simulated as unknown) as Product];
  }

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
