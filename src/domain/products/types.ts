import { z } from 'zod';

export const ProductSchema = z.object({
  id: z.string().optional(),
  item_type: z.enum(['PRODUCTO_TERMINADO', 'MATERIA_PRIMA']).optional(),
  sku: z.string().min(1, 'SKU es obligatorio'),
  name: z.string().min(1, 'Nombre es obligatorio'),
  flavor: z.string().nullable().optional(),
  presentation: z.string().nullable().optional(),
  size_grams: z.number().nullable().optional(),
  minimum_stock: z.number().int().nonnegative().optional(),
  is_active: z.boolean().optional(),
  is_sellable: z.boolean().optional(),
  internal_code: z.string().nullable().optional(),
  barcode: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  brand: z.string().nullable().optional(),
  unit: z.string().nullable().optional(),
  weight: z.number().nullable().optional(),
  cost_price: z.number().nullable().optional(),
  sale_price: z.number().nullable().optional(),
  iva_percent: z.number().nullable().optional(),
  photo_path: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  stock_max: z.number().int().nonnegative().optional(),
  current_stock: z.number().int().nonnegative().optional(),
  is_production: z.boolean().optional(),
  is_raw_material: z.boolean().optional(),
});

export type Product = z.infer<typeof ProductSchema>;

export const ProductCreateSchema = ProductSchema.omit({ id: true });
export type ProductCreate = z.infer<typeof ProductCreateSchema>;

export const ProductUpdateSchema = ProductSchema.partial();
export type ProductUpdate = z.infer<typeof ProductUpdateSchema>;
