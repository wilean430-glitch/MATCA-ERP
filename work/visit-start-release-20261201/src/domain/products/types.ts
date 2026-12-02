import { z } from 'zod';

const requiredTrimmedString = (message: string) =>
  z.preprocess(
    (value) => (value === null || value === undefined ? '' : String(value).trim()),
    z.string().min(1, message),
  );

const optionalNullableTrimmedString = z.preprocess((value) => {
  if (value === null || value === undefined) return null;
  const parsed = String(value).trim();
  return parsed.length > 0 ? parsed : null;
}, z.string().nullable().optional());

// Full/create forms historically normalize missing text to null. Partial edits
// must retain omitted fields instead of clearing them during validation.
function retainOptionalTextDefaults<T extends Record<string, unknown>>(value: T): T {
  const normalized: Record<string, unknown> = { ...value };
  for (const field of ['flavor', 'presentation', 'internal_code', 'barcode', 'category', 'brand', 'unit', 'photo_path', 'description']) {
    if (normalized[field] === undefined) normalized[field] = null;
  }
  return normalized as T;
}

const optionalNonNegativeNumber = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number' && Number.isNaN(value)) return undefined;
  return Number(value);
}, z.number().nonnegative().optional());

const optionalNonNegativeInteger = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number' && Number.isNaN(value)) return undefined;
  return Number(value);
}, z.number().int().nonnegative().optional());

const ProductBaseSchema = z.object({
  id: z.string().optional(),
  item_type: z.enum(['PRODUCTO_TERMINADO', 'MATERIA_PRIMA']).optional(),
  sku: requiredTrimmedString('SKU es obligatorio'),
  name: requiredTrimmedString('Nombre es obligatorio'),
  flavor: optionalNullableTrimmedString,
  presentation: optionalNullableTrimmedString,
  size_grams: optionalNonNegativeNumber.nullable().optional(),
  minimum_stock: optionalNonNegativeInteger,
  is_active: z.boolean().optional(),
  is_sellable: z.boolean().optional(),
  internal_code: optionalNullableTrimmedString,
  barcode: optionalNullableTrimmedString,
  category: optionalNullableTrimmedString,
  brand: optionalNullableTrimmedString,
  unit: optionalNullableTrimmedString,
  weight: optionalNonNegativeNumber.nullable().optional(),
  cost_price: optionalNonNegativeNumber.nullable().optional(),
  sale_price: optionalNonNegativeNumber.nullable().optional(),
  iva_percent: optionalNonNegativeNumber.nullable().optional(),
  photo_path: optionalNullableTrimmedString,
  description: optionalNullableTrimmedString,
  stock_max: optionalNonNegativeInteger,
  current_stock: optionalNonNegativeInteger,
  is_production: z.boolean().optional(),
  is_raw_material: z.boolean().optional(),
  owner_operator_id: z.guid().nullable().optional(),
});

export const ProductSchema = ProductBaseSchema.superRefine((value, ctx) => {
  if (
    value.stock_max !== undefined &&
    value.minimum_stock !== undefined &&
    value.stock_max < value.minimum_stock
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['stock_max'],
      message: 'Stock máximo debe ser mayor o igual al stock mínimo.',
    });
  }
}).transform(retainOptionalTextDefaults);

export type Product = z.infer<typeof ProductSchema>;

export const ProductCreateSchema = ProductBaseSchema.omit({ id: true }).superRefine((value, ctx) => {
  if (
    value.stock_max !== undefined &&
    value.minimum_stock !== undefined &&
    value.stock_max < value.minimum_stock
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['stock_max'],
      message: 'Stock máximo debe ser mayor o igual al stock mínimo.',
    });
  }
}).transform(retainOptionalTextDefaults);
export type ProductCreate = z.infer<typeof ProductCreateSchema>;
export type ProductCreateInput = z.input<typeof ProductCreateSchema>;

export const ProductUpdateSchema = ProductBaseSchema.partial().superRefine((value, ctx) => {
  if (
    value.stock_max !== undefined &&
    value.minimum_stock !== undefined &&
    value.stock_max < value.minimum_stock
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['stock_max'],
      message: 'Stock máximo debe ser mayor o igual al stock mínimo.',
    });
  }
});
export type ProductUpdate = z.infer<typeof ProductUpdateSchema>;
