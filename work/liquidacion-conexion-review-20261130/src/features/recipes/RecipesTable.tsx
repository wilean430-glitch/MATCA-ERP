import { Edit3, Eye } from 'lucide-react';
import type { Recipe } from '@/features/recipes/recipeTypes';

type Props = {
  recipes: Recipe[];
  onView: (recipe: Recipe) => void;
  onEdit: (recipe: Recipe) => void;
};

export default function RecipesTable({ recipes, onView, onEdit }: Props) {
  return (
    <div className="product-table-wrapper">
      <table className="product-table mobile-records-table recipes-table">
        <thead>
          <tr>
            <th>Producto terminado</th>
            <th>Cantidad de ingredientes</th>
            <th>Última actualización</th>
            <th>Estado</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {recipes.map((recipe) => (
            <tr key={recipe.id} className="product-table-row">
              <td className="record-main" data-label="Producto">
                <strong>{recipe.productName}</strong>
                <div className="table-secondary-text">SKU {recipe.productSku}</div>
              </td>
              <td data-label="Ingredientes">{recipe.ingredients.length}</td>
              <td data-label="Actualizacion">{new Date(recipe.updatedAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</td>
              <td data-label="Estado">
                <span className={`badge ${recipe.status === 'active' ? 'badge-success' : 'badge-muted'}`}>
                  {recipe.status === 'active' ? 'Activa' : 'Inactiva'}
                </span>
              </td>
              <td className="record-actions product-actions" data-label="Acciones">
                <button type="button" className="icon-button" title="Ver" onClick={() => onView(recipe)}>
                  <Eye size={16} />
                </button>
                <button type="button" className="icon-button" title="Editar" onClick={() => onEdit(recipe)}>
                  <Edit3 size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
