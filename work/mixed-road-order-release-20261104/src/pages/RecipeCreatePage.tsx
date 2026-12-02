import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import RecipeForm from '@/features/recipes/RecipeForm';
import type { RecipeCatalogOptions } from '@/features/recipes/recipeTypes';
import {
  createDraft,
  createIngredientDraft,
  getRecipeCatalogOptions,
  saveNewRecipe,
  validateRecipeDraft,
  type RecipeDraft,
  type RecipeIngredientDraft,
} from '@/features/recipes/recipesService';

export default function RecipeCreatePage() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<RecipeDraft>(() => createDraft());
  const [options, setOptions] = useState<RecipeCatalogOptions>({ finishedProducts: [], rawMaterials: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getRecipeCatalogOptions()
      .then((data) => {
        if (cancelled) return;
        setOptions(data);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const onIngredientChange = (ingredientId: string, patch: Partial<RecipeIngredientDraft>) => {
    setDraft((current) => ({
      ...current,
      ingredients: current.ingredients.map((ingredient) =>
        ingredient.id === ingredientId ? { ...ingredient, ...patch } : ingredient,
      ),
    }));
  };

  const onAddIngredient = () => {
    setDraft((current) => ({ ...current, ingredients: [...current.ingredients, createIngredientDraft()] }));
  };

  const onRemoveIngredient = (ingredientId: string) => {
    setDraft((current) => ({
      ...current,
      ingredients: current.ingredients.filter((ingredient) => ingredient.id !== ingredientId),
    }));
  };

  const onSubmit = () => {
    const validationError = validateRecipeDraft(draft);
    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      setSaving(true);
      const created = saveNewRecipe(draft, options);
      navigate(`/recetas/${created.id}`);
    } catch (submissionError) {
      const message = submissionError instanceof Error ? submissionError.message : 'No se pudo crear la receta.';
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="products-page">
        <article className="empty-state-card">
          <h2>Cargando catálogos…</h2>
          <p>Estamos preparando las opciones de producto terminado y materias primas.</p>
        </article>
      </section>
    );
  }

  return (
    <section className="products-page">
      <header className="products-header">
        <div>
          <h1>Nueva Receta</h1>
          <p>Relaciona un producto terminado con sus materias primas base.</p>
        </div>
      </header>

      <RecipeForm
        draft={draft}
        options={options}
        onProductChange={(productId) => {
          setError(null);
          setDraft((current) => ({ ...current, productId }));
        }}
        onStatusChange={(status) => {
          setError(null);
          setDraft((current) => ({ ...current, status }));
        }}
        onIngredientChange={(ingredientId, patch) => {
          setError(null);
          onIngredientChange(ingredientId, patch);
        }}
        onAddIngredient={() => {
          setError(null);
          onAddIngredient();
        }}
        onRemoveIngredient={(ingredientId) => {
          setError(null);
          onRemoveIngredient(ingredientId);
        }}
        onSubmit={onSubmit}
        onCancel={() => navigate('/recetas')}
        saving={saving}
        submitLabel="Crear receta"
        error={error}
      />
    </section>
  );
}
