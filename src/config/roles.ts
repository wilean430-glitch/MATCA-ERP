export const roles = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  seller: 'Vendedor',
  prospector: 'Prospector',
  production: 'Produccion',
} as const;

export type AppRole = (typeof roles)[keyof typeof roles];

export const roleLabels: Record<AppRole, string> = {
  Administrador: 'Administrador',
  Supervisor: 'Supervisor',
  Vendedor: 'Vendedor',
  Prospector: 'Prospector',
  Produccion: 'Produccion',
};
