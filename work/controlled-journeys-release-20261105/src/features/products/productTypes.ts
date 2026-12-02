import type { Product } from '@/domain/products/types';

export type ProductItemType = 'PRODUCTO_TERMINADO' | 'MATERIA_PRIMA';

export const PRODUCT_TYPE_TABS: Array<{ value: ProductItemType; label: string }> = [
  { value: 'PRODUCTO_TERMINADO', label: 'Productos Terminados' },
  { value: 'MATERIA_PRIMA', label: 'Materias Primas' },
];

export const RAW_MATERIAL_UNIT_OPTIONS = [
  'Kilogramos',
  'Gramos',
  'Litros',
  'Mililitros',
  'Piezas',
  'Rollos',
  'Cajas',
  'Bultos',
  'Paquetes',
] as const;

export function resolveProductType(product: Product | null | undefined): ProductItemType {
  if (!product) {
    return 'PRODUCTO_TERMINADO';
  }

  if (product.item_type === 'MATERIA_PRIMA' || product.is_raw_material) {
    return 'MATERIA_PRIMA';
  }

  return 'PRODUCTO_TERMINADO';
}

export function isProductInType(product: Product, type: ProductItemType): boolean {
  return resolveProductType(product) === type;
}

export function getTypeCopy(type: ProductItemType) {
  return type === 'MATERIA_PRIMA'
    ? {
        title: 'Materias Primas',
        singular: 'materia prima',
        plural: 'materias primas',
      }
    : {
        title: 'Productos Terminados',
        singular: 'producto',
        plural: 'productos',
      };
}

export function getTabFromQuery(value: string | null): ProductItemType {
  return value === 'raw' ? 'MATERIA_PRIMA' : 'PRODUCTO_TERMINADO';
}

export function getQueryFromTab(type: ProductItemType): string {
  return type === 'MATERIA_PRIMA' ? 'raw' : 'finished';
}
