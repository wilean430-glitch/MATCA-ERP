import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import RecipeForm from '@/features/recipes/RecipeForm';
import type { RecipeCatalogOptions } from '@/features/recipes/recipeTypes';
import {
  buildDraftFromRecipe,
  getRecipeCatalogOptions,
  getRecipeDetail,
  saveExistingRecipe,
  validateRecipeDraft,
  createIngredientDraft,
  type RecipeDraft,
  type RecipeIngredientDraft,
} from '@/features/recipes/recipesService';

export default function RecipeEditPage() {
  const navigate = useNavigate();
  const params = useParams();
  const recipeId = params.id ?? '';

  const [draft, setDraft] = useState<RecipeDraft | null>(null);
  const [options, setOptions] = useState<RecipeCatalogOptions>({ finishedProducts: [], rawMaterials: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const recipe = getRecipeDetail(recipeId);
    if (!recipe) {
      setLoading(false);
      return;
    }

    getRecipeCatalogOptions()
      .then((catalog) => {
        if (cancelled) return;
        setOptions(catalog);
        setDraft(buildDraftFromRecipe(recipe));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [recipeId]);

  const onIngredientChange = (ingredientId: string, patch: Partial<RecipeIngredientDraft>) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        ingredients: current.ingredients.map((ingredient) =>
          ingredient.id === ingredientId ? { ...ingredient, ...patch } : ingredient,
        ),
      };
    });
  };

  if (loading) {
    return (
      <section className="products-page">
        <article className="empty-state-card">
          <h2>Cargando receta…</h2>
          <p>Estamos preparando la información para editar.</p>
        </article>
      </section>
    );
  }

  if (!draft || !recipeId) {
    return (
      <section className="products-page">
        <article className="empty-state-card">
          <h2>Receta no encontrada</h2>
          <p>No se puede editar una receta inexistente.</p>
          <button type="button" className="button-secondary" onClick={() => navigate('/recetas')}>
            Volver a recetas
          </button>
        </article>
      </section>
    );
  }

  return (
    <section className="products-page">
      <header className="products-header">
        <div>
          <h1>Editar Receta</h1>
          <p>Actualiza ingredientes, cantidades o estado de la receta.</p>
        </div>
      </header>

      <RecipeForm
        draft={draft}
        options={options}
        onProductChange={(productId) => {
          setError(null);
          setDraft((current) => (current ? { ...current, productId } : current));
        }}
        onStatusChange={(status) => {
          setError(null);
          setDraft((current) => (current ? { ...current, status } : current));
        }}
        onIngredientChange={(ingredientId, patch) => {
          setError(null);
          onIngredientChange(ingredientId, patch);
        }}
        onAddIngredient={() => {
          setError(null);
          setDraft((current) =>
            current ? { ...current, ingredients: [...current.ingredients, createIngredientDraft()] } : current,
          );
        }}
        onRemoveIngredient={(ingredientId) => {
          setError(null);
          setDraft((current) =>
            current
              ? {
                  ...current,
                  ingredients: current.ingredients.filter((ingredient) => ingredient.id !== ingredientId),
                }
              : current,
          );
        }}
        onSubmit={() => {
          const validationError = validateRecipeDraft(draft);
          if (validationError) {
            setError(validationError);
            return;
          }

          try {
            setSaving(true);
            const saved = saveExistingRecipe(recipeId, draft, options);
            navigate(`/recetas/${saved.id}`);
          } catch (submissionError) {
            const message = submissionError instanceof Error ? submissionError.message : 'No se pudo guardar la receta.';
            setError(message);
          } finally {
            setSaving(false);
          }
        }}
        onCancel={() => navigate(`/recetas/${recipeId}`)}
        saving={saving}
        submitLabel="Guardar cambios"
        error={error}
      />
    </section>
  );
}
