import { FileText, PackagePlus, Trash2 } from 'lucide-react';
import type { RecipeCatalogOptions, RecipeStatus } from '@/features/recipes/recipeTypes';
import type { RecipeDraft, RecipeIngredientDraft } from '@/features/recipes/recipesService';

type Props = {
  draft: RecipeDraft;
  options: RecipeCatalogOptions;
  onProductChange: (productId: string) => void;
  onStatusChange: (status: RecipeStatus) => void;
  onIngredientChange: (ingredientId: string, patch: Partial<RecipeIngredientDraft>) => void;
  onAddIngredient: () => void;
  onRemoveIngredient: (ingredientId: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  saving: boolean;
  submitLabel: string;
  error: string | null;
};

export default function RecipeForm({
  draft,
  options,
  onProductChange,
  onStatusChange,
  onIngredientChange,
  onAddIngredient,
  onRemoveIngredient,
  onSubmit,
  onCancel,
  saving,
  submitLabel,
  error,
}: Props) {
  return (
    <form
      className="product-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {error ? <div className="toast-banner error">{error}</div> : null}

      <div className="form-section">
        <div className="section-heading">
          <span>
            <PackagePlus size={16} /> Receta principal
          </span>
        </div>
        <div className="form-grid">
          <label className="input-group full-width">
            <span>Producto terminado</span>
            <select value={draft.productId} onChange={(event) => onProductChange(event.target.value)}>
              <option value="">Selecciona un producto terminado</option>
              {options.finishedProducts.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name} · {product.sku}
                </option>
              ))}
            </select>
          </label>
          <label className="input-group">
            <span>Estado</span>
            <select value={draft.status} onChange={(event) => onStatusChange(event.target.value as RecipeStatus)}>
              <option value="active">Activa</option>
              <option value="inactive">Inactiva</option>
            </select>
          </label>
        </div>
      </div>

      <div className="form-section">
        <div className="form-header compact-header">
          <div className="section-heading">
            <span>
              <FileText size={16} /> Ingredientes
            </span>
          </div>
          <button type="button" className="button-secondary" onClick={onAddIngredient}>
            Agregar ingrediente
          </button>
        </div>

        <div className="purchase-items-stack">
          {draft.ingredients.map((ingredient, index) => (
            <div key={ingredient.id} className="purchase-item-card">
              <div className="purchase-item-grid">
                <label className="input-group purchase-item-product">
                  <span>Materia prima {index + 1}</span>
                  <select
                    value={ingredient.rawMaterialId}
                    onChange={(event) => onIngredientChange(ingredient.id, { rawMaterialId: event.target.value })}
                  >
                    <option value="">Selecciona una materia prima</option>
                    {options.rawMaterials.map((rawMaterial) => (
                      <option key={rawMaterial.id} value={rawMaterial.id}>
                        {rawMaterial.name} · {rawMaterial.sku}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="input-group">
                  <span>Cantidad</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={ingredient.quantity}
                    onChange={(event) => onIngredientChange(ingredient.id, { quantity: event.target.value })}
                  />
                </label>

                <label className="input-group">
                  <span>Unidad</span>
                  <input
                    value={ingredient.unit}
                    onChange={(event) => onIngredientChange(ingredient.id, { unit: event.target.value })}
                    placeholder="gramos, litros, piezas"
                  />
                </label>

                <label className="input-group">
                  <span>Observaciones</span>
                  <input
                    value={ingredient.notes}
                    onChange={(event) => onIngredientChange(ingredient.id, { notes: event.target.value })}
                    placeholder="Opcional"
                  />
                </label>

                <div className="purchase-item-remove">
                  <button
                    type="button"
                    className="icon-button"
                    title="Eliminar ingrediente"
                    onClick={() => onRemoveIngredient(ingredient.id)}
                    disabled={draft.ingredients.length === 1}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="form-actions">
        <button type="button" className="button-secondary" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="button-primary" disabled={saving}>
          {saving ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
