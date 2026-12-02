export type RecipeStatus = 'active' | 'inactive';

export type RecipeIngredient = {
  id: string;
  rawMaterialId: string;
  rawMaterialName: string;
  rawMaterialSku: string;
  quantity: number;
  unit: string;
  notes: string;
};

export type Recipe = {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  status: RecipeStatus;
  ingredients: RecipeIngredient[];
  createdAt: string;
  updatedAt: string;
};

export type RecipeIngredientInput = {
  rawMaterialId: string;
  rawMaterialName: string;
  rawMaterialSku: string;
  quantity: number;
  unit: string;
  notes?: string;
};

export type RecipeInput = {
  productId: string;
  productName: string;
  productSku: string;
  ingredients: RecipeIngredientInput[];
  status?: RecipeStatus;
};

export type RecipeProductOption = {
  id: string;
  name: string;
  sku: string;
  unit: string;
};

export type RecipeCatalogOptions = {
  finishedProducts: RecipeProductOption[];
  rawMaterials: RecipeProductOption[];
};
