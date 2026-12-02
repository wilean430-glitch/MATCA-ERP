import { useEffect, useState } from 'react';
import { getPendingSyncCount } from '@/lib/offline/sync-engine';
import { startAutoSync } from '@/lib/offline/syncProcessor';

export function useOfflineStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    const refresh = async () => {
      setOnline(navigator.onLine);
      setPendingCount(await getPendingSyncCount());
    };

    const stopAutoSync = startAutoSync();
    const intervalId = window.setInterval(() => void refresh(), 3000);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    void refresh();

    return () => {
      stopAutoSync();
      window.clearInterval(intervalId);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, []);

  return {
    online,
    pendingCount,
    label: online ? (pendingCount > 0 ? 'Pendiente de sincronizar' : 'Online') : 'Offline',
  };
}
