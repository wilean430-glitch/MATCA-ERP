import { createLocalId, nowIso } from '@/lib/offline/offlineTypes';
import type { Recipe, RecipeInput, RecipeStatus } from '@/features/recipes/recipeTypes';

const STORAGE_KEY = 'matca-recipes';

export function listRecipes() {
  return readRecipes().sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function getRecipeById(id: string) {
  return readRecipes().find((recipe) => recipe.id === id) ?? null;
}

export function getActiveRecipeByProductId(productId: string) {
  const activeRecipes = readRecipes()
    .filter((recipe) => recipe.productId === productId && recipe.status === 'active')
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  return activeRecipes[0] ?? null;
}

export function createRecipe(input: RecipeInput) {
  const now = nowIso();
  const recipe: Recipe = {
    id: createLocalId('recipe'),
    productId: input.productId,
    productName: input.productName,
    productSku: input.productSku,
    status: input.status ?? 'active',
    ingredients: input.ingredients.map((ingredient) => ({
      id: createLocalId('recipe_ingredient'),
      rawMaterialId: ingredient.rawMaterialId,
      rawMaterialName: ingredient.rawMaterialName,
      rawMaterialSku: ingredient.rawMaterialSku,
      quantity: Number(ingredient.quantity),
      unit: ingredient.unit,
      notes: ingredient.notes?.trim() ?? '',
    })),
    createdAt: now,
    updatedAt: now,
  };

  writeRecipes([recipe, ...readRecipes()]);
  return recipe;
}

export function updateRecipe(id: string, input: RecipeInput) {
  const recipes = readRecipes();
  const current = recipes.find((recipe) => recipe.id === id);
  if (!current) {
    throw new Error('No existe la receta solicitada.');
  }

  const updated: Recipe = {
    ...current,
    productId: input.productId,
    productName: input.productName,
    productSku: input.productSku,
    status: input.status ?? current.status,
    ingredients: input.ingredients.map((ingredient) => ({
      id: createLocalId('recipe_ingredient'),
      rawMaterialId: ingredient.rawMaterialId,
      rawMaterialName: ingredient.rawMaterialName,
      rawMaterialSku: ingredient.rawMaterialSku,
      quantity: Number(ingredient.quantity),
      unit: ingredient.unit,
      notes: ingredient.notes?.trim() ?? '',
    })),
    updatedAt: nowIso(),
  };

  writeRecipes(recipes.map((recipe) => (recipe.id === id ? updated : recipe)));
  return updated;
}

export function setRecipeStatus(id: string, status: RecipeStatus) {
  const recipes = readRecipes();
  const current = recipes.find((recipe) => recipe.id === id);
  if (!current) {
    throw new Error('No existe la receta solicitada.');
  }

  const updated: Recipe = {
    ...current,
    status,
    updatedAt: nowIso(),
  };

  writeRecipes(recipes.map((recipe) => (recipe.id === id ? updated : recipe)));
  return updated;
}

function readRecipes(): Recipe[] {
  if (typeof window === 'undefined') return [];

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<Partial<Recipe>>;
    if (!Array.isArray(parsed)) return [];

    return parsed.map((entry) => {
      const createdAt = String(entry.createdAt ?? nowIso());
      return {
        id: String(entry.id ?? createLocalId('recipe')),
        productId: String(entry.productId ?? ''),
        productName: String(entry.productName ?? ''),
        productSku: String(entry.productSku ?? ''),
        status: entry.status === 'inactive' ? 'inactive' : 'active',
        ingredients: Array.isArray(entry.ingredients)
          ? entry.ingredients.map((ingredient) => ({
              id: String(ingredient.id ?? createLocalId('recipe_ingredient')),
              rawMaterialId: String(ingredient.rawMaterialId ?? ''),
              rawMaterialName: String(ingredient.rawMaterialName ?? ''),
              rawMaterialSku: String(ingredient.rawMaterialSku ?? ''),
              quantity: Number(ingredient.quantity ?? 0),
              unit: String(ingredient.unit ?? ''),
              notes: String(ingredient.notes ?? ''),
            }))
          : [],
        createdAt,
        updatedAt: String(entry.updatedAt ?? createdAt),
      } satisfies Recipe;
    });
  } catch {
    return [];
  }
}

function writeRecipes(recipes: Recipe[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(recipes));
}
