-- MATCA ERP - Milestone 8.2
-- Consolidacion segura de catalogo maestro de productos (no destructiva).
-- Politica: una sola tabla maestra (public.products), sin crear modulo paralelo.

BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS item_type TEXT,
  ADD COLUMN IF NOT EXISTS flavor TEXT,
  ADD COLUMN IF NOT EXISTS presentation TEXT,
  ADD COLUMN IF NOT EXISTS size_grams NUMERIC,
  ADD COLUMN IF NOT EXISTS minimum_stock INTEGER,
  ADD COLUMN IF NOT EXISTS is_sellable BOOLEAN;

-- Backfill semantico para coherencia entre item_type e is_raw_material.
UPDATE public.products
SET item_type = CASE
  WHEN COALESCE(is_raw_material, FALSE) THEN 'MATERIA_PRIMA'
  ELSE 'PRODUCTO_TERMINADO'
END
WHERE item_type IS NULL OR btrim(item_type) = '';

UPDATE public.products
SET is_raw_material = (item_type = 'MATERIA_PRIMA')
WHERE is_raw_material IS DISTINCT FROM (item_type = 'MATERIA_PRIMA');

UPDATE public.products
SET is_sellable = CASE
  WHEN COALESCE(is_raw_material, FALSE) THEN FALSE
  ELSE TRUE
END
WHERE is_sellable IS NULL;

UPDATE public.products
SET minimum_stock = 0
WHERE minimum_stock IS NULL;

ALTER TABLE public.products
  ALTER COLUMN minimum_stock SET DEFAULT 0,
  ALTER COLUMN is_sellable SET DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_item_type_check'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_item_type_check
      CHECK (item_type IN ('PRODUCTO_TERMINADO', 'MATERIA_PRIMA'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_item_type ON public.products (item_type);
CREATE INDEX IF NOT EXISTS idx_products_is_sellable ON public.products (is_sellable);
CREATE INDEX IF NOT EXISTS idx_products_active_item_type ON public.products (is_active, item_type);

COMMIT;
