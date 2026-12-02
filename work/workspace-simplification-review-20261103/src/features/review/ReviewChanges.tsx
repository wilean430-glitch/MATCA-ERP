import { Link } from 'react-router-dom';
import './review-changes.css';

export const localReviewEnabled = import.meta.env.DEV || import.meta.env.VITE_LOCAL_REVIEW === 'true';
export const reviewSections = [
  { id: 'journeys', path: '/revision/jornadas', title: 'Cierre y nuevas jornadas', description: 'Vista interactiva del cierre diario, inicio accidental y autorización de una jornada adicional. Solo ejemplos, sin operaciones reales.' },
  { id: 'recoveries', path: '/reprogramaciones', title: 'Reprogramaciones', description: 'Tiendas y prospectos pendientes, propuestas de regreso y autorización por administración o supervisión. Sin alterar su calendario habitual.' },
  { id: 'sales', path: '/reportes?view=ventas&section=historial', title: 'Ventas y reportes', description: 'Un solo historial para consultar ventas, gráficas y resultados. El acceso anterior de Ventas abre este mismo apartado.' },
  { id: 'team', path: '/equipo', title: 'Equipo', description: 'La ficha de cada persona reúne sus datos y, según el perfil y tus permisos, área, pagos o comisiones.' },
  { id: 'commissions', path: '/prospectistas', title: 'Comisiones y apoyos', description: 'Vista enfocada en reglas, comisiones, pagos e historial. La actividad comercial se consulta por separado.' },
] as const;
export function ReviewDot() { return localReviewEnabled ? <span className="review-dot" role="img" aria-label="Apartado modificado, por revisar" title="Apartado modificado, por revisar" /> : null; }
export function ReviewNotice({ section }: { section: typeof reviewSections[number]['id'] }) {
  const item = reviewSections.find(s => s.id === section)!;
  return localReviewEnabled ? <aside className="review-notice"><span className="review-state"><ReviewDot /> Por revisar</span><p>{item.description}</p><Link to="/revision">Ver todos los cambios</Link></aside> : null;
}
export function ReviewChangesPage() {
  return <div className="review-hub"><p className="section-kicker">REVISIÓN LOCAL</p><h1>Cambios por revisar</h1><p>Los puntos ámbar identifican los apartados modificados. Esta revisión no se ha publicado en Vercel.</p><div className="review-cards">{reviewSections.map(item => <Link key={item.id} to={item.path}><span className="review-state"><ReviewDot /> Por revisar</span><h2>{item.title}</h2><p>{item.description}</p><strong>Abrir apartado →</strong></Link>)}</div><p className="review-scope">Reprogramaciones para todos los prospectistas y agrupación de Ventas, Equipo y Comisiones. Las ventas, cobros, inventarios y liquidaciones existentes se conservan.</p></div>;
}
