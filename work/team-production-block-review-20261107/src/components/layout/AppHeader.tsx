import { LogOut } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { roleLabels } from '@/config/roles';
import { signOut } from '@/lib/supabase/auth';

export function AppHeader() {
  const { profile, primaryRole } = useAuth();

  return (
    <header className="app-header">
      <div>
        <p className="brand-kicker">MATCA</p>
        <h1>ERP Operativo</h1>
      </div>
      <div className="header-user">
        <div>
          <strong>{profile?.full_name ?? 'Usuario'}</strong>
          <span>{primaryRole ? roleLabels[primaryRole] : 'Sin rol asignado'}</span>
        </div>
        <button className="icon-button" type="button" onClick={() => void signOut()} aria-label="Cerrar sesion">
          <LogOut size={20} />
        </button>
      </div>
    </header>
  );
}
