import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getRecipeDetail, updateRecipeLifecycleStatus } from '@/features/recipes/recipesService';

export default function RecipeDetailPage() {
  const navigate = useNavigate();
  const params = useParams();

  const recipe = useMemo(() => {
    if (!params.id) return null;
    return getRecipeDetail(params.id);
  }, [params.id]);

  if (!recipe) {
    return (
      <section className="products-page">
        <article className="empty-state-card">
          <h2>Receta no encontrada</h2>
          <p>La receta solicitada no existe o fue eliminada.</p>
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
          <h1>{recipe.productName}</h1>
          <p>
            SKU {recipe.productSku} · {recipe.ingredients.length} ingrediente(s)
          </p>
        </div>
        <div className="products-header-actions">
          <button type="button" className="button-secondary" onClick={() => navigate('/recetas')}>
            Volver
          </button>
          <button type="button" className="button-secondary" onClick={() => navigate(`/recetas/${recipe.id}/editar`)}>
            Editar
          </button>
          <button
            type="button"
            className="button-primary"
            onClick={() => {
              const nextStatus = recipe.status === 'active' ? 'inactive' : 'active';
              updateRecipeLifecycleStatus(recipe.id, nextStatus);
              navigate(0);
            }}
          >
            {recipe.status === 'active' ? 'Inactivar' : 'Activar'}
          </button>
        </div>
      </header>

      <article className="product-detail-card">
        <h2>Ingredientes (BOM)</h2>
        <div className="product-table-wrapper">
          <table className="product-table">
            <thead>
              <tr>
                <th>Materia prima</th>
                <th>SKU</th>
                <th>Cantidad</th>
                <th>Unidad</th>
                <th>Observaciones</th>
              </tr>
            </thead>
            <tbody>
              {recipe.ingredients.map((ingredient) => (
                <tr key={ingredient.id}>
                  <td>{ingredient.rawMaterialName}</td>
                  <td>{ingredient.rawMaterialSku}</td>
                  <td>{ingredient.quantity}</td>
                  <td>{ingredient.unit}</td>
                  <td>{ingredient.notes || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </section>
  );
}
