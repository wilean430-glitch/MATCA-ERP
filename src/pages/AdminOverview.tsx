import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Map as MapIcon, Route, Truck, ClipboardCheck } from 'lucide-react';
import './admin-home.css';
type Counts = {salesToday:number;pendingLoads:number;pendingLiquidations:number;syncIssues:number;inventoryRisks:number};
const adminFlow = [
 { title: 'Monitoreo', text: 'Rutas, equipo y avance del día.', to: '/monitoreo', icon: MapIcon },
 { title: 'Rutas', text: 'Organiza el recorrido y sus responsables.', to: '/rutas', icon: Route },
 { title: 'Cargas', text: 'Prepara y revisa las entregas de producto.', to: '/carga', icon: Truck },
 { title: 'Liquidaciones', text: 'Revisa y cierra las jornadas.', to: '/liquidaciones', icon: ClipboardCheck },
];
export function AdminOverview({signals,signalsReady,signalsError=false}:{signals:Counts;signalsReady:boolean;signalsError?:boolean}) {
 return (<div className="admin-overview">
        {signalsReady && signalsError && <p role="status">Se muestra el resumen guardado en este dispositivo. No se pudo actualizar desde el servidor.</p>}
        <div className="admin-overview-metrics" aria-label="Resumen operativo">
          {[["Ventas registradas hoy", signals.salesToday, '/reportes?view=ventas'], ["Cargas pendientes", signals.pendingLoads, '/carga'], ["Liquidaciones pendientes", signals.pendingLiquidations, '/liquidaciones'], ["Errores de sincronización", signals.syncIssues, '/sync']].map(([label, count, path]) => <Link to={String(path)} key={String(path)}><span>{label}</span><strong>{signalsReady ? count : '—'}</strong><small>Ver detalle →</small></Link>)}
        </div>
        <section className="admin-overview-panel"><div className="admin-overview-title"><div><p className="section-kicker">SEGUIMIENTO</p><h3>Por atender</h3></div><span>Según los datos de este dispositivo</span></div>
          {!signalsReady ? <p role="status">{signalsError ? 'No se pudo actualizar el resumen. Puedes abrir cada apartado desde el menú.' : 'Consultando el resumen…'}</p> : <div className="admin-overview-alerts">{[
            {count: signals.pendingLiquidations, title: 'Liquidaciones pendientes', text: 'Revisa las jornadas que requieren cierre.', path: '/liquidaciones'},
            {count: signals.pendingLoads, title: 'Cargas por recibir', text: 'Consulta las entregas pendientes de confirmar.', path: '/carga'},
            {count: signals.syncIssues, title: 'Sincronización por revisar', text: 'Hay registros con error en este dispositivo.', path: '/sync'},
            {count: signals.inventoryRisks, title: 'Existencias por revisar', text: 'Hay registros sin stock o con saldo negativo.', path: '/inventario'},
          ].filter(item => item.count > 0).map(item => <Link key={item.path} to={item.path}><AlertTriangle size={19}/><div><strong>{item.title} <span>{item.count}</span></strong><p>{item.text}</p></div><span aria-hidden="true">→</span></Link>)}
          {!signals.pendingLiquidations && !signals.pendingLoads && !signals.syncIssues && !signals.inventoryRisks && <p className="admin-overview-calm"><CheckCircle2 size={20}/> Sin pendientes detectados en los datos disponibles.</p>}</div>}
        </section>
        <section className="admin-overview-panel"><div className="admin-overview-title"><div><p className="section-kicker">OPERACIÓN</p><h3>Accesos del día</h3></div></div><div className="admin-overview-shortcuts">{adminFlow.map(item => { const Icon = item.icon; return <Link to={item.to} key={item.to}><Icon size={22}/><strong>{item.title === 'Carga' ? 'Cargas' : item.title}</strong><span>{item.text}</span></Link>; })}</div></section>
      </div>);
}
