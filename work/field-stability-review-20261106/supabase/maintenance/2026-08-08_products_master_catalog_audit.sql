-- MATCA ERP - Milestone 8.2
-- Auditoria read-only de columnas y fuentes de precio para productos.
-- No modifica datos.

-- 1) Columnas reales de public.products
SELECT
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'products'
ORDER BY ordinal_position;

-- 2) Restricciones y checks sobre products
SELECT
  tc.constraint_name,
  tc.constraint_type,
  cc.check_clause
FROM information_schema.table_constraints tc
LEFT JOIN information_schema.check_constraints cc
  ON cc.constraint_name = tc.constraint_name
WHERE tc.table_schema = 'public'
  AND tc.table_name = 'products'
ORDER BY tc.constraint_type, tc.constraint_name;

-- 3) Indices actuales de products
SELECT
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'products'
ORDER BY indexname;

-- 4) Tablas candidatas para historico de precios
SELECT
  table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('product_prices', 'product_price_history', 'prices')
ORDER BY table_name;

-- 5) Si existe product_prices, mostrar columnas
SELECT
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'product_prices'
ORDER BY ordinal_position;

-- 6) Muestra de calidad semantica en products
SELECT
  COUNT(*) AS total_products,
  COUNT(*) FILTER (WHERE is_raw_material = true) AS raw_material_count,
  COUNT(*) FILTER (WHERE is_sellable = true) AS sellable_count,
  COUNT(*) FILTER (WHERE item_type = 'MATERIA_PRIMA') AS item_type_raw_count,
  COUNT(*) FILTER (WHERE item_type = 'PRODUCTO_TERMINADO') AS item_type_finished_count,
  COUNT(*) FILTER (WHERE item_type IS NULL OR item_type = '') AS item_type_missing,
  COUNT(*) FILTER (WHERE sale_price IS NULL) AS sale_price_missing
FROM public.products;
