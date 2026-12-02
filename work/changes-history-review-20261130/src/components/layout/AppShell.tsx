import {DenueSyncBridge} from '@/features/denue/DenueSyncBridge';
import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Day1DataEpochBanner } from '@/components/feedback/Day1DataEpochBanner';
import { AppHeader } from '@/components/layout/AppHeader';
import { RoleNavigation } from '@/components/layout/RoleNavigation';
import { useAuth } from '@/app/providers/AuthProvider';
import { startUnifiedSync } from '@/lib/offline/syncCoordinator';
import { initializeEmptyDeviceEpoch } from '@/lib/offline/localDataSafety';
import { getLocalStorageHealth } from '@/lib/offline/localStorageHealth';
import { startDeviceTelemetry } from '@/lib/offline/deviceTelemetry';
import { FieldLocationSharing } from '@/components/feedback/FieldLocationSharing';
import { CommissionSettlementNotice } from '@/features/commissions/CommissionSettlementNotice';

export function AppShell() {
  const { user, roles, primaryRole, isLoading } = useAuth();
  const includeTeam = roles.includes('Administrador') || roles.includes('Supervisor');
  const includePlanning = roles.includes('Administrador') || roles.includes('Produccion');
  useEffect(() => {
    if (!user || isLoading) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    let stopTelemetry: (() => void) | undefined;
    void initializeEmptyDeviceEpoch().then(() => {
      if (!disposed) {
        void getLocalStorageHealth(true).catch(error => console.warn('[AppShell] persistent storage not confirmed', error));
        stop = startUnifiedSync(user.id, includeTeam, includePlanning);
        stopTelemetry = startDeviceTelemetry(user.id);
      }
    }).catch(error => console.error('[AppShell] local data initialization failed; data retained', error));
    return () => { disposed = true; stop?.(); stopTelemetry?.(); };
  }, [user?.id, includeTeam, includePlanning, isLoading]);

  return (
    <div className="app-shell">
      <AppHeader /><DenueSyncBridge />
      <div className={`app-frame ${primaryRole === 'Administrador' ? 'admin-frame' : ''}`}>
        <RoleNavigation />
        <section className="app-content">
          <Day1DataEpochBanner />
          {user && !isLoading && includeTeam ? <CommissionSettlementNotice key={user.id} /> : null}
          {user && !isLoading && (roles.includes('Vendedor') || roles.includes('Prospector')) ? <FieldLocationSharing key={user.id} userId={user.id} /> : null}
          <Outlet />
        </section>
      </div>
    </div>
  );
}
