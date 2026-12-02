import { getProducts } from '@/domain/products/productsApi';
import type { Recipe, RecipeCatalogOptions, RecipeInput, RecipeProductOption, RecipeStatus } from '@/features/recipes/recipeTypes';
import { isProductInType } from '@/features/products/productTypes';
import { createRecipe, getRecipeById, listRecipes, setRecipeStatus, updateRecipe } from '@/features/recipes/recipesRepository';
import { createLocalId } from '@/lib/offline/offlineTypes';

export type RecipeIngredientDraft = {
  id: string;
  rawMaterialId: string;
  quantity: string;
  unit: string;
  notes: string;
};

export type RecipeDraft = {
  productId: string;
  status: RecipeStatus;
  ingredients: RecipeIngredientDraft[];
};

export async function getRecipeCatalogOptions(): Promise<RecipeCatalogOptions> {
  const products = await getProducts();
  const activeProducts = products.filter((product) => product.is_active !== false);

  return {
    finishedProducts: activeProducts
      .filter((product) => isProductInType(product, 'PRODUCTO_TERMINADO'))
      .map(toOption)
      .sort(sortByName),
    rawMaterials: activeProducts
      .filter((product) => isProductInType(product, 'MATERIA_PRIMA'))
      .map(toOption)
      .sort(sortByName),
  };
}

export function getRecipes() {
  return listRecipes();
}

export function getRecipeDetail(id: string) {
  return getRecipeById(id);
}

export function createDraft(): RecipeDraft {
  return {
    productId: '',
    status: 'active',
    ingredients: [createIngredientDraft()],
  };
}

export function createIngredientDraft(): RecipeIngredientDraft {
  return {
    id: createLocalId('recipe_ingredient_draft'),
    rawMaterialId: '',
    quantity: '1',
    unit: '',
    notes: '',
  };
}

export function buildDraftFromRecipe(recipe: Recipe): RecipeDraft {
  return {
    productId: recipe.productId,
    status: recipe.status,
    ingredients: recipe.ingredients.map((ingredient) => ({
      id: ingredient.id,
      rawMaterialId: ingredient.rawMaterialId,
      quantity: String(ingredient.quantity),
      unit: ingredient.unit,
      notes: ingredient.notes,
    })),
  };
}

export function validateRecipeDraft(draft: RecipeDraft): string | null {
  if (!draft.productId) {
    return 'Selecciona un producto terminado.';
  }

  if (draft.ingredients.length === 0) {
    return 'Agrega al menos un ingrediente.';
  }

  const selected = new Set<string>();
  for (const ingredient of draft.ingredients) {
    if (!ingredient.rawMaterialId) {
      return 'Selecciona una materia prima para cada ingrediente.';
    }

    const quantity = Number(ingredient.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return 'Las cantidades deben ser mayores que cero.';
    }

    if (selected.has(ingredient.rawMaterialId)) {
      return 'No puedes repetir la misma materia prima en una receta.';
    }

    selected.add(ingredient.rawMaterialId);
  }

  return null;
}

export function saveNewRecipe(draft: RecipeDraft, options: RecipeCatalogOptions) {
  const input = toRecipeInput(draft, options);
  return createRecipe(input);
}

export function saveExistingRecipe(recipeId: string, draft: RecipeDraft, options: RecipeCatalogOptions) {
  const input = toRecipeInput(draft, options);
  return updateRecipe(recipeId, input);
}

export function updateRecipeLifecycleStatus(recipeId: string, status: RecipeStatus) {
  return setRecipeStatus(recipeId, status);
}

function toRecipeInput(draft: RecipeDraft, options: RecipeCatalogOptions): RecipeInput {
  const product = options.finishedProducts.find((entry) => entry.id === draft.productId);
  if (!product) {
    throw new Error('El producto terminado seleccionado no es válido.');
  }

  return {
    productId: product.id,
    productName: product.name,
    productSku: product.sku,
    status: draft.status,
    ingredients: draft.ingredients.map((ingredient) => {
      const raw = options.rawMaterials.find((entry) => entry.id === ingredient.rawMaterialId);
      if (!raw) {
        throw new Error('Una de las materias primas no es válida.');
      }

      return {
        rawMaterialId: raw.id,
        rawMaterialName: raw.name,
        rawMaterialSku: raw.sku,
        quantity: Number(ingredient.quantity),
        unit: ingredient.unit.trim() || raw.unit || '-',
        notes: ingredient.notes.trim(),
      };
    }),
  };
}

function toOption(product: any): RecipeProductOption {
  return {
    id: String(product.id),
    name: String(product.name),
    sku: String(product.sku ?? '-'),
    unit: String(product.unit ?? ''),
  };
}

function sortByName(left: RecipeProductOption, right: RecipeProductOption) {
  return left.name.localeCompare(right.name);
}
