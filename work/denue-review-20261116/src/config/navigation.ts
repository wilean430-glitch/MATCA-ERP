import { denueReviewEnabled } from '@/features/denue/reviewGate';
import {
  BarChart3,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Factory,
  Home,
  Lightbulb,
  Map,
  ShieldCheck,
  Route,
  Settings,
  Store,
  Truck,
  Users,
  Wifi,
  Wallet,
  History,
  ShoppingCart,
} from 'lucide-react';
import { AppRole } from '@/config/roles';

export type NavigationItem = {
  label: string;
  mobileLabel?: string;
  path: string;
  icon: typeof Home;
  activePaths?: string[];
};

export const adminHome: NavigationItem = { label: 'Inicio', path: '/', icon: Home };
export const adminSync: NavigationItem = { label: 'Sincronización', path: '/sync', icon: Wifi };
export const adminNavigationGroups: Array<{ id: string; label: string; icon: typeof Home; items: NavigationItem[] }> = [
  { id: 'commercial', label: 'Operación comercial', icon: Route, items: [
    { label: 'Monitoreo', path: '/monitoreo', icon: Map },
    { label: 'Tiendas', path: '/tiendas', icon: Store },
    { label: 'Rutas', path: '/rutas', icon: Route, activePaths: ['/asignaciones-ruta'] },
    { label: 'Cargas', path: '/carga', icon: Truck },
    { label: 'Liquidaciones', path: '/liquidaciones', icon: ClipboardCheck },
    { label: 'Ventas', path: '/ventas', icon: ShoppingCart },
    { label: 'Cambios', path: '/cambios', icon: ClipboardList },
    { label: 'Mapa comercial', path: '/mapa-comercial', icon: Map },
  ] },
  { id: 'supply', label: 'Producción y almacén', icon: Factory, items: [
    { label: 'Planeación', path: '/planeacion', icon: Lightbulb },
    { label: 'Órdenes de producción', path: '/produccion', icon: Factory },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
    { label: 'Compras', path: '/compras', icon: Truck },
    { label: 'Recetas', path: '/recetas', icon: ClipboardList },
    { label: 'Productos', path: '/productos', icon: Boxes },
  ] },
  { id: 'people', label: 'Equipo', icon: Users, items: [
    { label: 'Personal', path: '/equipo', icon: Users },
    { label: 'Áreas de trabajo', path: '/equipo/produccion?tab=team', icon: Factory },
    { label: 'Sueldos y adelantos', path: '/equipo/produccion?tab=payments', icon: Wallet },
    { label: 'Comisiones', path: '/prospectistas', icon: Wallet },
    { label: 'Usuarios', path: '/usuarios', icon: Users },
  ] },
  { id: 'management', label: 'Administración', icon: Settings, items: [
    { label: 'Reportes', path: '/reportes', icon: BarChart3 },
    { label: 'Socios', path: '/socios', icon: Users },
    { label: 'Permisos de tiendas', path: '/permisos-edicion-tiendas', icon: ClipboardCheck },
    { label: 'Cesiones', path: '/solicitudes-cesion', icon: ClipboardCheck },
    { label: 'Integridad', path: '/integridad-multioperador', icon: ShieldCheck },
    { label: 'Configuración', path: '/configuracion', icon: Settings },
  ] },
];

export function adminItemMatches(item: NavigationItem, pathname: string, search = '') {
  const target = new URL(item.path, 'https://matca.local');
  const paths = [target.pathname, ...(item.activePaths ?? [])];
  const matches = paths.some(path => pathname === path || !['/', '/equipo'].includes(path) && pathname.startsWith(path + '/'));
  if (!matches) return false;
  const current = new URLSearchParams(search);
  return [...target.searchParams].every(([key,value]) => (current.get(key) ?? (key === 'tab' ? 'team' : '')) === value);
}

export const navigationByRole: Record<AppRole, NavigationItem[]> = {
  Vendedor: [
    ...(denueReviewEnabled ? [{label:'Recorridos extra',path:'/recorridos-extra',icon:Route}] : []),
    { label: 'Operacion', path: '/operacion', icon: ClipboardList },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
  Supervisor: [
    { label: 'Produccion', path: '/produccion', icon: Factory },
    { label: 'Equipo', path: '/equipo', icon: Users },
    { label: 'Monitoreo', path: '/monitoreo', icon: Map },
    { label: 'Rutas', path: '/rutas', icon: Route },
    { label: 'Permisos de tiendas', path: '/permisos-edicion-tiendas', icon: ClipboardCheck },
    { label: 'Liquidaciones', path: '/liquidaciones', icon: ClipboardCheck },
    { label: 'Reportes', path: '/reportes', icon: BarChart3 },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
  Administrador: [adminHome, ...adminNavigationGroups.flatMap(group => group.items), adminSync],
  Prospector: [
    ...(denueReviewEnabled ? [{label:'Recorridos extra',path:'/recorridos-extra',icon:Route}] : []),
    { label: 'Mi dia', path: '/prospectos', icon: Store },
    { label: 'Ruta', path: '/ruta', icon: Route },
    { label: 'Mapa comercial', path: '/mapa-comercial', icon: Map },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
  Produccion: [
    { label: 'Mi dia', path: '/produccion', icon: Factory },
    { label: 'Insumos', path: '/produccion/insumos', icon: Boxes },
    { label: 'Historial', path: '/produccion/historial', icon: History },
    { label: 'Mi pago', path: '/produccion/pagos', icon: Wallet },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
  Socio: [
    { label: 'Inicio', path: '/socio', icon: Home },
    { label: 'Inventario', path: '/socio/inventario', icon: Boxes },
    { label: 'Tiendas', path: '/tiendas', icon: Store },
    { label: 'Mapa comercial', path: '/mapa-comercial', icon: Map },
    { label: 'Cesiones', path: '/solicitudes-cesion', icon: ClipboardCheck },
    { label: 'Integridad', path: '/integridad-multioperador', icon: ShieldCheck },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
};
