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
      <table className="product-table">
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
              <td>
                <strong>{recipe.productName}</strong>
                <div className="table-secondary-text">SKU {recipe.productSku}</div>
              </td>
              <td>{recipe.ingredients.length}</td>
              <td>{new Date(recipe.updatedAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</td>
              <td>
                <span className={`badge ${recipe.status === 'active' ? 'badge-success' : 'badge-muted'}`}>
                  {recipe.status === 'active' ? 'Activa' : 'Inactiva'}
                </span>
              </td>
              <td className="product-actions">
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
