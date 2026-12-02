-- Migration: Añade campos avanzados a la tabla `products` para Historia 4
-- NOTA: No ejecutar directamente contra Supabase sin revisar.
BEGIN;

-- Evitar duplicados: se usan IF NOT EXISTS para cada columna
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS internal_code TEXT,
  ADD COLUMN IF NOT EXISTS barcode TEXT,
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS brand TEXT,
  ADD COLUMN IF NOT EXISTS unit TEXT,
  ADD COLUMN IF NOT EXISTS weight NUMERIC,
  ADD COLUMN IF NOT EXISTS cost_price NUMERIC,
  ADD COLUMN IF NOT EXISTS sale_price NUMERIC,
  ADD COLUMN IF NOT EXISTS iva_percent NUMERIC,
  ADD COLUMN IF NOT EXISTS photo_path TEXT,
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS stock_max INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_stock INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_production BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_raw_material BOOLEAN DEFAULT FALSE;

-- Índices para búsquedas frecuentes
CREATE INDEX IF NOT EXISTS idx_products_sku ON public.products (sku);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON public.products (barcode);
CREATE INDEX IF NOT EXISTS idx_products_name_lower ON public.products ((lower(name)));

COMMIT;

-- Fin de migración
