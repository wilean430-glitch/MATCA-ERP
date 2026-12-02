import type { SyncRunResult } from '@/lib/offline/syncProcessor';

export function syncStartFeedback(result: SyncRunResult) {
  switch (result.reason) {
    case 'busy': return 'Otra sincronizacion esta en curso. Si tienes MATCA abierta en otra pestana, cierrala; los pendientes siguen guardados. Si acabas de actualizar, espera hasta 90 segundos y reintenta.';
    case 'offline': return 'No hay conexion disponible. Los pendientes siguen guardados; se reintentaran cuando vuelva internet.';
    case 'paused': return 'La sincronizacion esta pausada mientras se actualiza la app. Termina la actualizacion y vuelve a intentarlo sin borrar datos.';
    case 'session': return 'No se pudo validar tu sesion. Recarga MATCA con internet; si pide acceso, entra con la misma cuenta. No borres los datos del navegador.';
    case 'data_epoch': return 'Hay una revision de datos pendiente. Revisa el aviso superior antes de sincronizar; no borres ni descartes registros.';
    default: return 'La sincronizacion no inicio. Los pendientes siguen guardados. Descarga el respaldo y envia una captura para revisar la causa.';
  }
}
