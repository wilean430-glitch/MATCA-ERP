import {
  AlertTriangle,
  BarChart3,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Download,
  Factory,
  Home,
  Lightbulb,
  Map,
  Package,
  Route,
  Settings,
  ShoppingCart,
  Store,
  Truck,
  UserCog,
  Users,
  Wifi,
} from 'lucide-react';
import { AppRole } from '@/config/roles';

export type NavigationItem = {
  label: string;
  path: string;
  icon: typeof Home;
};

export const navigationByRole: Record<AppRole, NavigationItem[]> = {
  Vendedor: [
    { label: 'Operacion', path: '/operacion', icon: ClipboardList },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
  ],
  Supervisor: [
    { label: 'Monitoreo', path: '/monitoreo', icon: Map },
    { label: 'Rutas', path: '/rutas', icon: Route },
    { label: 'Vendedores', path: '/vendedores', icon: Users },
    { label: 'Alertas', path: '/alertas', icon: AlertTriangle },
    { label: 'Cierres', path: '/cierre', icon: ClipboardCheck },
    { label: 'Recepción', path: '/recepcion', icon: Download },
    { label: 'Reportes', path: '/reportes', icon: BarChart3 },
  ],
  Administrador: [
    { label: 'Inicio', path: '/', icon: Home },
    { label: 'Productos', path: '/productos', icon: Package },
    { label: 'Socios', path: '/socios', icon: Users },
    { label: 'Planeacion', path: '/planeacion', icon: Lightbulb },
    { label: 'Tiendas', path: '/tiendas', icon: Store },
    { label: 'Rutas', path: '/rutas', icon: Route },
    { label: 'Asignaciones', path: '/asignaciones-ruta', icon: Users },
    { label: 'Carga', path: '/carga', icon: Truck },
    { label: 'Cierres', path: '/cierre', icon: ClipboardCheck },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
    { label: 'Ventas', path: '/ventas', icon: ShoppingCart },
    { label: 'Cambios', path: '/cambios', icon: ClipboardList },
    { label: 'Recepción', path: '/recepcion', icon: Download },
    { label: 'Produccion', path: '/produccion', icon: Factory },
    { label: 'Recetas', path: '/recetas', icon: ClipboardList },
    { label: 'Compras', path: '/compras', icon: Truck },
    { label: 'Usuarios', path: '/usuarios', icon: UserCog },
    { label: 'Reportes', path: '/reportes', icon: BarChart3 },
    { label: 'Config', path: '/configuracion', icon: Settings },
  ],
  Prospector: [
    { label: 'Prospectos', path: '/prospectos', icon: Store },
    { label: 'Nuevo', path: '/prospectos/nuevo', icon: ClipboardList },
    { label: 'Seguimientos', path: '/prospectos/seguimientos', icon: ClipboardCheck },
    { label: 'Historial', path: '/prospectos/historial', icon: BarChart3 },
    { label: 'Sync', path: '/sync', icon: Wifi },
  ],
  Produccion: [
    { label: 'Produccion', path: '/produccion', icon: Factory },
    { label: 'Planeacion', path: '/planeacion', icon: Lightbulb },
    { label: 'Recetas', path: '/recetas', icon: ClipboardList },
    { label: 'Inventario', path: '/inventario', icon: Boxes },
    { label: 'Compras', path: '/compras', icon: Truck },
    { label: 'Reportes', path: '/reportes', icon: BarChart3 },
  ],
  Socio: [
    { label: 'Inicio', path: '/socio', icon: Home },
  ],
};
