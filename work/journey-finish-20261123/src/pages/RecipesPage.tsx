import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import RecipesTable from '@/features/recipes/RecipesTable';
import { getRecipes } from '@/features/recipes/recipesService';

export default function RecipesPage() {
  const navigate = useNavigate();
  const recipes = useMemo(() => getRecipes(), []);

  return (
    <section className="products-page">
      <header className="products-header">
        <div>
          <h1>Recetas de Producción</h1>
          <p>Define la lista de materias primas necesarias para cada producto terminado.</p>
        </div>
        <button type="button" className="button-primary" onClick={() => navigate('/recetas/nueva')}>
          Nueva receta
        </button>
      </header>

      {recipes.length === 0 ? (
        <article className="empty-state-card">
          <h2>Aún no hay recetas creadas</h2>
          <p>Crea la primera receta para empezar a planificar la producción con base en BOM.</p>
          <button type="button" className="button-primary" onClick={() => navigate('/recetas/nueva')}>
            Crear receta
          </button>
        </article>
      ) : (
        <RecipesTable
          recipes={recipes}
          onView={(recipe) => navigate(`/recetas/${recipe.id}`)}
          onEdit={(recipe) => navigate(`/recetas/${recipe.id}/editar`)}
        />
      )}
    </section>
  );
}
