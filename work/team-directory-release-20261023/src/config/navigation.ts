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
} from 'lucide-react';
import { AppRole } from '@/config/roles';

export type NavigationItem = {
  label: string;
  mobileLabel?: string;
  path: string;
  icon: typeof Home;
};

export const navigationByRole: Record<AppRole, NavigationItem[]> = {
  Vendedor: [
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
  Administrador: [
    { label: 'Produccion', path: '/produccion', icon: Factory },
    { label: 'Equipo', path: '/equipo', icon: Users },
    { label: 'Inicio', path: '/', icon: Home },
    { label: 'Socios', path: '/socios', icon: Users },
    { label: 'Planeacion', path: '/planeacion', icon: Lightbulb },
    { label: 'Mapa comercial', path: '/mapa-comercial', icon: Map },
    { label: 'Permisos de tiendas', path: '/permisos-edicion-tiendas', icon: ClipboardCheck },
    { label: 'Cesiones', path: '/solicitudes-cesion', icon: ClipboardCheck },
    { label: 'Integridad', path: '/integridad-multioperador', icon: ShieldCheck },
    { label: 'Asignaciones', path: '/asignaciones-ruta', icon: Users },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
    { label: 'Cambios', path: '/cambios', icon: ClipboardList },
    { label: 'Recetas', path: '/recetas', icon: ClipboardList },
    { label: 'Compras', path: '/compras', icon: Truck },
    { label: 'Config', path: '/configuracion', icon: Settings },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
  Prospector: [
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
