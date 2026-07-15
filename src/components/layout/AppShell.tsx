import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { AppHeader } from '@/components/layout/AppHeader';
import { RoleNavigation } from '@/components/layout/RoleNavigation';
import { startAutoSync } from '@/lib/offline/syncProcessor';

export function AppShell() {
  useEffect(() => startAutoSync(), []);

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="app-frame">
        <RoleNavigation />
        <section className="app-content">
          <Outlet />
        </section>
      </div>
    </div>
  );
}
